import { describe, expect, it } from 'vitest'
import * as merge from './merge'
import { createSeedData } from './data'
import type { AppData, Session } from './types'

const session = (sets: [string, number, number][], savedAt: string): Session => ({
  id: 's',
  date: '2026-12-01',
  savedAt,
  routineId: 'push',
  routineName: 'Push',
  orderKind: 'one-off',
  actualExerciseOrder: [],
  rawNote: '',
  exercises: [...new Set(sets.map(set => set[0]))].map((id, index) => ({
    exerciseId: id,
    exerciseName: id,
    position: index + 1,
    sets: sets
      .filter(set => set[0] === id)
      .map(([, weight, reps], i) => ({ id: `${id}${i}`, weight, reps, bodyweight: false })),
  })),
})
const data = (item: Session, note: string, updatedAt: string): AppData => ({
  ...createSeedData(),
  sessions: [item],
  draft: { routineId: 'push', date: '2026-12-01', note, order: [], editingSessionId: 's', updatedAt },
})
const count = (value: AppData) =>
  Object.fromEntries(value.sessions[0].exercises.map(item => [item.exerciseId, item.sets.length]))

describe('one workout logged on two devices', () => {
  const start = data(
    session([['shoulder-press', 100, 8]], '2026-12-01T10:00:00Z'),
    'Shoulder Press\n100x8',
    '2026-12-01T10:00:00Z',
  )
  it('keeps the sets from both', () => {
    const phone = data(
      session(
        [
          ['shoulder-press', 100, 8],
          ['shoulder-press', 100, 7],
        ],
        '2026-12-01T10:05:00Z',
      ),
      'Shoulder Press\n100x8 100x7',
      '2026-12-01T10:05:00Z',
    )
    const laptop = data(
      session(
        [
          ['shoulder-press', 100, 8],
          ['pec-deck', 140, 10],
        ],
        '2026-12-01T10:06:00Z',
      ),
      'Shoulder Press\n100x8\nPec Deck\n140x10',
      '2026-12-01T10:06:00Z',
    )
    const both = merge.mergeData(phone, laptop, merge.syncFields(start))
    expect(count(both)).toEqual({ 'shoulder-press': 2, 'pec-deck': 1 })
    expect(both.draft?.note).toContain('100x7')
    expect(both.draft?.note).toContain('140x10')
  })
  it('still lets one device remove a set', () => {
    const removed = data(
      session([['pec-deck', 140, 10]], '2026-12-01T10:05:00Z'),
      'Pec Deck\n140x10',
      '2026-12-01T10:05:00Z',
    )
    expect(count(merge.mergeData(removed, start, merge.syncFields(start)))).toEqual({ 'pec-deck': 1 })
  })
  it('keeps a set that each added to the same exercise', () => {
    const add = (weight: number, reps: number, at: string) =>
      data(
        session(
          [
            ['shoulder-press', 100, 8],
            ['shoulder-press', weight, reps],
          ],
          at,
        ),
        `Shoulder Press\n100x8 ${weight}x${reps}`,
        at,
      )
    const [a, b] = [add(140, 8, '2026-12-01T10:05:00Z'), add(150, 5, '2026-12-01T10:06:00Z')]
    for (const both of [
      merge.mergeData(a, b, merge.syncFields(start)),
      merge.mergeData(b, a, merge.syncFields(start)),
    ]) {
      expect(both.sessions[0].exercises[0].sets.map(set => set.weight).sort()).toEqual([100, 140, 150])
      for (const set of ['100x8', '140x8', '150x5']) expect(both.draft?.note).toContain(set)
    }
  })
  it('makes one workout of two started separately', () => {
    const own = (id: string, lift: string, name: string, at: string): AppData => {
      const value = data({ ...session([[lift, 100, 8]], at), id }, `${name}\n100x8`, at)
      return { ...value, draft: { ...value.draft!, editingSessionId: id } }
    }
    const [a, b] = [
      own('a', 'pec-deck', 'Pec Deck', '2026-12-01T10:05:00Z'),
      own('b', 'shoulder-press', 'Shoulder Press', '2026-12-01T10:06:00Z'),
    ]
    const base = merge.syncFields({ ...createSeedData(), sessions: [] })
    for (const both of [merge.mergeData(a, b, base), merge.mergeData(b, a, base)]) {
      expect(both.sessions).toHaveLength(1)
      expect(Object.keys(count(both)).sort()).toEqual(['pec-deck', 'shoulder-press'])
      expect(both.draft?.editingSessionId).toBe('a')
      expect(both.draft?.note).toContain('Pec Deck')
      expect(both.draft?.note).toContain('Shoulder Press')
    }
  })
})
