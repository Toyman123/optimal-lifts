import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { createSeedData } from './data'
import { loadData, normalizeData, saveData, setDeviceOnly } from './storage'
import type { AppData, Session } from './types'

// Every test here is a bug that a tester found by using the app.
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString('en-CA')
const session = (id: string, over: Partial<Session> = {}, weight = 105, reps = 10): Session => ({
  id,
  date: day(3),
  savedAt: `${day(3)}T12:00:00Z`,
  routineId: 'push',
  routineName: 'Push',
  orderKind: 'one-off',
  actualExerciseOrder: ['shoulder-press'],
  exercises: [
    {
      exerciseId: 'shoulder-press',
      exerciseName: 'Shoulder Press',
      position: 1,
      sets: [{ id: `${id}-1`, weight, reps, bodyweight: false }],
    },
  ],
  rawNote: `Shoulder Press\n${weight}x${reps}`,
  ...over,
})
const open = (change: Partial<AppData> = {}) => {
  setDeviceOnly(true)
  saveData({ ...createSeedData(), sessions: [], draft: undefined, drafts: undefined, ...change })
  render(<App />)
}
const saved = () => loadData()
const press = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('button', { name })[0])
const go = (name: string) => fireEvent.click(within(screen.getAllByRole('navigation')[0]).getByRole('button', { name }))
const notes = () => screen.findByLabelText('Workout notes') as Promise<HTMLTextAreaElement>

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/app')
  window.scrollTo = vi.fn()
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: true,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('logging a workout', () => {
  it('finishes with a summary against last time and moves on to the next workout', async () => {
    open({ sessions: [session('old', {}, 100, 10)], nextRoutineId: 'push' })
    press('Start Push')
    fireEvent.change(await notes(), { target: { value: 'Shoulder Press\n105x10' } })
    press('Finish workout')
    expect(await screen.findByRole('heading', { name: 'Push, done.' })).toBeTruthy()
    expect(screen.getByText('Personal best, +5 lb')).toBeTruthy()
    expect(screen.getByText('Next up: Pull')).toBeTruthy()
    expect(saved().nextRoutineId).toBe('pull')
    expect(saved().draft).toBeUndefined()
  })

  it('keeps a live workout when an old one is opened and closed', async () => {
    open({ sessions: [session('old')] })
    press('Start Push')
    fireEvent.change(await notes(), { target: { value: 'Shoulder Press\n110x9' } })
    go('Progress')
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Push from/ }))
    expect((await notes()).value).toContain('105x10')
    press('Back')
    go('Home')
    fireEvent.click(await screen.findByRole('button', { name: 'Continue Push' }))
    await waitFor(async () => expect((await notes()).value).toContain('110x9'))
    expect(saved().sessions).toHaveLength(1)
  })

  it('will not save an impossible edit, and keeps the set that was saved', async () => {
    open({ sessions: [session('old')] })
    go('Progress')
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Push from/ }))
    await notes()
    press('Set entry')
    fireEvent.change(screen.getByLabelText('Shoulder Press set 1 reps'), { target: { value: '999' } })
    press('Save workout')
    expect(screen.getByRole('alert').textContent).toContain('highlighted')
    expect(saved().sessions[0].exercises[0].sets[0]).toMatchObject({ weight: 105, reps: 10 })
  })

  it('asks about sets that were typed but not checked off', async () => {
    open()
    press('Start Push')
    await notes()
    press('Set entry')
    fireEvent.change(screen.getByLabelText('Shoulder Press set 1 weight'), { target: { value: '105' } })
    fireEvent.change(screen.getByLabelText('Shoulder Press set 1 reps'), { target: { value: '8' } })
    press('Finish workout')
    fireEvent.click(await screen.findByRole('button', { name: 'Count them' }))
    await screen.findByRole('heading', { name: 'Push, done.' })
    expect(saved().sessions[0].exercises[0].sets[0]).toMatchObject({ weight: 105, reps: 8 })
  })

  it('accepts last time’s numbers with one tap', async () => {
    open({ sessions: [session('old')] })
    press('Start Push')
    await notes()
    press('Set entry')
    press('Complete Shoulder Press set 1')
    expect(saved().sessions.at(-1)!.exercises[0].sets[0]).toMatchObject({ weight: 105, reps: 10 })
  })

  it('says what is missing beside the set, and goes there', async () => {
    open()
    press('Start Push')
    await notes()
    press('Set entry')
    press('Complete Pec Deck set 1')
    expect(screen.getByRole('alert').textContent).toContain('Enter a weight')
    expect(document.activeElement).toBe(screen.getByLabelText('Pec Deck set 1 weight'))
  })

  it('finishes at once in a new order, then offers to name it', async () => {
    open()
    press('Start Push')
    fireEvent.change(await notes(), { target: { value: 'Pec Deck\n140x8\nIncline Chest Press\n85x8' } })
    press('Finish workout')
    await screen.findByRole('heading', { name: 'Push, done.' })
    fireEvent.change(screen.getByLabelText('Order name'), { target: { value: 'Flyes first' } })
    fireEvent.submit(screen.getByLabelText('Order name'))
    expect(saved().sessions[0].variationName).toBe('Flyes first')
    expect(saved().routines[0].variations.at(-1)!.name).toBe('Flyes first')
  })

  it('counts an unchecked set in a workout that already has saved sets', async () => {
    open()
    press('Start Push')
    await notes()
    press('Set entry')
    const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
    fill('Pec Deck set 1 weight', '140')
    fill('Pec Deck set 1 reps', '8')
    press('Complete Pec Deck set 1')
    fill('Shoulder Press set 1 weight', '115')
    fill('Shoulder Press set 1 reps', '9')
    press('Finish workout')
    fireEvent.click(await screen.findByRole('button', { name: 'Count them' }))
    await screen.findByRole('heading', { name: 'Push, done.' })
    expect(
      saved()
        .sessions[0].exercises.map(item => item.exerciseId)
        .sort(),
    ).toEqual(['pec-deck', 'shoulder-press'])
  })

  it('keeps a correction made from history while the workout is still going', async () => {
    open()
    press('Start Push')
    await notes()
    press('Set entry')
    fireEvent.change(screen.getByLabelText('Pec Deck set 1 weight'), { target: { value: '130' } })
    fireEvent.change(screen.getByLabelText('Pec Deck set 1 reps'), { target: { value: '10' } })
    press('Complete Pec Deck set 1')
    press('Back')
    go('Progress')
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Push from/ }))
    fireEvent.change(await screen.findByLabelText('Pec Deck set 1 weight'), { target: { value: '150' } })
    press('Back')
    expect(saved().sessions).toHaveLength(1)
    expect(saved().sessions[0].exercises[0].sets[0]).toMatchObject({ weight: 150, reps: 10 })
    expect(saved().draft?.isHistorical).toBeFalsy()
  })

  it('keeps a comment and a date when the workout is left before any set', async () => {
    open()
    press('Start Push')
    fireEvent.change(await notes(), { target: { value: 'Pec Deck\nleft shoulder sore, go light' } })
    fireEvent.change(screen.getByLabelText('Workout date'), { target: { value: day(2) } })
    expect(screen.getByText(/This will be saved under/)).toBeTruthy()
    press('Back')
    fireEvent.click(await screen.findByRole('button', { name: /^(Start|Continue) Push/ }))
    expect((await notes()).value).toContain('left shoulder sore')
    expect(saved().draft?.date).toBe(day(2))
    press('Use today')
    expect(saved().draft?.date).toBe(day(0))
  })

  it('makes one workout when saved notes are cleared and written again', async () => {
    open()
    press('Start Push')
    fireEvent.change(await notes(), { target: { value: 'Pec Deck 120x10' } })
    press('Save notes')
    fireEvent.change(await notes(), { target: { value: 'Pec Deck' } })
    press('Back')
    fireEvent.click(await screen.findByRole('button', { name: /^(Start|Continue) Push/ }))
    fireEvent.change(await notes(), { target: { value: 'Pec Deck 90x10' } })
    press('Finish workout')
    await screen.findByRole('heading', { name: 'Push, done.' })
    expect(saved().sessions.map(item => item.exercises[0].sets[0].weight)).toEqual([90])
  })

  it('points out a set with a weight but no reps', async () => {
    open()
    press('Start Push')
    await notes()
    press('Set entry')
    fireEvent.change(screen.getByLabelText('Pec Deck set 1 weight'), { target: { value: '130' } })
    fireEvent.change(screen.getByLabelText('Pec Deck set 1 reps'), { target: { value: '10' } })
    press('Complete Pec Deck set 1')
    fireEvent.change(screen.getByLabelText('Shoulder Press set 1 weight'), { target: { value: '115' } })
    press('Finish workout')
    expect(await screen.findByText(/Shoulder Press has a set with only a weight/)).toBeTruthy()
  })

  it('never drops a set typed in Set entry when finishing from Notes', async () => {
    open()
    press('Start Push')
    await notes()
    press('Set entry')
    fireEvent.change(screen.getByLabelText('Pec Deck set 1 weight'), { target: { value: '130' } })
    fireEvent.change(screen.getByLabelText('Pec Deck set 1 reps'), { target: { value: '10' } })
    press('Notes')
    expect((await notes()).value).toContain('130x10')
    press('Finish workout')
    fireEvent.click(await screen.findByRole('button', { name: 'Count them' }))
    await screen.findByRole('heading', { name: 'Push, done.' })
    expect(saved().sessions[0].exercises[0].sets[0]).toMatchObject({ weight: 130, reps: 10 })
  })

  it('switches a bodyweight workout to Set entry and back without breaking the notes', async () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Pull' }))
    press('Start Pull')
    await notes()
    press('Set entry')
    press('Notes')
    expect((await notes()).value).not.toMatch(/bw|\dx/)
  })

  it('does not delete a past workout when its only set is unchecked', async () => {
    open({ sessions: [session('old')] })
    go('Progress')
    fireEvent.click(await screen.findByRole('button', { name: /^Edit Push from/ }))
    await notes()
    press('Set entry')
    press('Undo Shoulder Press set 1')
    press('Back')
    expect(saved().sessions).toHaveLength(1)
  })

  it('fills in last time without replacing what was typed', async () => {
    const two = session('old')
    two.exercises[0].sets.push({ id: 'second', weight: 100, reps: 9, bodyweight: false })
    open({ sessions: [two] })
    press('Start Push')
    await notes()
    press('Set entry')
    fireEvent.change(screen.getByLabelText('Shoulder Press set 1 weight'), { target: { value: '145' } })
    fireEvent.change(screen.getByLabelText('Shoulder Press set 1 reps'), { target: { value: '7' } })
    press('Fill in last time')
    expect((screen.getByLabelText('Shoulder Press set 1 weight') as HTMLInputElement).value).toBe('145')
    expect((screen.getByLabelText('Shoulder Press set 2 weight') as HTMLInputElement).value).toBe('100')
  })

  it('refuses a date in the future', async () => {
    open()
    press('Start Push')
    await notes()
    fireEvent.change(screen.getByLabelText('Workout date'), { target: { value: '2099-01-01' } })
    expect(saved().draft?.date).toBe(day(0))
  })

  it('offers to add an exercise it does not know, then reads the line', async () => {
    open()
    press('Start Push')
    fireEvent.change(await notes(), { target: { value: 'Bench 225x8' } })
    press('Add Bench')
    press('Finish workout')
    await screen.findByRole('heading', { name: 'Push, done.' })
    expect(saved().sessions[0].exercises[0]).toMatchObject({ exerciseName: 'Bench', sets: [{ weight: 225, reps: 8 }] })
  })

  it('can discard a workout, and it does not come back', async () => {
    open()
    press('Start Push')
    fireEvent.change(await notes(), { target: { value: 'Shoulder Press\n105x10' } })
    press('Save notes')
    expect(saved().sessions).toHaveLength(1)
    press('Discard workout')
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    await screen.findByRole('button', { name: 'Start Push' })
    expect(saved().sessions).toHaveLength(0)
    expect(saved().draft).toBeUndefined()
    expect(Object.keys(saved().deleted ?? {})).toHaveLength(1)
  })

  it('ignores a cleared date', async () => {
    open()
    press('Start Push')
    await notes()
    const before = saved().draft?.date
    fireEvent.change(screen.getByLabelText('Workout date'), { target: { value: '' } })
    expect(saved().draft?.date).toBe(before)
  })
})

describe('history', () => {
  it('shows samples only until the first real workout', async () => {
    open()
    go('Progress')
    expect(await screen.findByText(/This is sample data/)).toBeTruthy()
    cleanup()
    localStorage.clear()
    open({ sessions: [session('mine')] })
    go('Progress')
    expect(await screen.findByRole('button', { name: /^Edit Push from/ })).toBeTruthy()
    expect(screen.queryByText(/sample data/)).toBeNull()
  })

  it('opens on every exercise order, so a best in another order still counts', async () => {
    const seed = createSeedData()
    const legs = seed.routines.find(item => item.variations.length > 1)!
    const lift = legs.exercises.find(item => !item.bodyweight)!
    const make = (id: string, order: number, weight: number, ago: number) =>
      session(id, {
        date: day(ago),
        routineId: legs.id,
        routineName: legs.name,
        variationId: legs.variations[order].id,
        exercises: [
          {
            exerciseId: lift.id,
            exerciseName: lift.name,
            position: 1,
            sets: [{ id, weight, reps: 5, bodyweight: false }],
          },
        ],
      })
    open({ sessions: [make('a', 0, 200, 2), make('b', 1, 300, 5)] })
    go('Progress')
    expect(await screen.findByText(/Best: 300 lb/)).toBeTruthy()
  })

  it('still shows an archived workout that has history', async () => {
    const routines = createSeedData().routines.map(item => (item.id === 'push' ? { ...item, archived: true } : item))
    open({ routines, sessions: [session('old')] })
    go('Progress')
    expect(await screen.findByRole('button', { name: /^Edit Push from/ })).toBeTruthy()
  })

  it('repairs a blank date that an older version saved', () => {
    const data = normalizeData({ ...createSeedData(), sessions: [session('bad', { date: '' })] })
    expect(data!.sessions[0].date).toBe(day(3))
  })

  it('will not save a blank exercise name', async () => {
    open()
    go('Workouts')
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit exercises', hidden: true }))[0])
    const field = (await screen.findByLabelText('Name of exercise 1')) as HTMLInputElement
    const before = field.value
    fireEvent.change(field, { target: { value: ' ' } })
    fireEvent.blur(field)
    expect(field.value).toBe(before)
    expect(saved().routines[0].exercises[0].name).toBe(before)
  })
})

describe('demo', () => {
  it('works without an account and saves nothing', async () => {
    window.history.replaceState(null, '', '/demo')
    render(<App />)
    press('Start Push')
    fireEvent.click(await screen.findByRole('button', { name: /two sets of shoulder press at 105/ }))
    press('Turn into sets')
    fireEvent.click(await screen.findByRole('button', { name: 'Add 2 sets' }))
    expect((await notes()).value).toContain('Shoulder Press\n105x10')
    expect(Object.keys(localStorage).filter(key => key.startsWith('optimal-lifts:data'))).toEqual([])
  })
})
