import { describe, expect, it } from 'vitest'
import { withExercise } from './exercises'
import { addToNote, parseWorkoutNote } from './parser'
import { compareLift } from './Summary'
import type { Session } from './types'

const exercise = (id: string, name: string, bodyweight = false) => ({ id, name, aliases: [], bodyweight })
const list = [exercise('deck', 'Pec Deck'), exercise('press', 'Shoulder Press')]

it('adds a set to the right exercise when two share a line', () => {
  const note = addToNote('Pec Deck 130x10 / Shoulder Press 70x8', 'Pec Deck\n110x12', list)
  const sets = parseWorkoutNote(note, list).exercises.map(item => [item.exercise.id, item.sets.map(set => set.weight)])
  expect(sets).toEqual([
    ['deck', [130, 110]],
    ['press', [70]],
  ])
})

it('brings an archived exercise back instead of making a second one', () => {
  const routine = { id: 'r', name: 'Push', variations: [], exercises: [{ ...list[0], archived: true }] }
  const { routine: next, id } = withExercise(routine, 'pec deck')
  expect(id).toBe('deck')
  expect(next.exercises).toEqual([{ ...list[0], archived: false }])
})

describe('bodyweight bests', () => {
  const pull = (id: string, date: string, weight: number, reps: number): Session => ({
    id,
    date,
    savedAt: `${date}T10:00:00Z`,
    routineId: 'pull',
    routineName: 'Pull',
    orderKind: 'one-off',
    actualExerciseOrder: [],
    rawNote: '',
    exercises: [
      { exerciseId: 'pull-up', exerciseName: 'Pull Up', position: 1, sets: [{ id, weight, reps, bodyweight: true }] },
    ],
  })
  const best = (before: [number, number], now: [number, number]) => {
    const [a, b] = [pull('a', '2026-12-01', ...before), pull('b', '2026-12-08', ...now)]
    return compareLift(b.exercises[0], [a, b], b).record
  }
  it('counts added weight as better and dropping it as not', () => {
    expect(best([0, 8], [5, 8])).toBe(true)
    expect(best([5, 8], [0, 8])).toBe(false)
  })
})
