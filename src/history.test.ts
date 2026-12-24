import { describe, expect, it } from 'vitest'
import { createHistorySessions, createSeedData, createStartingPointSessions } from './data'
import { normalizeData } from './storage'

const latest = (routineId: string) => createHistorySessions().filter(session => session.routineId === routineId).at(-1)!
const topSet = (routineId: string, exerciseId: string) => latest(routineId).exercises.find(exercise => exercise.exerciseId === exerciseId)!.sets[0]

describe('training history', () => {
  it('runs from late September to early November and ends at the current lifts', () => {
    const sessions = createHistorySessions()
    expect(sessions[0].date >= '2026-09-20').toBe(true)
    expect(sessions.at(-1)!.date <= '2026-11-08').toBe(true)
    expect(topSet('push', 'incline-chest-press')).toMatchObject({ weight: 80, reps: 6 })
    expect(topSet('push', 'pec-deck')).toMatchObject({ weight: 140 })
    expect(topSet('pull', 'lat-pulldown')).toMatchObject({ weight: 140, reps: 9 })
    expect(topSet('pull', 'seated-row')).toMatchObject({ weight: 130, reps: 7 })
    expect(latest('legs').exercises.map(exercise => exercise.exerciseId)).toEqual(['leg-press'])
    expect(topSet('legs', 'leg-press')).toMatchObject({ weight: 225 })
  })

  const v1Document = (extraSessions = createStartingPointSessions()) => ({ ...createSeedData(), startingDataVersion: 1, sessions: extraSessions })

  it('is never added to anyone\'s saved workouts', () => {
    expect(normalizeData(v1Document())!.sessions).toEqual(createStartingPointSessions())
    expect(normalizeData(v1Document([]))!.sessions).toEqual([])
  })

  it('keeps history that was already saved', () => {
    const sessions = [...createStartingPointSessions(), ...createHistorySessions()]
    expect(normalizeData(v1Document(sessions))!.sessions).toEqual(sessions)
  })
})
