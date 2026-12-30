import { beforeEach, describe, expect, it } from 'vitest'
import { createSeedData, createStartingPointSessions } from './data'
import { getLocalDataUpdatedAt, loadData, normalizeData, saveData } from './storage'

describe('starting workout history', () => {
  it('uses the supplied weights without turning incomplete entries into sets', () => {
    const sessions = createStartingPointSessions()
    expect(sessions).toHaveLength(4)
    expect(sessions.some(session => session.id.startsWith('two-week-sample-'))).toBe(false)

    const push = sessions.find(session => session.routineId === 'push')!
    expect(push.exercises.find(exercise => exercise.exerciseId === 'pec-deck')?.sets).toHaveLength(1)
    expect(
      push.exercises
        .find(exercise => exercise.exerciseId === 'tricep-pushdown')
        ?.sets.map(set => [set.weight, set.reps]),
    ).toEqual([
      [100, 10],
      [100, 6],
    ])

    const pull = sessions.find(session => session.routineId === 'pull')!
    expect(
      pull.exercises
        .find(exercise => exercise.exerciseId === 'pull-up')
        ?.sets.map(set => [set.weight, set.reps, set.bodyweight]),
    ).toEqual([
      [0, 10, true],
      [0, 8, true],
    ])
    expect(pull.exercises.find(exercise => exercise.exerciseId === 'wide-row')?.sets[0]).toMatchObject({
      weight: 90,
      reps: 9,
    })

    const pressFirst = sessions.find(session => session.id.endsWith('legs-press'))!
    expect(pressFirst.exercises.some(exercise => exercise.exerciseId === 'calf-raise')).toBe(false)
    expect(pressFirst.exercises.find(exercise => exercise.exerciseId === 'leg-extension')?.sets).toHaveLength(1)

    const extensionFirst = sessions.find(session => session.id.endsWith('legs-extensions'))!
    expect(
      extensionFirst.exercises
        .find(exercise => exercise.exerciseId === 'leg-press')
        ?.sets.map(set => [set.weight, set.reps]),
    ).toEqual([
      [225, 12],
      [225, 8],
    ])
  })
})

describe('stored workout preferences', () => {
  it('preserves parked drafts and custom rest times during data migration', () => {
    const seed = createSeedData()
    const parked = {
      routineId: 'pull',
      variationId: 'pull-ups-first',
      date: '2026-09-19',
      note: 'Pull Up x8',
      order: ['pull-up'],
      updatedAt: '2026-09-19T12:00:00.000Z',
    }
    const realSession = { ...createStartingPointSessions()[0], id: 'my-real-session' }
    const fillerSession = { ...createStartingPointSessions()[0], id: 'two-week-sample-old' }
    const normalized = normalizeData({
      ...seed,
      startingDataVersion: undefined,
      sessions: [realSession, fillerSession],
      drafts: [parked],
      restSeconds: { 'pull-up': 195 },
    })

    expect(normalized?.drafts).toEqual([parked])
    expect(normalized?.restSeconds?.['pull-up']).toBe(195)
    expect(normalized?.sessions).toEqual([realSession, fillerSession])
  })
})

describe('saved data stays as the user left it', () => {
  beforeEach(() => localStorage.clear())
  const session = (id: string) => ({ ...createStartingPointSessions()[0], id })

  it('starts a new log empty, so no example is saved to a new account', () => {
    expect(loadData().sessions).toEqual([])
  })

  it.each([undefined, 1, 2])('returns stored sessions untouched and adds none (starting data version %s)', version => {
    const sessions = [session('my-real-session'), session('starting-2026-09-17-push'), session('two-week-sample-old')]
    const stored = JSON.parse(JSON.stringify({ ...createSeedData(), startingDataVersion: version, sessions }))
    expect(normalizeData(stored)?.sessions).toEqual(sessions)
  })

  it('keeps the order and names of routines, exercises and variations', () => {
    const data = createSeedData()
    data.routines.reverse()
    data.routines[0].name = 'Lower body'
    data.routines[0].exercises.reverse()
    data.routines[0].variations[0].exerciseIds.reverse()
    data.routines[0].variations[0].name = 'My order'
    data.routines[1].archived = true
    data.routines.push({ id: 'mine', name: 'Pull', exercises: [], variations: [] })
    expect(normalizeData(JSON.parse(JSON.stringify(data)))?.routines).toEqual(data.routines)
  })

  it('keeps the order when upgrading an older document, and still adds new starter exercises', () => {
    const data = createSeedData()
    data.routines.reverse()
    const push = data.routines.find(routine => routine.id === 'push')!
    push.exercises = push.exercises.filter(exercise => exercise.id !== 'pec-deck').reverse()
    push.variations[0].exerciseIds = push.exercises.map(exercise => exercise.id)
    const upgraded = normalizeData(JSON.parse(JSON.stringify({ ...data, schemaVersion: 2 })))!
    expect(upgraded.routines.map(routine => routine.id)).toEqual(['legs', 'pull', 'push'])
    expect(upgraded.routines[2].variations[0].exerciseIds).toEqual([...push.variations[0].exerciseIds, 'pec-deck'])
    expect(upgraded.routines[2].exercises.map(exercise => exercise.id)).toEqual([
      ...push.variations[0].exerciseIds,
      'pec-deck',
    ])
  })

  it('does not let an unreadable local copy outrank the account during sync', () => {
    saveData(createSeedData())
    localStorage.setItem('optimal-lifts:data', '{broken')
    expect(loadData().sessions).toEqual([])
    expect(getLocalDataUpdatedAt()).toBeNull()
  })
})
