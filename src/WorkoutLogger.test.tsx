import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { WorkoutLogger, validRow } from './WorkoutLogger'
import { useRestTimer, workoutKey } from './useRestTimer'
import type { AppData } from './types'

let latest: AppData
const initial = (): AppData => ({
  schemaVersion: 3,
  routines: [
    {
      id: 'push',
      name: 'Push Day',
      exercises: [{ id: 'bench', name: 'Bench', aliases: [], bodyweight: false }],
      variations: [{ id: 'standard', name: 'Standard', exerciseIds: ['bench'] }],
    },
  ],
  sessions: [],
  draft: {
    startedAt: Date.now(),
    routineId: 'push',
    variationId: 'standard',
    date: '2026-10-30',
    note: 'Bench',
    order: ['bench'],
    updatedAt: new Date().toISOString(),
  },
})
function Harness({ seed = initial() }: { seed?: AppData }) {
  const [data, setData] = useState(seed)
  latest = data
  const clock = useRestTimer(data.draft ? [workoutKey(data.draft)] : [])
  return (
    <>
      {data.draft && (
        <WorkoutLogger
          data={data}
          setData={setData}
          clock={clock}
          onBack={vi.fn()}
          onFinish={vi.fn()}
          toast={vi.fn()}
        />
      )}
      <output aria-label="Timer id">{clock.timer?.id}</output>
    </>
  )
}
beforeEach(() => localStorage.clear())
afterEach(cleanup)
describe('explicit set flow', () => {
  it('saves unfinished inputs, starts rest only on completion, and does not restart for corrections', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Set entry' }))
    fireEvent.change(screen.getByLabelText('Bench set 1 weight'), { target: { value: '225' } })
    fireEvent.change(screen.getByLabelText('Bench set 1 reps'), { target: { value: '8' } })
    expect(latest.draft?.rows?.bench[0].reps).toBe('8')
    expect(latest.sessions).toHaveLength(0)
    expect(screen.getByLabelText('Timer id').textContent).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Complete Bench set 1' }))
    const timerId = screen.getByLabelText('Timer id').textContent
    expect(timerId).not.toBe('')
    expect(latest.sessions[0].exercises[0].sets[0].reps).toBe(8)
    fireEvent.change(screen.getByLabelText('Bench set 1 reps'), { target: { value: '6' } })
    expect(latest.sessions[0].exercises[0].sets[0].reps).toBe(6)
    expect(screen.getByLabelText('Timer id').textContent).toBe(timerId)
    fireEvent.click(screen.getByRole('button', { name: 'Add set' }))
    expect(latest.sessions[0].exercises[0].sets).toHaveLength(1)
    expect(screen.getByLabelText('Timer id').textContent).toBe(timerId)
    fireEvent.click(screen.getByRole('button', { name: 'Complete Bench set 2' }))
    expect(latest.sessions).toHaveLength(1)
    expect(latest.sessions[0].exercises[0].sets).toHaveLength(2)
    expect(screen.getByLabelText('Timer id').textContent).not.toBe(timerId)
    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    expect(latest.draft).toBeUndefined()
    expect(latest.sessions).toHaveLength(1)
    expect(screen.getByLabelText('Timer id').textContent).toBe('')
  })
  it('hydrates incomplete rows and completed sets after remount without starting a new timer', () => {
    const view = render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Set entry' }))
    fireEvent.change(screen.getByLabelText('Bench set 1 weight'), { target: { value: '185' } })
    const saved = latest
    view.unmount()
    render(<Harness seed={saved} />)
    expect((screen.getByLabelText('Bench set 1 weight') as HTMLInputElement).value).toBe('185')
    expect(screen.getByLabelText('Timer id').textContent).toBe('')
  })
  it('blocks incomplete/invalid sets and preserves legacy note sets when finishing', () => {
    const seed = initial()
    seed.draft!.note = 'Bench 225x8'
    render(<Harness seed={seed} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set entry' }))
    expect(screen.getByRole('button', { name: 'Undo Bench set 1' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    expect(latest.sessions[0].exercises[0].sets[0].weight).toBe(225)
    expect(latest.draft).toBeUndefined()
    expect(validRow({ id: 'x', weight: '', reps: '8', completed: false })).toBe(false)
    expect(validRow({ id: 'x', weight: '225', reps: '1.5', completed: false })).toBe(false)
    expect(validRow({ id: 'x', weight: '0', reps: '8', completed: false })).toBe(true)
  })
})

describe('notes entry', () => {
  it('defaults to notes, preserves exact text across remount, and saves parsed sets and comments', () => {
    const view = render(<Harness />)
    const note = 'Bench\n225x8 225x6\nfelt strong'
    fireEvent.change(screen.getByLabelText('Workout notes'), { target: { value: note } })
    expect(latest.draft?.note).toBe(note)
    expect(latest.sessions).toHaveLength(0)
    const saved = latest
    view.unmount()
    render(<Harness seed={saved} />)
    expect((screen.getByLabelText('Workout notes') as HTMLTextAreaElement).value).toBe(note)
    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    expect(latest.sessions[0].rawNote).toBe(note)
    expect(latest.sessions[0].exercises[0].sets.map(set => set.reps)).toEqual([8, 6])
    expect(latest.sessions[0].exercises[0].comment).toContain('felt strong')
    expect(latest.draft).toBeUndefined()
  })
  it('starts rest the moment a set is typed in notes, and again for each new or re-entered set', () => {
    render(<Harness />)
    const notes = screen.getByLabelText('Workout notes')
    fireEvent.change(notes, { target: { value: 'Bench\n185x8' } })
    const first = screen.getByLabelText('Timer id').textContent
    expect(first).not.toBe('')
    fireEvent.change(notes, { target: { value: 'Bench\n185x8\nfelt good' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save notes' }))
    expect(screen.getByLabelText('Timer id').textContent).toBe(first)
    fireEvent.change(notes, { target: { value: 'Bench\n185x8 185x6' } })
    const second = screen.getByLabelText('Timer id').textContent
    expect(second).not.toBe(first)
    fireEvent.change(notes, { target: { value: 'Bench\n185x8 185x' } })
    expect(screen.getByLabelText('Timer id').textContent).toBe(second)
    fireEvent.change(notes, { target: { value: 'Bench\n185x8 185x7' } })
    expect(screen.getByLabelText('Timer id').textContent).not.toBe(second)
    expect(latest.draft?.note).toBe('Bench\n185x8 185x7')
  })
  it('keeps incomplete text in the draft without silently finishing or replacing it', () => {
    render(<Harness />)
    const note = 'Bench\n225x8 225x'
    fireEvent.change(screen.getByLabelText('Workout notes'), { target: { value: note } })
    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    expect(screen.getByRole('alert').textContent).toContain('incomplete')
    expect(latest.draft?.note).toBe(note)
    expect(latest.sessions).toHaveLength(0)
  })
  it('does not drop stored sets when the date changes while a line is unreadable', () => {
    const seed = initial()
    seed.sessions = [
      {
        id: 'saved',
        date: '2026-10-30',
        savedAt: '2026-10-30T12:00:00Z',
        routineId: 'push',
        routineName: 'Push Day',
        orderKind: 'variation',
        actualExerciseOrder: ['bench'],
        exercises: [
          {
            exerciseId: 'bench',
            exerciseName: 'Bench',
            position: 1,
            sets: [{ id: 'a', weight: 5, reps: 12, bodyweight: false }],
          },
        ],
        rawNote: 'Bench 5x12',
      },
    ]
    seed.draft = { ...seed.draft!, note: 'Bench 5x12', editingSessionId: 'saved' }
    const before = JSON.parse(JSON.stringify(seed.sessions))
    render(<Harness seed={seed} />)
    fireEvent.change(screen.getByLabelText('Workout date'), { target: { value: '2026-10-29' } })
    expect(latest.sessions).toEqual([{ ...before[0], date: '2026-10-29', savedAt: expect.any(String) }])
    fireEvent.change(screen.getByLabelText('Workout notes'), { target: { value: 'Bench 5x13' } })
    fireEvent.change(screen.getByLabelText('Workout date'), { target: { value: '2026-10-28' } })
    expect(latest.sessions[0].exercises).toEqual(before[0].exercises)
    fireEvent.change(screen.getByLabelText('Workout date'), { target: { value: '2026-10-29' } })
    fireEvent.change(screen.getByLabelText('Workout notes'), { target: { value: 'Bench 5 lb x 12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    expect(latest.sessions).toHaveLength(1)
    expect(latest.sessions[0]).toMatchObject({ id: 'saved', date: '2026-10-29' })
    expect(latest.sessions[0].exercises[0].sets[0]).toMatchObject({ weight: 5, reps: 12 })
  })
  it('keeps light weights as weights when switching from set entry to notes', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Set entry' }))
    fireEvent.change(screen.getByLabelText('Bench set 1 weight'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Bench set 1 reps'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Complete Bench set 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    expect(latest.sessions[0].exercises[0].sets.map(set => [set.weight, set.reps])).toEqual([[5, 12]])
    expect(latest.draft).toBeUndefined()
  })
  it('shows each unread line with what to do about it', () => {
    render(<Harness />)
    fireEvent.change(screen.getByLabelText('Workout notes'), { target: { value: 'Bench 135x8\nBench 60kg x 5' } })
    expect(screen.getByText('Line 2: Bench 60kg x 5').parentElement?.textContent).toContain('132.3 lb')
  })
})

describe('editing an old session', () => {
  const setup = (note = 'Bench\n135x8\n\nFly\n20x12') => {
    const seed = initial()
    seed.routines[0].exercises.push({ id: 'fly', name: 'Fly', aliases: [], bodyweight: false })
    seed.sessions = [
      {
        id: 'saved',
        durationSeconds: 3600,
        date: '2026-10-30',
        savedAt: '2026-10-30T12:00:00Z',
        routineId: 'push',
        routineName: 'Push Day',
        orderKind: 'one-off',
        actualExerciseOrder: ['bench', 'fly'],
        exercises: [
          {
            exerciseId: 'bench',
            exerciseName: 'Bench',
            position: 1,
            sets: [{ id: 'a', weight: 135, reps: 8, bodyweight: false, effort: 'Failure' }],
          },
          {
            exerciseId: 'fly',
            exerciseName: 'Fly',
            position: 2,
            sets: [{ id: 'b', weight: 20, reps: 12, bodyweight: false }],
          },
        ],
        rawNote: note,
      },
    ]
    seed.draft = { ...seed.draft!, isHistorical: true, note, order: ['bench', 'fly'], editingSessionId: 'saved' }
    return seed
  }
  const changes: [string, (fly: { name: string; archived?: boolean }) => void][] = [
    [
      'renamed',
      fly => {
        fly.name = 'Side Raise'
      },
    ],
    [
      'archived',
      fly => {
        fly.archived = true
      },
    ],
    ['unchanged', () => {}],
  ]

  it.each(changes)('changes only the date when an exercise is %s, in both entry modes', (_name, change) => {
    for (const mode of ['notes', 'sets']) {
      const seed = setup()
      change(seed.routines[0].exercises[1])
      const before = JSON.parse(JSON.stringify(seed.sessions[0]))
      const view = render(<Harness seed={seed} />)
      if (mode === 'sets') fireEvent.click(screen.getByRole('button', { name: 'Set entry' }))
      fireEvent.change(screen.getByLabelText('Workout date'), { target: { value: '2026-10-29' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save workout' }))
      expect(latest.sessions).toEqual([{ ...before, date: '2026-10-29', savedAt: expect.any(String) }])
      expect(latest.draft).toBeUndefined()
      view.unmount()
    }
  })

  it.each(changes)('keeps every exercise when the notes are edited and one is %s', (_name, change) => {
    const seed = setup()
    change(seed.routines[0].exercises[1])
    render(<Harness seed={seed} />)
    fireEvent.change(screen.getByLabelText('Workout notes'), { target: { value: 'Bench\n135x9\n\nFly\n20x12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save notes' }))
    expect(
      latest.sessions[0].exercises.map(entry => [
        entry.exerciseId,
        entry.exerciseName,
        entry.sets.map(set => [set.weight, set.reps]),
      ]),
    ).toEqual([
      ['bench', 'Bench', [[135, 9]]],
      ['fly', 'Fly', [[20, 12]]],
    ])
    expect(latest.sessions[0].durationSeconds).toBe(3600)
  })

  it('saves notes edited just before switching to set entry', () => {
    const view = render(<Harness seed={setup()} />)
    fireEvent.change(screen.getByLabelText('Workout notes'), { target: { value: 'Bench\n135x9\n\nFly\n20x12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set entry' }))
    const reopened = latest
    view.unmount()
    render(<Harness seed={reopened} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save workout' }))
    expect(latest.sessions[0].exercises[0].sets[0].reps).toBe(9)
  })

  it('keeps the saved workout when every set is undone', () => {
    render(<Harness seed={setup()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set entry' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo Bench set 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo Fly set 1' }))
    expect(latest.sessions.map(item => item.id)).toEqual(['saved'])
    expect(latest.sessions[0].exercises.length).toBeGreaterThan(0)
    expect(latest.deleted).toBeUndefined()
  })
})
