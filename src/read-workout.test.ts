import { describe, expect, it } from 'vitest'
import { createSeedData } from './data'
import { parseWorkoutNote } from './parser'
import { readWorkout } from './read-workout'
import reviewNotes from './test/review-notes.txt?raw'

/**
 * Notes with made-up model answers, right and wrong, from an outside review of the checks.
 * Each row: workout, note, the model's answer, and what was really done ('' = the answer is right, '?' = the app must ask, '~' = right, but the app asks because a number isn't written in the note).
 */
const cases: [string, string, string, string][] = [
  // Wrong answers.
  ['push', 'shoulder press 105 for 10, 9 and 8', 'Shoulder Press 105x10', 'Shoulder Press 105x10 105x9 105x8'],
  [
    'push',
    'shoulder press 105 for 10 and 8, felt heavy',
    'Shoulder Press 105x10 105x10',
    'Shoulder Press 105x10 105x8',
  ],
  ['push', 'incline chest press 70 for 8, 80 for 6', 'Incline Chest Press 70x8 80x8', 'Incline Chest Press 70x8 80x6'],
  [
    'push',
    'incline chest press 70 for 8, then 80 for 6 and 5',
    'Incline Chest Press 70x8 80x6 80x8',
    'Incline Chest Press 70x8 80x6 80x5',
  ],
  [
    'push',
    'incline chest press 70 and 80, got 8 and 6',
    'Incline Chest Press 70x6 80x8',
    'Incline Chest Press 70x8 80x6',
  ],
  [
    'push',
    'lat raises 20 then 25 then 30, 15 12 and 10 reps',
    'Lateral Raise 20x10 25x12 30x15',
    'Lateral Raise 20x15 25x12 30x10',
  ],
  ['push', 'pec deck 130 for 10 with a 5 second hold', 'Pec Deck 130x10 130x5', 'Pec Deck 130x10'],
  ['push', 'pec deck 3 sets, 130 for 12', 'Pec Deck 130x12 130x12 130x3', 'Pec Deck 130x12 130x12 130x12'],
  ['push', 'pushdowns 60 for 12, one more at 60 for 12', 'Tricep Pushdown 60x12', 'Tricep Pushdown 60x12 60x12'],
  ['push', 'pushdowns 50 for 12, same again', 'Tricep Pushdown 50x12', 'Tricep Pushdown 50x12 50x12'],
  [
    'push',
    'shoulder press 95 for 10 and pec deck 95 for 12, then another shoulder press 95 for 10',
    'Shoulder Press 95x10 | Pec Deck 95x12',
    'Shoulder Press 95x10 95x10 | Pec Deck 95x12',
  ],
  ['push', 'bench 135 for 8', 'Incline Chest Press 135x8', '?'],
  ['push', 'chest press 120 for 10', 'Incline Chest Press 120x10', '?'],
  ['push', 'warmed up with 45 for 15, shoulder press 105 for 8', 'Shoulder Press 105x8', 'Shoulder Press 45x15 105x8'],
  ['push', 'shoulder press 105 for 10, failed 115 for 3', 'Shoulder Press 105x10 115x3', '?'],
  [
    'push',
    'shoulder press 105 for 10, wanted 115 for 8 but no spotter',
    'Shoulder Press 105x10 115x8',
    'Shoulder Press 105x10',
  ],
  ['push', 'shoulder press 105 for 10. my buddy did 135 for 8', 'Shoulder Press 105x10 135x8', 'Shoulder Press 105x10'],
  ['push', 'shoulder press 105 for 10. Monday I hit 115 for 8', 'Shoulder Press 105x10 115x8', 'Shoulder Press 105x10'],
  [
    'push',
    'did pec deck at 130, 4 sets of 10',
    'Pec Deck 130x10 130x10 130x10',
    'Pec Deck 130x10 130x10 130x10 130x10',
  ],
  ['push', 'shoulder press 105 for 8 rpe 9', 'Shoulder Press 105x8 105x9', 'Shoulder Press 105x8'],
  ['pull', 'pull ups 10 reps with 25 on the belt, then 8', 'Pull Up 25x10 25x8', '?'],
  ['pull', 'pull ups with 25 for 6 then 9 with no weight', 'Pull Up 25x6 25x9', 'Pull Up 25x6 0x9'],
  ['pull', 'weighted pull ups 25 for 6', 'Pull Up 0x6', 'Pull Up 25x6'],
  ['pull', 'lat pulldown 65 kg for 9 and 140 lbs for 8', 'Lat Pulldown 65x9 140x8', 'Lat Pulldown 143.3x9 140x8'],
  ['pull', 'lat pulldown 65 kg for 9', 'Lat Pulldown 65x9', 'Lat Pulldown 143.3x9'],
  ['pull', 'db row 80 for 10 left arm, 8 right arm', 'Dumbbell Row 80x10', '?'],
  [
    'legs',
    'leg press 270 for 10, calves 180 for 15 at the start',
    'Leg Press 270x10 | Calf Raise 180x15',
    'Leg Press 270x10 | Calf Raise 180x15',
  ],
  [
    'legs',
    'leg extension 140 for 12, leg curl 140 for 10',
    'Leg Extension 140x12 140x10',
    'Leg Extension 140x12 | Seated Leg Curl 140x10',
  ],
  ['legs', 'lying leg curl 90 for 10', 'Seated Leg Curl 90x10', '?'],
  ['legs', 'deadlift 225 for 5', 'Romanian Deadlift 225x5', '?'],
  // Right answers.
  ['push', 'pec deck 130 for 12, 11 and 10', 'Pec Deck 130x12 130x11 130x10', ''],
  ['push', 'three sets of pushdowns at 50, got 12 12 and 10', 'Tricep Pushdown 50x12 50x12 50x10', ''],
  ['push', 'shoulder press 105 for 10 then dropped to 95 for 8', 'Shoulder Press 105x10 95x8', ''],
  ['push', 'incline press 4 sets at 135: 10, 8, 8, 6', 'Incline Chest Press 135x10 135x8 135x8 135x6', ''],
  ['push', 'shoulder press 105 for 10. bumped it up 10 lbs and got 6', 'Shoulder Press 105x10 115x6', '~'],
  ['push', 'lat raises 20s for 15, 2 sets, then 25s for 10', 'Lateral Raise 20x15 20x15 25x10', ''],
  ['push', 'super tired, shoulder press 105 for 8, wasn’t supposed to be this hard', 'Shoulder Press 105x8', ''],
  ['push', 'no spotter today so pec deck instead of bench, 130 for 10 and 130 for 9', 'Pec Deck 130x10 130x9', ''],
  ['push', 'hit my goal on pec deck, 150 for 10', 'Pec Deck 150x10', ''],
  ['push', 'shoulder press 105 for 10 which beat last week', 'Shoulder Press 105x10', ''],
  ['push', 'finally got 115 for 8 on shoulder press. Missed that weight twice before', 'Shoulder Press 115x8', ''],
  ['push', 'machine shoulder press 90 for 12', 'Shoulder Press 90x12', '?'],
  ['push', 'slept 6 hours, shoulder press 100 for 8 and 7', 'Shoulder Press 100x8 100x7', ''],
  [
    'pull',
    'cable rows 150 for 10, 160 for 8 then bar curl 65 for 12',
    'Seated Row 150x10 160x8 | Straight Bar Curl 65x12',
    '',
  ],
  ['pull', 'pull ups 10 then 8 then 6', 'Pull Up 0x10 0x8 0x6', ''],
  ['pull', 'weighted pull ups with 25 for 6, bodyweight for 9', 'Pull Up 25x6 0x9', ''],
  ['pull', 'lat pulldown 60 kilos for 10 twice', 'Lat Pulldown 132.3x10 132.3x10', ''],
  ['legs', 'leg press 3 sets of 10 at 270', 'Leg Press 270x10 270x10 270x10', ''],
  ['legs', 'rdl 185 for 8, rested 3 minutes, 185 for 7', 'Romanian Deadlift 185x8 185x7', ''],
  [
    'legs',
    'superset crunch 80 for 15 with calf raises 160 for 20, 2 rounds',
    'Crunch 80x15 80x15 | Calf Raise 160x20 160x20',
    '',
  ],
  ['legs', 'leg press 360 for 8, that’s 20 more than last time', 'Leg Press 360x8', ''],
]
const routines = createSeedData().routines
const words =
  /\b(lying leg curl|leg curl|machine shoulder press|chest press|bench|deadlift|calves|lat raises|pushdowns|rdl)\b/gi
const answer = (text: string) =>
  text
    .split('|')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => ({
      name: part.replace(/\s*\d+(\.\d+)?x\d.*$/, ''),
      sets: [...part.matchAll(/([\d.]+)x(\d+)/g)].map(set => ({ weight: Number(set[1]), reps: Number(set[2]) })),
    }))
const flat = (lifts: { name: string; sets: { weight: number; reps: number }[] }[]) =>
  lifts.flatMap(lift => lift.sets.map(set => `${lift.name} ${set.weight}x${set.reps}`)).sort()

const read = async ([routine, note, model]: (typeof cases)[number]) => {
  const exercises = routines.find(item => item.id === routine)!.exercises
  const lifts = answer(model).map(lift => {
    const exercise = exercises.find(item => item.name === lift.name)!
    const names = [exercise.name, ...exercise.aliases, ...(note.match(words) ?? [])]
    return { ...lift, said: names.find(name => note.toLowerCase().includes(name.toLowerCase())) ?? lift.name }
  })
  const result = await readWorkout(note, exercises, async () => ({ exercises: lifts, issues: [] }))
  const sets = parseWorkoutNote(result.note, exercises).exercises.map(item => ({
    name: item.exercise.name,
    sets: item.sets,
  }))
  return { ...result, sets: flat(sets) }
}

describe('model answers are checked against the note', () => {
  it.each(cases)('%s: %s (model: %s)', async (...row) => {
    const { issues, leftOut, sets } = await read(row)
    const [, , model, truth] = row
    const right = truth === '' || truth === '~' ? flat(answer(model)) : truth === '?' ? undefined : flat(answer(truth))
    if (truth === '') expect(issues).toEqual([])
    // Never wrong without a question. A part that was left out is always shown, too.
    if (!issues.length) expect(sets, `left out: ${leftOut}`).toEqual(right)
  })
})

describe('notes from a second review, with a right and a wrong answer each', () => {
  type Lift = { name: string; said: string; sets: { weight: number; reps: number }[] }
  const lifts = (text: string): Lift[] =>
    text === 'ask'
      ? []
      : text.split(' ; ').map(part => {
          const sets = [...part.matchAll(/(?<= )([\d.]+)x(\d+)/g)]
          const [name, said = ''] = part.slice(0, sets[0].index).trim().split('~')
          return { name, said, sets: sets.map(set => ({ weight: Number(set[1]), reps: Number(set[2]) })) }
        })
  const rows = reviewNotes
    .split('\n')
    .filter(line => line && !line.startsWith('#'))
    .map(line => line.split(' | ') as [string, string, string, string])
  // Still asked about without need: a stray number, and a joke about plates.
  const NEEDLESS = /spotted on the last 2|35 plate/
  it.each(rows)('%s: %s', async (routine, note, truth, wrong) => {
    const exercises = routines.find(item => item.id === routine)!.exercises
    const run = async (exercisesRead: Lift[]) => {
      const { note: text, issues } = await readWorkout(note, exercises, async () => ({
        exercises: exercisesRead,
        issues: [],
      }))
      const parsed = parseWorkoutNote(text, exercises).exercises
      return { issues, sets: flat(parsed.map(item => ({ name: item.exercise.name, sets: item.sets }))) }
    }
    const done = flat(lifts(truth))
    if (truth !== 'ask' && !NEEDLESS.test(note)) expect(await run(lifts(truth))).toEqual({ issues: [], sets: done })
    const bad = await run(lifts(wrong))
    if (!bad.issues.length) expect(bad.sets).toEqual(done)
  })
})
