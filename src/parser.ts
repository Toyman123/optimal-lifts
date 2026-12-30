import type { Exercise, ParsedExercise, ParseIssue, ParseResult, Session, SetEntry } from './types'

const uid = () => Math.random().toString(36).slice(2, 10)
const normal = (value: string) => value.toLowerCase().replace(/[^a-z0-9+]/g, '')

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Length of `line` taken up by an exercise name (ignoring case, spacing, punctuation, and a plural s), or 0. */
function nameLength(line: string, name: string) {
  const plain = name.trim().toLowerCase()
  const letters = normal(plain)
  const exact = plain && line.toLowerCase().startsWith(plain) ? plain.length : 0
  if (!letters) return exact
  // Whole names only: "Pushdown" is not "pu", and "Press 2" must not swallow the 2 of "225".
  const end = /\d$/.test(letters) ? '(?![a-z0-9.])' : '(?:e?s)?(?![a-wyz]|x(?!\\s*\\d))'
  const match = line.match(new RegExp(`^[^a-z0-9+]*${[...letters].map(escape).join('[^a-z0-9+]*')}${end}`, 'i'))
  return match ? Math.max(match[0].length, exact) : 0
}

/** The longest name at the start of `line`. On a tie, exercises in use come first, then the exact name. */
function findExercise(line: string, exercises: Exercise[]) {
  let best: { exercise: Exercise; length: number; rank: number[] } | undefined
  for (const exercise of exercises)
    for (const name of [exercise.name, ...exercise.aliases]) {
      const length = nameLength(line, name)
      if (!length) continue
      const exact = normal(line.slice(0, length)) === normal(name)
      const rank = [
        length,
        exercise.archived ? 0 : 1,
        exact ? (name === exercise.name ? 2 : 1) : 0,
        exercise.name.length,
      ]
      const difference = rank.map((value, i) => value - (best?.rank[i] ?? 0)).find(Boolean) ?? 0
      if (!best || difference > 0) best = { exercise, length, rank }
    }
  return best
}

// "1. Squat", "A) Squat", "superset: Squat"
const NUMBERING = /^\s*(?:(?:\d{1,2}|[a-z]\d?)[.):]\s+|(?:superset|ss)\b\s*:?\s*)/i
const BETWEEN = /\s*(?:[/+;,|&]|\b(?:superset(?:ted)?|ss|then|and|with)\b)\s*/giy

/** Splits "squat 225x5 / bench 135x8" so each lift keeps its own sets. */
function splitLine(line: string, exercises: Exercise[]): string[] {
  const numbered = line.replace(NUMBERING, '')
  if (numbered !== line && findExercise(numbered, exercises)) return splitLine(numbered, exercises)
  for (let index = 1; index < line.length; index++) {
    if (!/[^a-z0-9]/i.test(line[index - 1]) || !/\d/.test(line.slice(0, index))) continue
    BETWEEN.lastIndex = index
    const separator = BETWEEN.exec(line)
    const start = index + (separator?.[0].length ?? 0)
    const rest = line.slice(start)
    if (!/^[a-z]/i.test(rest)) continue
    const found = findExercise(rest, exercises)
    const separated = Boolean(separator?.[0].trim()) || /[/+;,|&]\s*$/.test(line.slice(0, start))
    if (
      found &&
      (separated ? /\d/ : /^\s*[:\-–—]?\s*(?:bw|body\s*weight|\+?\s*\d|x\s*\d)/i).test(rest.slice(found.length))
    )
      return [line.slice(0, index), ...splitLine(rest, exercises)]
  }
  return [line]
}

// A whole number this small reads equally well as a set count ("5x5"), so it needs a unit to be a weight.
const SMALL_LOAD = 10
const needsUnit = (weight: number) => Number.isInteger(weight) && weight <= SMALL_LOAD

/** Writes a set so that parseWorkoutNote reads back exactly the same weight and reps. */
export const writeSet = (weight: number | string, reps: number | string, bodyweight: boolean) =>
  bodyweight
    ? `bw+${weight || 0}x${reps}`
    : `${weight}${String(weight).trim() && needsUnit(Number(weight)) ? ' lb ' : ''}x${reps}`

const UNIT = String.raw`(?:\s*(?:kgs?|kilos?|kilograms?|lbs?|pounds?|#)(?![a-wyz])\.?)`
const LOAD = String.raw`(?<![a-z\d.])(\d+(?:\.\d+)?)(${UNIT}?)`
const BODY = String.raw`(?<![a-z])(?:bw|body\s*weight)(?:\s*\+\s*(\d+(?:\.\d+)?)(${UNIT}?))?`
const STOP = String.raw`(?![\d%]|\.\d|${UNIT}|\s*sets?\b)`
const REPS = String.raw`\d+${STOP}(?:\s*reps?\b)?`
const TIMES = String.raw`(?:\s*x\s*|\s*sets?\s*(?:of|x)?\s*)`
const GAP = String.raw`(?:\s*:\s*|\s+-\s+|\s+(?:for\s+)?)`
// "135x8, 225 5,5,5": the 225 opens a new group, it is not a rep count.
const NOT_LOAD = String.raw`(?!\s*x|\s+\d+\s*,\s*\d|\s+(?:[1-9]|10)\s*x)`
const NEXT = String.raw`(?:,(?:[12]?\d|30)${STOP}(?!\s*x)|\s*,\s+(?:[12]?\d|30)${STOP}${NOT_LOAD})`
const CROSS = String.raw`(?:\s*x\s*|\s+for\s+)(${REPS}(?:(?:(?:x\s*|\s+x\s+)${REPS})+|${NEXT}+)?)`
const LIST = String.raw`(\d+(?:,\d+${STOP}(?!\s*x)|\s*,\s+\d+${STOP}${NOT_LOAD})+)`
const at = (pattern: string) => new RegExp(pattern, 'iy')

const FORMS = [
  ['body-sets', at(`${BODY}${GAP}(\\d+)${TIMES}(${REPS})(?!\\s*x)`)],
  ['body-cross', at(`${BODY}${CROSS}`)],
  ['body-list', at(`${BODY}${GAP}${LIST}`)],
  [
    'sets-at-load',
    at(`(?<![a-z\\d.])(1?\\d|20)${TIMES}(${REPS})\\s*(?:@|at\\s)\\s*(\\d+(?:\\.\\d+)?)(?![\\d.%])(${UNIT}?)`),
  ],
  ['load-sets', at(`${LOAD}${GAP}([1-9]|10)${TIMES}(${REPS})(?!\\s*x)`)],
  ['load-list', at(`${LOAD}${GAP}${LIST}`)],
  [
    'sets-reps-load',
    at(`(?<![a-z\\d.])([1-9]|10)\\s*x\\s*(\\d+)\\s*x\\s*(\\d+(?:\\.\\d+)?)(?![\\d.]\\d|\\d)(${UNIT}?)(?!\\s*x)`),
  ],
  ['load-cross', at(`${LOAD}${CROSS}`)],
  ['carry', at(`(?<![a-z0-9(])x\\s*(${REPS}(?:(?:(?:x\\s*|\\s+x\\s+)${REPS})+|${NEXT}+)?)`)],
  ['reps-list', at(`(?<![a-z\\d.])((?:[12]?\\d|30)${NEXT}+)`)],
  ['reps-only', at(`((?:[12]?\\d|30))(?:\\s*reps?)?\\s*$`)],
] as const

type LineIssue = Pick<ParseIssue, 'kind' | 'message'>
const ambiguous = (message: string): LineIssue => ({ kind: 'ambiguous', message })
const UNREAD = ambiguous(
  'Some of these numbers could not be read as sets. Write each set as weight x reps, like 135x8.',
)

// Numbers that are clearly notes: effort, rest, ordinals, dates, scores.
export const NOTE_NUMBERS =
  /\b(?:seat|pin|notch|hole|level|setting|incline|bench)\s*(?:at|on|to|is|was|#|:)?\s*\d{1,2}\b(?!\s*(?:x|×|for|lb|kg|\.))|\b(?:rpe|rir)\s*:?\s*\d+(?:\.\d+)?(?:\s*[-–/]\s*\d+(?:\.\d+)?)?|\b\d+(?:\.\d+)?(?:\s*[-–]\s*\d+)?\s*(?:rir|rpe|%|(?:s|secs?|seconds?|m|mins?|minutes?|hrs?|hours?|st|nd|rd|th|rm)\b|(?:reps?\s+)?(?:(?:more\s+)?(?:left\s+)?in\s+(?:the\s+)?(?:tank|reserve)|left|short|more(?!\s+sets?))\b)|\b\d+:\d\d\b|\b\d{1,2}\/(?:10|\d{1,2}\/\d{2,4})\b|@\s*(?:\d|10)(?:\.\d+)?(?![\d.])(?!\s*(?:lb|kg|pound|kilo))/gi
const NUMBERED_SET = /^\s*(?:sets?\s*)?\d{1,2}\s*[.):]/i
const PLAN =
  /\b(?:goal|target|aim(?:ing)?|next|planned|last\s+(?:time|week|month|session|workout)|previous(?:ly)?|prev)\b/i

/** Whether a line without readable sets has numbers that might be one. */
const hasUnreadNumbers = (text: string) => /\d/.test(text.replace(NOTE_NUMBERS, ' ')) && !PLAN.test(text)

/** Numbers left beside the sets. A note such as "RPE 8" is fine; a possible missed set is not. */
const looksLikeMissedSet = (text: string) => {
  const rest = text.replace(NOTE_NUMBERS, ' ').replace(/^[\s,;:/|&+\-–—.]+/, '')
  return (
    /^(?:(?:for|then|and|plus|times|x|@|at)\s*)*\d/i.test(rest) ||
    /\(\s*(?:x\s*\d+|\d+\s*(?:x|sets?)?)\s*\)/i.test(rest) ||
    /\b\d+\s*(?:more\s+)?sets?\b/i.test(rest)
  )
}

// Words that belong beside a set. Anything else before a set may be another exercise.
const SET_WORDS = new Set(
  'warm warmup warmups warming up work working top back off backoff down set sets drop dropset dropsets superset then last first second third left right l r both each side arm leg one two three amrap pause paused tempo final next finish finisher finished rest rested slow heavy light easy felt feel feeling good great ok okay fine bad hard tough strong weak tired failed fail failure again also plus and did only same max pr new day week round weight added with to at for of the a an was were is it on in no so but my got hit went now bit too very really pretty tried try myo cluster opener single double triple reps rep x lb lbs pounds bw bodyweight form better worse assisted assist rir rpe'.split(
    ' ',
  ),
)
const namesSomethingElse = (text: string) =>
  (text.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? []).some(word => word.length > 1 && !SET_WORDS.has(word))

function parseSets(value: string, bodyweight: boolean, carried: number | undefined) {
  const sets: SetEntry[] = []
  const issues: LineIssue[] = []
  const gaps: string[] = []
  let index = 0
  let gapStart = 0
  let afterSingle = false
  const add = (form: string, weight: number, reps: number[], unit = '', explicit = false) => {
    carried = undefined
    if (/k/i.test(unit)) {
      issues.push(
        ambiguous(
          `Weights are saved in pounds. ${weight} kg is about ${Math.round(weight * 2.20462 * 10) / 10} lb, so enter the pounds instead.`,
        ),
      )
      return
    }
    if (weight > 2000 || !reps.length || reps.some(rep => rep < 1 || rep > 100)) {
      issues.push(ambiguous('Check these numbers: weight goes up to 2,000 lb and reps from 1 to 100.'))
      return
    }
    const chosen = explicit || Boolean(unit) || !needsUnit(weight) || (bodyweight && !weight)
    if (!chosen && !bodyweight && !weight) {
      issues.push({ kind: 'incomplete', message: `Add the weight, or write bw x ${reps[0]} if there was none.` })
      return
    }
    if (!chosen && bodyweight) {
      issues.push(
        ambiguous(
          `For added loads of 10 lb or less, write bw+ before the weight. For ${weight} sets, write bw ${weight}x${reps[0]}.`,
        ),
      )
      return
    }
    // "10 12,12,10" at the start of a line is a load and its reps; "3x10" and "3x12 @ 8" could each mean two things.
    if (!chosen && (form === 'load-cross' || form === 'sets-at-load' || value.slice(0, index).trim())) {
      issues.push(
        ambiguous(
          form === 'load-cross'
            ? `Is ${weight} the weight or the number of sets? Write ${weight} lb x ${reps[0]} for the weight, or put the weight first, like 135 ${weight}x${reps[0]}.`
            : `Add lb if ${weight} is the weight, like ${weight} lb x ${reps[0]}.`,
        ),
      )
      return
    }
    carried = weight
    const marksEffort = form.endsWith('cross') || form === 'carry'
    reps.forEach(rep =>
      sets.push({
        id: uid(),
        weight,
        reps: rep,
        bodyweight,
        ...(marksEffort
          ? { effort: sets.length === 0 ? ('1 RIR' as const) : sets.length === 1 ? ('Failure' as const) : undefined }
          : {}),
      }),
    )
  }
  const repeat = (count: string, reps: string) =>
    Number(count) >= 1 && Number(count) <= 20 ? Array<number>(Number(count)).fill(parseInt(reps, 10)) : []
  while (index < value.length) {
    let found: { form: (typeof FORMS)[number][0]; match: RegExpExecArray } | undefined
    for (const [form, pattern] of FORMS) {
      if (form.startsWith('reps-') && (!bodyweight || carried || value.slice(0, index).trim())) continue
      pattern.lastIndex = index
      const match = pattern.exec(value)
      // 3 x 8 x 40 could still be a load of 3; past 30 the last number is not reps.
      if (match && form === 'sets-reps-load' && !match[4] && Number(match[3]) <= 30) continue
      if (match) {
        found = { form, match }
        break
      }
    }
    if (!found) {
      index++
      continue
    }
    const { form, match } = found
    gaps.push(value.slice(gapStart, index))
    const [, a, b, c, d] = match
    const single = afterSingle && !value.slice(gapStart, index).trim()
    afterSingle = false
    if (form === 'body-sets') add(form, Number(a ?? 0), repeat(c, d), b, true)
    else if (form === 'sets-at-load') add(form, Number(c), repeat(a, b), d)
    else if (form === 'sets-reps-load') add(form, Number(c), repeat(a, b), d, true)
    else if (form === 'load-sets') add(form, Number(a), repeat(c, d), b)
    else {
      const text = form === 'carry' || form.startsWith('reps-') ? a : c
      const reps = text.match(/\d+/g)!.map(Number)
      if (/x/i.test(text) && reps.length === 2 && form === 'load-cross' && Number(a) <= SMALL_LOAD) {
        carried = undefined
        issues.push(
          ambiguous(`Write the weight first, then sets x reps, like 135 ${reps[0] > 30 ? '3x8' : `${a}x${reps[0]}`}.`),
        )
      } else if (
        bodyweight &&
        form === 'load-cross' &&
        !b &&
        Number.isInteger(Number(a)) &&
        Number(a) >= 1 &&
        Number(a) <= 4 &&
        reps.length === 1
      ) {
        add(form, 0, repeat(a, String(reps[0])), '', true)
      } else if (
        form === 'carry' &&
        single &&
        reps.length === 1 &&
        reps[0] <= 5 &&
        !/^\s*,?\s*x\s*\d/i.test(value.slice(index + match[0].length))
      ) {
        issues.push(
          ambiguous(
            `Is x${reps[0]} another set of ${reps[0]}, or ${reps[0]} sets? Write the weight again for another set, or sets x reps after the weight, like 135 3x8.`,
          ),
        )
        carried = undefined
      } else if (/x/i.test(text) && reps.length === 2) {
        carried = undefined
        const load = !a || form === 'carry' ? (bodyweight ? 'bw ' : '') : `${form === 'body-cross' ? 'bw+' : ''}${a} `
        issues.push(
          ambiguous(
            `Is that ${reps[1]} sets of ${reps[0]}, or sets of ${reps[0]} and ${reps[1]}? Write ${load}${reps[1]}x${reps[0]} or ${load}${reps[0]},${reps[1]}.`,
          ),
        )
      } else if (form === 'carry') {
        const weight = carried ?? (bodyweight ? 0 : undefined)
        // "45s x 10": the number in front is probably the load.
        if (/\d/.test(value.slice(gapStart, index).replace(NUMBERED_SET, ''))) issues.push(UNREAD)
        else if (weight === undefined)
          issues.push({ kind: 'incomplete', message: 'A completed set needs both weight and reps.' })
        else add(form, weight, reps, '', true)
      } else {
        const repsOnly = form.startsWith('reps-')
        add(form, repsOnly ? 0 : Number(a ?? 0), reps, repsOnly ? '' : b, repsOnly || form.startsWith('body'))
        afterSingle = form === 'load-cross' && reps.length === 1
      }
    }
    index = gapStart = match.index + match[0].length
  }
  const matched = gapStart > 0
  gaps.push(value.slice(gapStart))
  // List numbering ("1. 135x8") is neither a set nor a comment.
  if (matched) gaps[0] = gaps[0].replace(/^\s*\d{1,2}[.):]\s*$/, '')
  if (matched && gaps.some(gap => looksLikeMissedSet(gap) || /^\W*(?:kgs?|kilos?)\b/i.test(gap))) issues.push(UNREAD)
  const before = gaps.slice(0, -1)
  if (
    bodyweight &&
    before.some(gap => /assist|\b(?:bw|body\s*weight)\s*[-–]\s*$/i.test(gap) || /(?:^|\s)[-–]$/.test(gap))
  )
    issues.push(
      ambiguous('Only added weight can be saved. For assisted sets, write bw x reps and put the assistance after it.'),
    )
  if (before.some(gap => PLAN.test(gap)) || (/^\W*(?:goal|target)\W*$/i.test(gaps[gaps.length - 1]) && matched))
    issues.push(
      ambiguous(
        'This looks like a plan or an earlier workout, not a set you did today. Write it without x, like goal 225.',
      ),
    )
  else if (
    before.some((gap, i) => i > 0 && namesSomethingElse(gap)) ||
    (/(?:[/+&]|\b(?:ss|superset(?:ted)?)\b)\s*[a-z]/i.test(gaps[0]) && namesSomethingElse(gaps[0]) && matched)
  )
    issues.push({
      kind: 'unrecognized',
      message:
        'These sets may belong to another exercise. Put each exercise on its own line, or move the comment after the sets.',
    })
  return {
    sets,
    issues,
    matched,
    lead: matched ? gaps[0] : '',
    comment: gaps.map(gap => (/[^\s,;:/|&+\-–—.]/.test(gap) ? gap : ' ')).join(' '),
    carried,
  }
}

/** Puts each exercise on its own line: "Pec Deck 130x10 / Shoulder Press 70x8" becomes two. */
const oneExerciseEach = (note: string, exercises: Exercise[]) =>
  note.split(/\r?\n/).flatMap(line => {
    const parts = splitLine(line.trim(), exercises)
    return parts.length > 1 ? parts.map(part => part.trim().replace(/[\s/|,;+&]+$/, '')).filter(Boolean) : [line]
  })

/** Groups the lines of a note under the exercise they belong to. Lines before the first exercise are under ''. */
export function splitByExercise(note: string, exercises: Exercise[]): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  let id = ''
  for (const line of oneExerciseEach(note, exercises)) {
    id = findExercise(line.trim(), exercises)?.exercise.id ?? id
    groups.set(id, [...(groups.get(id) ?? []), line])
  }
  return groups
}

/** Adds sets under the exercises they belong to, leaving everything already in the note as it is. */
export function addToNote(note: string, addition: string, exercises: Exercise[]): string {
  const start = note.trim()
  let lines = oneExerciseEach(note, exercises)
  for (const [id, added] of splitByExercise(addition, exercises)) {
    const [name, ...sets] = added.filter(line => line.trim())
    if (!id || !name) continue
    let current = ''
    let end = -1
    lines.forEach((line, index) => {
      current = findExercise(line.trim(), exercises)?.exercise.id ?? current
      if (current === id && line.trim()) end = index
    })
    lines = end < 0 ? [...lines, name, ...sets] : [...lines.slice(0, end + 1), ...sets, ...lines.slice(end + 1)]
  }
  const result = lines.join('\n').trim()
  // If the note is written in a way that would put a set under another lift, add the new sets at the end instead.
  const totals = (text: string) =>
    parseWorkoutNote(text, exercises)
      .exercises.flatMap(item => item.sets.map(set => `${item.exercise.id} ${set.weight}x${set.reps}`))
      .sort()
      .join()
  const expected = [totals(start), totals(addition)].join().split(',').filter(Boolean).sort().join()
  return totals(result) === expected ? result : `${start}\n${addition}`.trim()
}

export function parseWorkoutNote(note: string, exercises: Exercise[]): ParseResult {
  // Accept the multiplication character shown by previous-set hints and iOS keyboards.
  note = note.replace(/[×✕]/g, 'x').replace(/(\d\s*)\*(?=\s*\d)/g, '$1x')
  const parsed = new Map<string, ParsedExercise>()
  const issues: ParseIssue[] = []
  const sessionComments: string[] = []
  let current: Exercise | undefined
  let carried: number | undefined
  // A line of words under a lift is a comment, unless sets follow it: then it may be an exercise we do not know.
  let possibleName: string | undefined
  note
    .split(/\r?\n/)
    .flatMap((raw, index) => splitLine(raw.trim(), exercises).map(text => ({ line: text.trim(), index })))
    .forEach(({ line, index }) => {
      if (!line) return
      const recognized = findExercise(line, exercises)
      if (recognized) {
        current = recognized.exercise
        carried = undefined
        possibleName = undefined
      }
      if (!current) {
        if (/\d/.test(line))
          issues.push({
            line: index + 1,
            text: line,
            kind: 'unrecognized',
            message: 'Name the exercise for these numbers.',
          })
        else sessionComments.push(line)
        return
      }
      if (
        /\d/.test(line) &&
        /\b(?:didn['’]?t|did not|skipped|\d+\s*x\s*\d+\s*(?:s|secs?|seconds?)\b|\d+\s+more\s+at)\b/i.test(line)
      ) {
        issues.push({
          line: index + 1,
          text: line,
          kind: 'ambiguous',
          message: 'Write only the sets you finished, like 130x10. Put anything else on its own line without numbers.',
        })
        return
      }
      const values = recognized ? line.slice(recognized.length).replace(/^\s*:\s*/, '') : line
      const result = parseSets(values, current.bodyweight, carried)
      carried = result.carried
      const lineIssues = result.issues
      if (!recognized && result.matched && (possibleName || namesSomethingElse(result.lead))) {
        // "Deadlift 315x5" under another lift must not be saved as that lift.
        result.sets = []
        lineIssues.unshift({
          kind: 'unrecognized',
          message: possibleName
            ? `If "${possibleName}" is an exercise, add it to the workout first. If it is a comment, move it below the sets.`
            : 'This exercise is not in the workout. Add it first, or move the comment after the sets.',
        })
      }
      if (!recognized && !result.matched && !/\d/.test(line) && namesSomethingElse(line)) possibleName = line
      const incompleteSet = new RegExp(`\\b\\d+(?:\\.\\d+)?${UNIT}?\\s*x\\s*(?:$|[^\\d\\s])`, 'i').test(values)
      if (incompleteSet) lineIssues.unshift({ kind: 'incomplete', message: 'Finish the set by adding reps after ×.' })
      if (lineIssues.length) issues.push({ line: index + 1, text: line, ...lineIssues[0] })
      const comment = result.comment
        .replace(/^\s*[-–—,:]\s*/, '')
        .replace(/\s{2,}/g, ' ')
        .trim()
      if (result.sets.length) {
        const existing = parsed.get(current.id)
        if (existing) {
          existing.sets.push(...result.sets)
          existing.sourceLines.push(index + 1)
          if (comment) existing.comment = [existing.comment, comment].filter(Boolean).join(' · ')
        } else
          parsed.set(current.id, {
            exercise: current,
            sets: result.sets,
            comment: comment || undefined,
            sourceLines: [index + 1],
          })
      } else if (recognized && values) {
        if (lineIssues.length) return
        if (hasUnreadNumbers(values))
          issues.push({
            line: index + 1,
            text: line,
            kind: 'incomplete',
            message: 'A completed set needs both weight and reps.',
          })
        else {
          const existing = parsed.get(current.id)
          if (existing) existing.comment = [existing.comment, values].filter(Boolean).join(' · ')
          else
            parsed.set(current.id, {
              exercise: current,
              sets: [],
              comment: values || undefined,
              sourceLines: [index + 1],
            })
        }
      } else if (!recognized && hasUnreadNumbers(line)) {
        if (!lineIssues.length)
          issues.push({
            line: index + 1,
            text: line,
            kind: 'ambiguous',
            message: 'Could not confidently read these sets.',
          })
      } else if (!recognized) {
        const existing = parsed.get(current.id)
        if (existing) existing.comment = [existing.comment, line].filter(Boolean).join(' · ')
      }
    })
  return {
    exercises: [...parsed.values()].filter(item => item.sets.length > 0),
    issues,
    sessionComment: sessionComments.join(' · ') || undefined,
  }
}

/**
 * The exercises a note may name. A saved session keeps its own exercises, under the names it was saved with,
 * even if they have since been renamed, archived, or removed from the routine.
 */
export function matchableExercises(exercises: Exercise[], stored?: Session): Exercise[] {
  const saved = (stored?.exercises ?? []).map((entry): Exercise => {
    const current = exercises.find(exercise => exercise.id === entry.exerciseId)
    return {
      id: entry.exerciseId,
      name: entry.exerciseName,
      aliases: current ? [current.name, ...current.aliases] : [],
      bodyweight: entry.sets[0]?.bodyweight ?? current?.bodyweight ?? false,
    }
  })
  return [...saved, ...exercises.filter(exercise => !saved.some(item => item.id === exercise.id))]
}

/** Reads a note, or, when it is exactly the note of a saved session, returns the sets that session already has. */
export function readNote(note: string, exercises: Exercise[], stored?: Session): ParseResult {
  if (!stored || stored.rawNote !== note) return parseWorkoutNote(note, exercises)
  return {
    exercises: stored.exercises.map(entry => ({
      exercise: exercises.find(exercise => exercise.id === entry.exerciseId) ?? {
        id: entry.exerciseId,
        name: entry.exerciseName,
        aliases: [],
        bodyweight: entry.sets[0]?.bodyweight ?? false,
      },
      sets: entry.sets,
      comment: entry.comment,
      sourceLines: [],
    })),
    issues: [],
    sessionComment: stored.comment,
  }
}

export const estimatedOneRepMax = (weight: number, reps: number) => Math.round(weight * (1 + reps / 30) * 10) / 10
