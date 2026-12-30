import { describe, expect, it } from 'vitest'
import { coachFacts, unsupportedNumbers } from './coach-facts'
import type { Session } from './types'

const workout = (date: string, weight: number, reps: number): Session => ({
  id: date,
  date,
  savedAt: `${date}T10:00:00Z`,
  routineId: 'push',
  routineName: 'Push',
  orderKind: 'one-off',
  actualExerciseOrder: [],
  rawNote: '',
  exercises: [
    {
      exerciseId: 'press',
      exerciseName: 'Shoulder Press',
      position: 1,
      sets: [{ id: date, weight, reps, bodyweight: false }],
    },
  ],
})
const log = [workout('2026-12-01', 105, 10), workout('2026-12-08', 110, 9), workout('2026-12-15', 115, 8)]
const facts = coachFacts(log, 'How is my shoulder press?')

it('works out the best set, the last set and a next target in code', () => {
  expect(facts).toContain('Best set ever: 115 lb x 8 on 2026-12-15')
  expect(facts).toContain('last time (2026-12-15) 115 lb x 8')
  expect(facts).toContain('Done in 3 workouts')
})

describe('numbers in an answer', () => {
  it.each([
    'Your best is 115 lb for 8 reps.',
    'On December 8 you did 110 for 9.',
    'You have 3 workouts, the last on 2026-12-15.',
    'Do 3 sets next time.',
    'Add 5 lb and do 3 sets of 8.',
    'Your last Shoulder Press had 1 set, 920 pounds in all.',
    'Rest 2 minutes between sets.',
  ])('accepts "%s"', answer => expect(unsupportedNumbers(answer, facts)).toEqual([]))
  it.each([
    ['Your best is 110 lb for 15 reps.', ['110 × 15']],
    ['Your best is 115 x 9.', ['115 × 9']],
    ['Your best is 200 lb.', ['200']],
    ['On December 9 you did 110 for 9.', ['December 9']],
    ['You have gained ten pounds in two weeks.', ['10', '2']],
    ['You did 9 reps at 105 lb.', ['105 × 9']],
  ])('flags "%s"', (answer, flagged) => expect(unsupportedNumbers(answer, facts)).toEqual(flagged))
  it('knows the older workouts when the model was given them', () => {
    const answer = 'You did 105 for 10 on 2026-12-01.'
    expect(unsupportedNumbers(answer, facts)).not.toEqual([])
    expect(unsupportedNumbers(answer, facts, log)).toEqual([])
  })
  it("does not accept another lift's best or date", () => {
    const deck = workout('2026-12-13', 130, 12)
    deck.exercises[0] = { ...deck.exercises[0], exerciseId: 'deck', exerciseName: 'Pec Deck' }
    const both = coachFacts([...log, deck], 'How are my shoulder press and pec deck?')
    expect(unsupportedNumbers('Your best Pec Deck set is 130 lb x 12.', both)).toEqual([])
    expect(unsupportedNumbers('Your best Shoulder Press set is 130 lb x 12.', both)).toEqual(['130 × 12'])
    expect(unsupportedNumbers('Your best Shoulder Press was on 2026-12-13.', both)).toEqual(['2026-12-13'])
  })
})
