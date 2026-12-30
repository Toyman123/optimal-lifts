import {
  conflictingWord,
  countsIn,
  mentions,
  numbersIn,
  unclearWording,
  toPounds,
  fullName,
  relatedName,
  couldMean,
  unnamedVariant,
  weightIsInNote,
  withDigits,
} from './note-numbers.js'
import { NOTE_NUMBERS, writeSet } from './parser.js'
import type { Exercise } from './types'

export type ExtractedSet = { weight: number; reps: number }
/** What a model returns. `said` is the exercise in the person's own words, copied from the note. */
export type ExtractedWorkout = {
  exercises: { name: string; said?: string; sets: ExtractedSet[] }[]
  issues: string[]
}
/** `leftOut` lists skipped or planned parts of the note, so nothing disappears without a word. */
export type CheckedWorkout = { note: string; issues: string[]; leftOut?: string[] }

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/\b(?:dbs?|dumbbells|dumbells?)\b/g, 'dumbbell')
    .replace(/\bbbs?\b/g, 'barbell')
    .replace(/[^a-z0-9]/g, '')
    .replace(/s$/, '')

/** Finds the exercise with this exact name or alias. Near misses are left for the person to decide. */
export function matchExercise(name: string, exercises: Exercise[]) {
  const key = normalize(name)
  if (!key) return undefined
  const byName = exercises.filter(exercise => normalize(exercise.name) === key)
  const found = byName.length
    ? byName
    : exercises.filter(exercise => exercise.aliases.some(alias => normalize(alias) === key))
  if (found.length) return found.length === 1 ? found[0] : undefined
  // A slip of the finger ("inclien") is fine. A different word ("decline") never is.
  if (key.length < 8) return undefined
  const close = exercises.filter(exercise => {
    const names = [exercise.name, ...exercise.aliases]
    return !conflictingWord(name, names) && names.some(other => typos(key, normalize(other)) <= 2)
  })
  return close.length === 1 ? close[0] : undefined
}

/** Letters added, dropped or changed between two words. */
function typos(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/** The words that belong to each lift, when the note names every lift the model found. Works for "bench 130 for 10" and "130 for 10 on bench". */
function partsOf(items: ExtractedWorkout['exercises'], source: string): string[] | undefined {
  const text = source.toLowerCase()
  const spans = items.map(item => {
    const words = (ownWords(item.said) || item.name).toLowerCase()
    const start = words ? text.indexOf(words) : -1
    return { start, end: start + words.length }
  })
  if (spans.some(span => span.start < 0) || new Set(spans.map(span => span.start)).size !== spans.length)
    return undefined
  const first = Math.min(...spans.map(span => span.start))
  if (/\d+\s*(?:lbs?|pounds?|x|for)/i.test(source.slice(0, first)))
    return spans.map(({ start, end }) =>
      source.slice(Math.max(0, ...spans.filter(other => other.end <= start).map(other => other.end)), end),
    )
  return spans.map(({ start }) =>
    source.slice(start, Math.min(source.length, ...spans.filter(other => other.start > start).map(o => o.start))),
  )
}
const inPart = (part: string, set: ExtractedSet) =>
  numbersIn(part).includes(set.reps) && weightIsInNote(set.weight, part)

/** Takes a set off one lift when the note wrote it under another lift that also has it. */
function withoutBorrowedSets(items: ExtractedWorkout['exercises'], source: string) {
  const parts = partsOf(items, source)
  if (!parts) return items
  return items.map((item, index) => ({
    ...item,
    sets: item.sets.filter(
      set =>
        inPart(parts[index], set) ||
        !items.some(
          (other, at) =>
            at !== index &&
            inPart(parts[at], set) &&
            other.sets.some(same => same.weight === set.weight && same.reps === set.reps),
        ),
    ),
  }))
}

const near = (a: number, b: number) => (b % 0.5 ? Math.abs(a - b) <= 0.6 : Math.abs(a - b) < 0.06)
type Pair = { weight: number; reps: number; at: number; end: number }
const NOT_REPS = String.raw`(?![\d.])(?!\s*(?:sets?|rounds?|times|lbs?|pounds?|x|×|for|at|@|min|sec|s\b))`
const PAIR = new RegExp(
  String.raw`(?<![\d.])(\d+(?:\.\d+)?)\s*(?:lbs?|pounds?|s)?\s*(?:x|×|for)\s*(\d+)(?![\d.])(?!\s*(?:sets?|rounds?|lbs?|pounds?|@\s*\d|at\s+\d))((?:\s*(?:,|/|&|and)\s*(?:and\s+)?(?:x\s*)?\d+${NOT_REPS})*)`,
  'gi',
)
/** Sets written outright: "130 for 10" is one, and "130 for 10, 9 and 8" is three. */
const explicitPairs = (source: string): Pair[] =>
  [...source.matchAll(PAIR)].flatMap(match =>
    [match[2], ...(match[3].match(/\d+/g) ?? [])].map(reps => ({
      weight: Number(match[1]),
      reps: Number(reps),
      at: match.index,
      end: match.index + match[0].length,
    })),
  )

/** "70 and 80, got 8 and 6" pairs in order. Returns true when the answer crosses them over. */
function crossed(sets: ExtractedSet[], source: string) {
  const loose = source.replace(/\d+\s*(?:more\s+)?(?:sets?|rounds?)\b/gi, ' ')
  const spots = [...loose.matchAll(/\d+(?:\.\d+)?/g)].map(match => ({ value: Number(match[0]), at: match.index }))
  const spot = (value: number) => {
    const found = spots.filter(item => near(value, item.value))
    return found.length === 1 ? found[0].at : undefined
  }
  const stated = explicitPairs(source)
  const placed = sets
    .filter(set => !stated.some(pair => near(set.weight, pair.weight) && pair.reps === set.reps))
    .map(set => [spot(set.weight), spot(set.reps)])
    .filter((item): item is [number, number] => item[0] !== undefined && item[1] !== undefined)
  return placed.some(([weight, reps], i) =>
    placed.slice(i + 1).some(([otherWeight, otherReps]) => (weight - otherWeight) * (reps - otherReps) < 0),
  )
}

/** Whether the note can be read as this set. A number tied to another one, like the 130 in "130 for 10", isn't free to join a new pair. */
function pairedAsWritten(set: ExtractedSet, source: string) {
  const pairs = explicitPairs(source)
  if (pairs.some(pair => near(set.weight, pair.weight) && pair.reps === set.reps)) return true
  const loose = pairs.reduce((text, { at, end }) => text.slice(0, at) + ' '.repeat(end - at) + text.slice(end), source)
  const freeWeight = weightIsInNote(set.weight, loose)
  const spots = [...loose.matchAll(/\d+(?:\.\d+)?/g)].filter(match => Number(match[0]) === set.reps)
  if (freeWeight) return spots.length > 0 || /\bsame\b/i.test(source)
  // "125 for 13, then a set with 9": the 9 goes with the weight just before it, unless another weight follows.
  return spots.some(match => {
    const before = pairs.filter(pair => pair.end <= match.index).at(-1)
    const after = loose.slice(match.index + match[0].length)
    return Boolean(before) && near(set.weight, before!.weight) && !/^[^.;]*?\b(?:at|with)\s+\d/i.test(after)
  })
}

/** Words that point to only one lift in the workout, like "bayesian". */
const COMMON =
  /^(?:straight|seated|hanging|raise|press|chest|shoulder|cable|machine|weighted|dumbbell|barbell|overhead|extension|incline|lateral|calf)$/
const ownWord = (exercise: Exercise, exercises: Exercise[]) =>
  (exercise.name.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter(
    word =>
      !COMMON.test(word) && !exercises.some(other => other !== exercise && other.name.toLowerCase().includes(word)),
  )
const BODY_PART =
  /^(?:my\s+)?(?:shoulders?|elbows?|backs?|knees?|wrists?|chest|hips?|legs?|arms?|triceps?|biceps?|lats?|hamstrings?)$/i

/** Models sometimes copy the numbers along with the name. */
const ownWords = (said: unknown) =>
  typeof said === 'string'
    ? said
        .split(/\d/)[0]
        .replace(/\b(?:at|for|with|x)\s*$/i, '')
        .trim()
    : ''

const validSet = (set: ExtractedSet) =>
  Boolean(set) &&
  typeof set.weight === 'number' &&
  Number.isFinite(set.weight) &&
  set.weight >= 0 &&
  set.weight <= 2000 &&
  Number.isInteger(set.reps) &&
  set.reps >= 1 &&
  set.reps <= 100

/** Finds sets the model made up or left out, by comparing how often each number was written with how often it was used. */
function countProblems(sets: (ExtractedSet & { exercise: string })[], source: string, numbers: number[]) {
  const problems: string[] = [],
    stated = countsIn(source)
  if (/\b(?:forgot|don['’]?t remember|not sure|no idea|lost count)\b/i.test(source))
    problems.push('You weren’t sure about a set. Add it if you remember the weight and reps.')
  const groups = new Map<string, { exercise: string; weight: number; reps: number; count: number }>()
  for (const set of sets) {
    const id = `${set.exercise} ${set.weight}x${set.reps}`,
      group = groups.get(id)
    if (group) group.count++
    else groups.set(id, { ...set, count: 1 })
  }
  const list = [...groups.values()]
  for (const group of list) {
    if (group.weight === group.reps && numbers.filter(value => value === group.reps).length < 2)
      problems.push(`Is ${group.reps} the weight or the reps for ${group.exercise}? Write both.`)
    const total = sets.filter(set => set.exercise === group.exercise).length
    const written = numbers.filter(value => value === group.reps).length
    const used = list.filter(other => other.reps === group.reps).reduce((sum, other) => sum + other.count, 0)
    if (group.count > 1 && used > written && !stated.includes(group.count) && !stated.includes(total))
      problems.push(
        `Did you do ${group.count} sets of ${group.exercise} at ${group.weight} × ${group.reps}? Your note doesn’t say.`,
      )
  }
  // "Two sets each" and "did that 3 times" count for every lift.
  const lifts = [...new Set(sets.map(set => set.exercise))]
  const each = source.match(/(\d+)\s*(?:sets?|rounds?)\s+(?:of\s+|for\s+)?(?:each|both)\b(?!\s+(?:arm|side|leg|hand))/i)
  const again = /\bsuperset/i.test(source) ? source.match(/(\d+)\s*(?:times|rounds)\b/i) : null
  const perLift = Number((each ?? again)?.[1])
  if (lifts.length > 1 && perLift > 1)
    for (const lift of lifts)
      if (sets.filter(set => set.exercise === lift).length !== perLift)
        problems.push(`You wrote ${perLift} sets of each. Check ${lift}.`)
  // "185 8/8/7" is three sets.
  for (const list of source.match(/(?<![\d/])\d{1,2}(?:\/\d{1,2}){2,}(?![\d/])/g) ?? [])
    if (sets.length < list.split('/').length) problems.push(`You wrote ${list}. Check that every set is here.`)
  for (const pair of explicitPairs(source)) {
    const written = explicitPairs(source).filter(
      other => other.weight === pair.weight && other.reps === pair.reps,
    ).length
    const used = sets.filter(set => near(set.weight, pair.weight) && set.reps === pair.reps).length
    if (used && used < written)
      problems.push(`You wrote ${pair.weight} × ${pair.reps} more than once. Check that every set is here.`)
  }
  if (/\bfailed\b/i.test(source)) problems.push('You said a set failed. Check that only finished sets are here.')
  const corrected = /\b(?:no wait|wait|actually|scratch that|i meant|sorry)\b/i.test(source)
  if (corrected && sets.length > 1)
    problems.push('You corrected yourself in the note. Check that only the final numbers are here.')
  // "2 at 110 and 1 at 120" is three sets in all.
  const split = [
    ...withDigits(source)
      .replace(/\bone\b/gi, '1')
      .matchAll(/(?<!\bof\s+)(?<!\d)(\d+)\s+at\s+\d/g),
  ].map(match => Number(match[1]))
  const expected = split.reduce((sum, count) => sum + count, 0)
  if (split.length > 1 && sets.length < expected)
    problems.push(`You wrote ${expected} sets. Check that they’re all here.`)
  for (const count of stated)
    if (
      count > 1 &&
      !list.some(group => group.count === count) &&
      // "pec deck and shoulder press both 70 for 8" is two lifts, not two sets of one.
      !(/\bboth\b/i.test(source) && count === 2 && new Set(sets.map(set => set.exercise)).size === 2) &&
      !list.some(group => sets.filter(set => set.exercise === group.exercise).length === count)
    )
      problems.push(`You wrote ${count} sets. Check that they’re all here.`)
  const plain = source.replace(NOTE_NUMBERS, ' ')
  const unused = [...new Set(numbersIn(plain))].filter(
    value =>
      value > 1 &&
      !stated.includes(value) &&
      !sets.some(set => set.reps === value || weightIsInNote(set.weight, String(value))),
  )
  if (unused.length && sets.length) problems.push(`I didn’t use ${unused.join(' or ')}. Check that no set is missing.`)
  return problems
}

/**
 * Turns a model's answer into a note the local parser can read, keeping only what the person's own words support.
 * Anything doubtful becomes an issue to confirm; it is never saved silently, and it never throws away the good sets.
 */
export function validateExtractedWorkout(
  value: unknown,
  exercises: Exercise[],
  original: string,
  wholeNote = original,
): CheckedWorkout {
  const source = toPounds(original)
  const body = value as Partial<ExtractedWorkout> | null
  if (
    !body ||
    !Array.isArray(body.exercises) ||
    !Array.isArray(body.issues) ||
    body.exercises.length > 100 ||
    body.issues.some(issue => typeof issue !== 'string')
  )
    throw new Error('The extracted workout has an invalid format.')
  const issues = body.issues.map(issue => issue.trim()).filter(Boolean)
  const numbers = numbersIn(source)
  // A set count is not a number of reps: the 3 in "3 sets, 130 for 12".
  const repNumbers = [
    ...explicitPairs(source).map(pair => pair.reps),
    ...numbersIn(
      source
        .replace(/\d+\s*(?:more\s+)?(?:sets?|rounds?)\b|\b(?:rpe|rir)\s*\d+(?:\.\d+)?/gi, ' ')
        .replace(new RegExp(NOTE_NUMBERS), ' '),
    ),
  ]

  const unclear = unclearWording(source)
  if (unclear) return { note: '', issues: [unclear] }
  const kept = new Map<Exercise, ExtractedSet[]>()
  let total = 0
  const wellFormed = body.exercises.every(
    item => item && typeof item.name === 'string' && Array.isArray(item.sets) && item.sets.every(Boolean),
  )
  if (!wellFormed) throw new Error('An extracted exercise is incomplete.')
  // Words like these spread one set over several lifts, so a lift's numbers can be written beside another.
  const shared = /\b(?:both|each|same|superset(?:ted)?|respectively)\b/i.test(
    source.replace(/\beach\s+(?:arm|side|leg|hand)\b/gi, ' '),
  )
  const items = shared ? body.exercises : withoutBorrowedSets(body.exercises, source)
  const parts = items.length > 1 ? partsOf(items, source) : undefined
  const text = ` ${source.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  const named = exercises.filter(
    item =>
      !item.archived &&
      (text.includes(` ${item.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `) ||
        ownWord(item, exercises).some(word => text.includes(` ${word} `))),
  )
  const inNote = (exercise: Exercise) =>
    [exercise.name, ...exercise.aliases].some(name =>
      text.includes(
        ` ${name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim()} `,
      ),
    )
  for (const [index, item] of items.entries()) {
    const said = mentions(source, ownWords(item.said)) ? fullName(ownWords(item.said), source) : ''
    const exercise = matchExercise(item.name, exercises)
    if (!exercise) {
      issues.push(`“${said || item.name}” isn’t in this workout. Add it first, or fix the name.`)
      continue
    }
    if (said && conflictingWord(said, [exercise.name, ...exercise.aliases])) {
      issues.push(`You wrote “${said}”, which may not be ${exercise.name}. Fix the name or add the exercise.`)
      continue
    }
    // The note spells out another lift and never mentions this one, so these sets belong to that lift.
    const meant = said ? matchExercise(said, exercises) : undefined
    const missed = named.filter(other => !items.some(entry => matchExercise(entry.name, exercises) === other))
    if ((meant && meant !== exercise) || (missed.length && !inNote(exercise) && !said)) {
      issues.push(`You wrote ${(meant ?? missed[0]).name}, not ${exercise.name}. Try again or add the set yourself.`)
      continue
    }
    // "Last week leg press was 260x10. Today 270x10" names the lift only in the part that was left out.
    if (!relatedName(said || wholeNote, [exercise.name, ...exercise.aliases])) {
      issues.push(`Your note doesn’t mention ${exercise.name}. Fix the name or add the sets yourself.`)
      continue
    }
    if (said && !meant) {
      const options = exercises.filter(other => !other.archived && couldMean(said, other.name))
      if (options.length > 1)
        issues.push(`“${said}” could be ${options.map(other => other.name).join(' or ')}. Which one?`)
      if (BODY_PART.test(said)) issues.push(`Did you mean ${exercise.name}, or just your ${said.toLowerCase()}?`)
    }
    const variant = unnamedVariant(said || source, [exercise.name, ...exercise.aliases])
    if (variant && (said || !inNote(exercise)))
      issues.push(`Did you mean ${exercise.name}? You didn’t write “${variant}”.`)
    if (!item.sets.length) {
      issues.push(`Add the weight and reps for ${exercise.name}.`)
      continue
    }
    if ((total += item.sets.length) > 300) throw new Error('The extracted workout has too many sets.')
    const good: ExtractedSet[] = []
    for (const set of item.sets) {
      if (!validSet(set)) issues.push(`Check the weight and reps for ${exercise.name}.`)
      else if (
        !repNumbers.includes(set.reps) ||
        (!(exercise.bodyweight && set.weight === 0) && !weightIsInNote(set.weight, source, numbers))
      )
        issues.push(`${exercise.name} ${set.weight} × ${set.reps} doesn’t match what you wrote.`)
      else if (!(exercise.bodyweight && set.weight === 0) && !pairedAsWritten(set, source))
        issues.push(`${exercise.name} ${set.weight} × ${set.reps} doesn’t match what you wrote.`)
      else if (parts && !shared && set.weight > 0 && !inPart(parts[index], set))
        issues.push(`Was ${set.weight} × ${set.reps} for ${exercise.name}? Your note reads another way.`)
      else good.push(set)
    }
    if (crossed(good, parts && !shared ? parts[index] : source))
      issues.push(`Check which reps go with which weight for ${exercise.name}.`)
    if (
      exercise.bodyweight &&
      good.some(set => set.weight > 0) &&
      !/\+|\d\s*(?:lbs?|pounds?|x|for)|\b(?:with|weighted|belt|vest|added|plus|holding|at)\b/i.test(source)
    )
      issues.push(`Was there added weight on ${exercise.name}? Your note only shows reps.`)
    if (
      exercise.bodyweight &&
      /\b(?:no weight|without weight|unweighted|body\s*weight|bw)\b/i.test(source) &&
      good.length &&
      good.every(set => set.weight > 0)
    )
      issues.push(`Which ${exercise.name} sets had no added weight?`)
    // "10 reps with 25 on the belt, then 8": was the 8 weighted too?
    if (
      exercise.bodyweight &&
      good.length > 1 &&
      good.every(set => set.weight > 0 && set.weight === good[0].weight) &&
      /\bthen\s+\d+(?!\s*(?:x|for|lbs?|pounds?)|[\d.])/i.test(source)
    )
      issues.push(`Did every ${exercise.name} set have ${good[0].weight} lb added?`)
    if (good.length) kept.set(exercise, [...(kept.get(exercise) ?? []), ...good])
  }
  for (const exercise of named)
    if (
      !items.some(item => matchExercise(item.name, exercises) === exercise) &&
      !named.some(other => other !== exercise && other.name.toLowerCase().includes(exercise.name.toLowerCase()))
    )
      issues.push(`You mentioned ${exercise.name}. Check that its sets are here.`)
  // "2 sets of shoulder press at 105 for 10" names one set and says how many.
  const stated = countsIn(source)
  const only = kept.size === 1 ? [...kept.values()][0] : []
  if (only.length === 1 && stated.length === 1 && numbersIn(source).length <= 3)
    only.push(...Array.from({ length: stated[0] - 1 }, () => ({ ...only[0] })))
  issues.push(
    ...countProblems(
      [...kept].flatMap(([exercise, sets]) => sets.map(set => ({ ...set, exercise: exercise.name }))),
      source,
      numbers,
    ),
  )
  if (!kept.size && !issues.length) issues.push('No finished sets found. Write the exercise, weight and reps.')
  const note = [...kept]
    .map(([exercise, sets]) =>
      [exercise.name, ...sets.map(set => writeSet(set.weight, set.reps, exercise.bodyweight))].join('\n'),
    )
    .join('\n\n')
  return { note, issues: [...new Set(issues)] }
}
