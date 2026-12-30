import { afterEach, describe, expect, it, vi } from 'vitest'
import { matchExercise, validateExtractedWorkout } from './gemini-parser'
import { extractWorkout } from '../api/parse'
import { parseWorkoutNote } from './parser'
const exercises = [
  { id: 'press', name: 'Incline DB Press', aliases: ['Incline Dumbbell Press'], bodyweight: false },
  { id: 'pull', name: 'Pull Up', aliases: ['Pullup'], bodyweight: true },
]
const valid = {
  exercises: [
    {
      name: 'Incline Dumbbell Press',
      sets: [
        { weight: 70, reps: 7 },
        { weight: 70, reps: 7 },
      ],
    },
  ],
  issues: [],
}
describe('Gemini workout extraction', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('matches aliases and minor spelling variations without guessing unknown names', () => {
    expect(matchExercise('Incline Dumbell Press', exercises)?.id).toBe('press')
    expect(matchExercise('unknown machine', exercises)).toBeUndefined()
    const similar = [
      { ...exercises[0], id: 'a', name: 'Row A', aliases: [] },
      { ...exercises[0], id: 'b', name: 'Row B', aliases: [] },
    ]
    expect(matchExercise('Row C', similar)).toBeUndefined()
  })
  it('preserves repeated sets and canonicalizes exercise names', () => {
    expect(validateExtractedWorkout(valid, exercises, 'Incline Dumbbell Press 70 for 7, 70 for 7')).toEqual({
      note: 'Incline DB Press\n70x7\n70x7',
      issues: [],
    })
  })
  it('blocks unknown exercises and retains ambiguity warnings', () => {
    const result = validateExtractedWorkout(
      { exercises: [{ name: 'unknown', sets: [{ weight: 70, reps: 7 }] }], issues: ['Weight missing'] },
      exercises,
      'unknown 70x7',
    )
    expect(result.issues.length).toBeGreaterThanOrEqual(2)
    expect(result.note).toBe('')
  })
  it('never lets an impossible set through', () => {
    for (const set of [
      { weight: -1, reps: 7 },
      { weight: 70, reps: 7.5 },
      { weight: 70, reps: 700 },
    ]) {
      const result = validateExtractedWorkout(
        { exercises: [{ name: 'Incline Dumbbell Press', sets: [set] }], issues: [] },
        exercises,
        'Incline Dumbbell Press 70 for 7',
      )
      expect(result.note).toBe('')
      expect(result.issues.length).toBeGreaterThan(0)
    }
  })
  it('asks when the model makes up a number that is not in the note', () => {
    const result = validateExtractedWorkout(
      { exercises: [{ name: 'Incline Dumbbell Press', sets: [{ weight: 75, reps: 7 }] }], issues: [] },
      exercises,
      'Incline Dumbbell Press 70 for 7',
    )
    expect(result.note).toBe('')
    expect(result.issues.length).toBeGreaterThan(0)
  })
  it('does not log a decline press as an incline press', () => {
    expect(matchExercise('Decline Dumbbell Press', exercises)).toBeUndefined()
    const result = validateExtractedWorkout(
      { exercises: [{ name: 'Incline DB Press', said: 'decline press', sets: [{ weight: 70, reps: 7 }] }], issues: [] },
      exercises,
      'decline press 70 for 7',
    )
    expect(result.note).toBe('')
    expect(result.issues.length).toBeGreaterThan(0)
  })
  it('preserves bodyweight and added-load notation', () => {
    expect(
      validateExtractedWorkout(
        {
          exercises: [
            {
              name: 'Pull Up',
              sets: [
                { weight: 0, reps: 8 },
                { weight: 5, reps: 6 },
              ],
            },
          ],
          issues: [],
        },
        exercises,
        'Pull Up bodyweight for 8 then plus 5 for 6',
      ).note,
    ).toBe('Pull Up\nbw+0x8\nbw+5x6')
  })
  it('writes light loads so the parser reads them back as weights', () => {
    const { note } = validateExtractedWorkout(
      {
        exercises: [
          {
            name: 'Incline DB Press',
            sets: [
              { weight: 5, reps: 12 },
              { weight: 12.5, reps: 8 },
            ],
          },
        ],
        issues: [],
      },
      exercises,
      'Incline DB Press 5 for 12, 12.5 for 8',
    )
    const parsed = parseWorkoutNote(note, exercises)
    expect(parsed.issues).toEqual([])
    expect(parsed.exercises[0].sets.map(set => [set.weight, set.reps])).toEqual([
      [5, 12],
      [12.5, 8],
    ])
  })
  it('uses structured Gemini output for a natural-language workout', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(valid) }] } }],
        }),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const result = await extractWorkout(
      { note: 'I pressed seventy pounds for seven reps twice.', exercises },
      'test-key',
    )
    expect(result.note).toBe('Incline DB Press\n70x7\n70x7')
    const request = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(request.generationConfig.responseMimeType).toBe('application/json')
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('test-key')
  })
  it('rejects truncated and malformed responses without saving anything', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: JSON.stringify(valid) }] } }],
          }),
        ),
      ),
    )
    await expect(extractWorkout({ note: 'Press 70 for 7', exercises }, 'test-key')).rejects.toMatchObject({
      code: 'INVALID_EXTRACTION',
    })
  })
  it('handles missing credentials and provider quotas', async () => {
    await expect(extractWorkout({ note: 'Press 70 for 7', exercises }, '')).rejects.toMatchObject({
      code: 'AI_NOT_CONFIGURED',
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 429 })))
    await expect(extractWorkout({ note: 'Press 70 for 7', exercises }, 'test-key')).rejects.toMatchObject({
      status: 429,
    })
  })
})

describe('answers that use the right numbers the wrong way', () => {
  const list = [
    { id: 'deck', name: 'Pec Deck', aliases: [], bodyweight: false },
    { id: 'press', name: 'Shoulder Press', aliases: [], bodyweight: false },
  ]
  const lift = (name: string, ...sets: [number, number][]) => ({
    name,
    said: name.toLowerCase(),
    sets: sets.map(([weight, reps]) => ({ weight, reps })),
  })
  const check = (note: string, ...exercises: ReturnType<typeof lift>[]) =>
    validateExtractedWorkout({ exercises, issues: [] }, list, note)
  const note = 'pec deck was 130 for 10 then shoulder press was 70 for 8'
  it.each([
    ['swapped weight and reps', 'shoulder press, 50 for 12', [lift('Shoulder Press', [12, 50])]],
    ['reps from the other lift', note, [lift('Pec Deck', [130, 8]), lift('Shoulder Press', [70, 10])]],
    ['lifts swapped', note, [lift('Pec Deck', [70, 8]), lift('Shoulder Press', [130, 10])]],
    ['everything under one lift', note, [lift('Pec Deck', [130, 10], [70, 8])]],
  ])('asks about %s', (_name, text, answer) => expect(check(text, ...answer).issues).not.toEqual([]))
  it.each(['pec deck', undefined])('never offers a set under a lift the note does not name (said: %s)', said => {
    const answer = { exercises: [{ name: 'Shoulder Press', said, sets: [{ weight: 130, reps: 10 }] }], issues: [] }
    const result = validateExtractedWorkout(answer, list, 'then pec deck 130 for 10')
    expect(result.note).toBe('')
    expect(result.issues).not.toEqual([])
  })
  it.each([
    [note, [lift('Pec Deck', [130, 10]), lift('Shoulder Press', [70, 8])]],
    [
      '130 for 10 on pec deck, then 70 for 8 on shoulder press',
      [lift('Pec Deck', [130, 10]), lift('Shoulder Press', [70, 8])],
    ],
    ['pec deck 130 for 10, 9 and 8', [lift('Pec Deck', [130, 10], [130, 9], [130, 8])]],
    ['pec deck and shoulder press both 70 for 8', [lift('Pec Deck', [70, 8]), lift('Shoulder Press', [70, 8])]],
  ])('accepts the right reading of "%s"', (text, answer) => expect(check(text, ...answer).issues).toEqual([]))
})
