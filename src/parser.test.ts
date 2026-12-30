import { describe, expect, it } from 'vitest'
import { estimatedOneRepMax, matchableExercises, parseWorkoutNote, readNote, writeSet } from './parser'
import { createSeedData } from './data'
import type { Exercise, Session } from './types'

const exercises: Exercise[] = [
  { id: 'pull-up', name: 'Pull Up', aliases: ['pullup', 'pull ups', 'pu'], bodyweight: true },
  { id: 'cable-row', name: 'Cable Row', aliases: ['c row'], bodyweight: false },
]

const sets = (note: string) =>
  parseWorkoutNote(note, exercises).exercises[0]?.sets.map(({ weight, reps }) => [weight, reps])

describe('workout parser', () => {
  it('reads one-line and multiline exercise entries', () => {
    const one = parseWorkoutNote('Pull Up 70x8 70x5', exercises)
    expect(one.exercises).toHaveLength(1)
    expect(sets('Pull Up 70x8 70x5')).toEqual([
      [70, 8],
      [70, 5],
    ])
    const many = parseWorkoutNote('Pull Up 70x8 70x5\nCable Row: 130x10 130x8', exercises)
    expect(many.exercises).toHaveLength(2)
  })

  it.each([
    [
      'Pull Up x8 x5',
      [
        [0, 8],
        [0, 5],
      ],
    ],
    [
      'Pull Up 0x8 0x5',
      [
        [0, 8],
        [0, 5],
      ],
    ],
    [
      'Pull Up bodyweight x8 x5',
      [
        [0, 8],
        [0, 5],
      ],
    ],
    [
      'Pull Up bwx8 bwx5',
      [
        [0, 8],
        [0, 5],
      ],
    ],
    [
      'Pull Up bw+25x8 bw+25x6',
      [
        [25, 8],
        [25, 6],
      ],
    ],
    [
      'Pull Up 15x8 x6',
      [
        [15, 8],
        [15, 6],
      ],
    ],
    ['Pull Up bw+5x8', [[5, 8]]],
    [
      'Cable Row 65 x 10 x 10 x 8',
      [
        [65, 10],
        [65, 10],
        [65, 8],
      ],
    ],
    [
      'Cable Row 135 8,8,6',
      [
        [135, 8],
        [135, 8],
        [135, 6],
      ],
    ],
    [
      'Cable Row 3x10 @ 65',
      [
        [65, 10],
        [65, 10],
        [65, 10],
      ],
    ],
  ])('parses %s', (note, expected) => expect(sets(note)).toEqual(expected))

  it('resets explicit bodyweight and never carries load between exercises', () => {
    const result = parseWorkoutNote('Pull Up 15x8 bodyweight x6\nCable Row x10', exercises)
    expect(result.exercises[0].sets.map(s => s.weight)).toEqual([15, 0])
    expect(result.exercises).toHaveLength(1)
    expect(result.issues.map(issue => issue.kind)).toEqual(['incomplete'])
  })

  it('does not turn a load alone into a completed set', () => {
    const result = parseWorkoutNote('Cable Row 135', exercises)
    expect(result.exercises).toHaveLength(0)
    expect(result.issues[0].kind).toBe('incomplete')
  })

  it('keeps valid sets but flags an unfinished trailing set', () => {
    const result = parseWorkoutNote('Cable Row 110x12 120x', exercises)
    expect(result.exercises[0].sets.map(set => [set.weight, set.reps])).toEqual([[110, 12]])
    expect(result.issues).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'incomplete' })]))
  })

  it('calculates Epley estimated 1RM', () => expect(estimatedOneRepMax(100, 10)).toBe(133.3))
})

describe('realistic workout lines', () => {
  const lifts: Exercise[] = [
    ...exercises.map(item => (item.id === 'cable-row' ? { ...item, aliases: ['c row', 'seated cable row'] } : item)),
    { id: 'bench', name: 'Bench', aliases: [], bodyweight: false },
    { id: 'press-2', name: 'Press 2', aliases: [], bodyweight: false },
  ]
  const read = (note: string) => {
    const result = parseWorkoutNote(note, lifts)
    return {
      sets: result.exercises.flatMap(entry => entry.sets.map(set => [set.weight, set.reps])),
      issues: result.issues.map(issue => issue.kind),
    }
  }

  it.each([
    ['Bench 135 lbs x 8', [[135, 8]]],
    ['Bench 135lbs x 8', [[135, 8]]],
    ['Bench 135×8', [[135, 8]]],
    [
      'Bench 135 3x8',
      [
        [135, 8],
        [135, 8],
        [135, 8],
      ],
    ],
    ['Bench 225 5x5', Array(5).fill([225, 5])],
    [
      'Bench 135 3 sets of 8',
      [
        [135, 8],
        [135, 8],
        [135, 8],
      ],
    ],
    [
      'Bench 135x8, 225 5,5,5',
      [
        [135, 8],
        [225, 5],
        [225, 5],
        [225, 5],
      ],
    ],
    [
      'Bench 135 8,8,6 155 5,5',
      [
        [135, 8],
        [135, 8],
        [135, 6],
        [155, 5],
        [155, 5],
      ],
    ],
    [
      'Bench 3x12 @ 20, 2x10 @ 25',
      [
        [20, 12],
        [20, 12],
        [20, 12],
        [25, 10],
        [25, 10],
      ],
    ],
    [
      'Bench 135x8,8,6',
      [
        [135, 8],
        [135, 8],
        [135, 6],
      ],
    ],
    [
      'Bench 135x8, 145x6, 155x4',
      [
        [135, 8],
        [145, 6],
        [155, 4],
      ],
    ],
    [
      'Bench 135x8\nx6',
      [
        [135, 8],
        [135, 6],
      ],
    ],
    ['Bench 135x8 @ 9', [[135, 8]]],
    ['Bench 135x8 2 RIR', [[135, 8]]],
    ['Bench 1. 135x8', [[135, 8]]],
    ['Bench 5 lb x 12', [[5, 12]]],
    ['Bench 7.5x12', [[7.5, 12]]],
    [
      'Bench 10 12,12,10',
      [
        [10, 12],
        [10, 12],
        [10, 10],
      ],
    ],
    ['SeatedCableRow 130x10', [[130, 10]]],
    ['Press 2 225x8', [[225, 8]]],
    [
      'pull ups 10,8,7',
      [
        [0, 10],
        [0, 8],
        [0, 7],
      ],
    ],
    [
      'pull ups 3x8',
      [
        [0, 8],
        [0, 8],
        [0, 8],
      ],
    ],
    ['pull ups 10', [[0, 10]]],
    [
      'Bench 135 3 sets 8 reps',
      [
        [135, 8],
        [135, 8],
        [135, 8],
      ],
    ],
    [
      'Bench 3 sets of 8 at 135',
      [
        [135, 8],
        [135, 8],
        [135, 8],
      ],
    ],
    [
      'Bench 3 x 8 x 135',
      [
        [135, 8],
        [135, 8],
        [135, 8],
      ],
    ],
    ['Bench 135 for 8', [[135, 8]]],
    ['Bench 135*8', [[135, 8]]],
    [
      'Bench 135x10,185x8,225x5',
      [
        [135, 10],
        [185, 8],
        [225, 5],
      ],
    ],
    ['- Bench 225x5', [[225, 5]]],
    ['1. Bench 225x5', [[225, 5]]],
    ['Bench 135x8 90s rest', [[135, 8]]],
    ['Bench 135x8 1:30 rest', [[135, 8]]],
    ['Bench 135x8 1 in the tank', [[135, 8]]],
    ['Bench 135x8\nRPE 8', [[135, 8]]],
    ['Bench 135x8\n1:30 rest', [[135, 8]]],
    [
      'Bench 135x8\nfelt strong\n135x6',
      [
        [135, 8],
        [135, 6],
      ],
    ],
    [
      'pull ups bw 3x10',
      [
        [0, 10],
        [0, 10],
        [0, 10],
      ],
    ],
    [
      'pull ups 25 8,8,6',
      [
        [25, 8],
        [25, 8],
        [25, 6],
      ],
    ],
  ])('reads every set of %j without questions', (note, expected) =>
    expect(read(note)).toEqual({ sets: expected, issues: [] }),
  )

  it.each([
    'Bench 60kg x 5',
    'Bench 60 kg 3x5',
    'Bench 60x5 kg',
    'Bench 315x5x3',
    'Bench 5x5',
    'Bench 3x12 @ 8',
    'Bench x8',
    'Bench 0x8',
    'Bench 135x800',
    'Bench 9999x8',
    'Bench 135x8.5',
    'Bench 12x50lbs',
    'Bench 102,5x8',
    'Bench set 2: 10x12',
    'pull ups 5x5',
    'pushdown 50x10',
  ])('asks for a review instead of saving a guess for %j', note => {
    const result = read(note)
    expect(result.sets).toEqual([])
    expect(result.issues).toHaveLength(1)
  })

  it.each([
    'Bench 135x8 3 sets',
    'Bench 135x8 for 3 sets',
    'Bench 135 x 8 reps x 3 sets',
    'Bench 135x8-10',
    'Bench 135x8, 95',
    'Bench 135x8 145 6',
    'pull ups bw-20x8',
    'pull ups assisted 40x8',
    'pull ups -20x8',
    'Bench 135x8 (x3)',
    'Bench 135x8 x3',
    'Bench goal 225x5',
    'Bench 135x8 goal 225x5',
    'Bench 45s x 10',
  ])('flags leftover numbers in %j that may be a missed set', note => expect(read(note).issues).toEqual(['ambiguous']))

  it('does not save another exercise as the lift above it', () => {
    expect(read('Cable Row 130x10\nDeadlift 315x5')).toEqual({ sets: [[130, 10]], issues: ['unrecognized'] })
    expect(read('Cable Row 130x10\nwarmup 95x10')).toEqual({
      sets: [
        [130, 10],
        [95, 10],
      ],
      issues: [],
    })
  })

  it('keeps earlier sets when the exercise is named again with only a comment', () => {
    expect(read('Cable Row 130x10\nCable Row — felt strong')).toEqual({ sets: [[130, 10]], issues: [] })
  })

  it('reads back exactly what writeSet writes', () => {
    for (const weight of [0, 2.5, 5, 10, 12.5, 135, 2000]) {
      expect(read(`Bench ${writeSet(weight, 8, false)} ${writeSet(weight, 6, false)}`)).toEqual({
        sets: [
          [weight, 8],
          [weight, 6],
        ],
        issues: [],
      })
      expect(read(`Pull Up ${writeSet(weight, 8, true)}`)).toEqual({ sets: [[weight, 8]], issues: [] })
    }
  })

  it.each(['/', '+', ',', 'superset', 'ss', 'then', ''])(
    'gives each lift its own sets when a line joins them with %j',
    joiner => {
      const result = parseWorkoutNote(`Cable Row 225x5 ${joiner} bench 135x8`, lifts)
      expect(result.issues).toEqual([])
      expect(result.exercises.map(entry => [entry.exercise.id, entry.sets.map(set => [set.weight, set.reps])])).toEqual(
        [
          ['cable-row', [[225, 5]]],
          ['bench', [[135, 8]]],
        ],
      )
    },
  )

  it.each([
    'Bench 135x8\nhip thrusts: 185x8',
    'Bench 135x8\nhip thrusts\n185x8',
    'Bench 135x8\nBack extension 100x10',
    'Bench 135x8 / lunge 50x10',
    'Bench 135x8 lunge 50x10',
    'hip thrusts: 185x8',
    'goal 225x5',
    'Bench / Cable Row 135x8',
  ])('flags sets of an exercise it does not know in %j', note => {
    expect(read(note).issues).toEqual(['unrecognized'])
  })

  it.each([
    ['Lateral Raise', 'Lateral Raises'],
    ['Crunch', 'Crunches'],
    ['Leg Extension', 'Leg Extensions'],
    ['Pull Up', 'Pull Ups'],
    ['Lat Pulldown', 'Lat Pulldowns'],
    ['Dumbbell Row', 'Dumbbell Rows'],
    ['Rear Delt', 'Rear Delt Fly'],
  ])('keeps %s and a separate %s apart', (name, added) => {
    const starters = createSeedData().routines.flatMap(routine => routine.exercises)
    const all = [...starters, { id: 'mine', name: added, aliases: [], bodyweight: false }]
    const idOf = (note: string) => parseWorkoutNote(note, all).exercises[0].exercise.id
    expect(idOf(`${added}\n50x10`)).toBe('mine')
    expect(idOf(`${name}\n50x10`)).toBe(starters.find(exercise => exercise.name === name)!.id)
  })

  it('still reads a saved session after its exercise is renamed, archived or removed', () => {
    const session: Session = {
      id: 's',
      date: '2026-10-01',
      savedAt: '2026-10-01T12:00:00Z',
      routineId: 'push',
      routineName: 'Push',
      orderKind: 'one-off',
      actualExerciseOrder: ['bench', 'fly'],
      exercises: [
        {
          exerciseId: 'bench',
          exerciseName: 'Bench',
          position: 1,
          sets: [{ id: 'a', weight: 5, reps: 5, bodyweight: false }],
        },
        {
          exerciseId: 'fly',
          exerciseName: 'Fly',
          position: 2,
          sets: [{ id: 'b', weight: 20, reps: 12, bodyweight: false }],
        },
      ],
      rawNote: 'Bench 225 5x5\nFly 20x12',
    }
    const fly = { id: 'fly', name: 'Cable Side Raise', aliases: [], bodyweight: false }
    for (const now of [
      [lifts[2], fly],
      [lifts[2], { ...fly, name: 'Fly', archived: true }],
      [lifts[2]],
      [lifts[2], fly, { ...fly, id: 'new', name: 'Fly' }],
    ]) {
      const all = matchableExercises(now, session)
      expect(readNote(session.rawNote, all, session).exercises.map(entry => entry.sets)).toEqual(
        session.exercises.map(entry => entry.sets),
      )
      const edited = readNote('Bench 225 5x5\nFly 20x13', all, session)
      expect(edited.issues).toEqual([])
      expect(edited.exercises.map(entry => [entry.exercise.id, entry.exercise.name, entry.sets.length])).toEqual([
        ['bench', 'Bench', 5],
        ['fly', 'Fly', 1],
      ])
    }
  })
})
