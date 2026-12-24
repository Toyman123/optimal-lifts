import type { Exercise, ParsedExercise, ParseIssue, ParseResult, SetEntry } from './types'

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

function findExercise(line: string, exercises: Exercise[]) {
  let best: { exercise: Exercise; length: number } | undefined
  for (const exercise of exercises) for (const name of [exercise.name, ...exercise.aliases]) {
    const length = nameLength(line, name)
    if (length > (best?.length ?? 0)) best = { exercise, length }
  }
  return best
}

// A whole number this small reads equally well as a set count ("5x5"), so it needs a unit to be a weight.
const SMALL_LOAD = 10
const needsUnit = (weight: number) => Number.isInteger(weight) && weight <= SMALL_LOAD

/** Writes a set so that parseWorkoutNote reads back exactly the same weight and reps. */
export const writeSet = (weight: number | string, reps: number | string, bodyweight: boolean) => bodyweight
  ? `bw+${weight || 0}x${reps}`
  : `${weight}${String(weight).trim() && needsUnit(Number(weight)) ? ' lb ' : ''}x${reps}`

const UNIT = String.raw`(?:\s*(?:kgs?|kilos?|kilograms?|lbs?|pounds?|#)(?![a-wyz])\.?)`
const LOAD = String.raw`(?<![a-z\d.])(\d+(?:\.\d+)?)(${UNIT}?)`
const BODY = String.raw`(?<![a-z])(?:bw|body\s*weight)(?:\s*\+\s*(\d+(?:\.\d+)?)(${UNIT}?))?`
const STOP = String.raw`(?![\d%]|\.\d|${UNIT}|\s*sets?\b)`
const REPS = String.raw`\d+${STOP}(?:\s*reps?\b)?`
const TIMES = String.raw`(?:\s*x\s*|\s*sets?\s*(?:of|x)?\s*)`
const GAP = String.raw`(?:\s*:\s*|\s+-\s+|\s+)`
// "135x8, 225 5,5,5": the 225 opens a new group, it is not a rep count.
const NOT_LOAD = String.raw`(?!\s*x|\s+\d+\s*,\s*\d|\s+(?:[1-9]|10)\s*x)`
const NEXT = String.raw`(?:,(?:[12]?\d|30)${STOP}(?!\s*x)|\s*,\s+(?:[12]?\d|30)${STOP}${NOT_LOAD})`
const CROSS = String.raw`\s*x\s*(${REPS}(?:(?:(?:x\s*|\s+x\s+)${REPS})+|${NEXT}+)?)`
const LIST = String.raw`(\d+(?:,\d+${STOP}(?!\s*x)|\s*,\s+\d+${STOP}${NOT_LOAD})+)`
const at = (pattern: string) => new RegExp(pattern, 'iy')

const FORMS = [
  ['body-sets', at(`${BODY}${GAP}(\\d+)${TIMES}(${REPS})(?!\\s*x)`)],
  ['body-cross', at(`${BODY}${CROSS}`)],
  ['body-list', at(`${BODY}${GAP}${LIST}`)],
  ['sets-at-load', at(`(?<![a-z\\d.])(1?\\d|20)${TIMES}(${REPS})\\s*@\\s*(\\d+(?:\\.\\d+)?)(?![\\d.%])(${UNIT}?)`)],
  ['load-sets', at(`${LOAD}${GAP}([1-9]|10)${TIMES}(${REPS})(?!\\s*x)`)],
  ['load-list', at(`${LOAD}${GAP}${LIST}`)],
  ['load-cross', at(`${LOAD}${CROSS}`)],
  ['carry', at(`(?<![a-z0-9])${CROSS.slice(3)}`)],
  ['reps-list', at(`(?<![a-z\\d.])((?:[12]?\\d|30)${NEXT}+)`)],
] as const

type LineIssue = Pick<ParseIssue, 'kind' | 'message'>
const ambiguous = (message: string): LineIssue => ({ kind: 'ambiguous', message })
const UNREAD = ambiguous('Some of these numbers could not be read as sets. Write each set as weight x reps, like 135x8.')

/** Numbers left beside the sets. A note such as "RPE 8" or "2 RIR" is fine; a possible missed set is not. */
const looksLikeMissedSet = (text: string) => {
  const rest = text.replace(/^[\s,;:/|&+\-–—.]+/, '')
  const target = rest.match(/^@\s*(\d+(?:\.\d+)?)(\s*%)?/)
  if (target) return !target[2] && (Number(target[1]) > SMALL_LOAD || new RegExp(`^@\\s*[\\d.]+${UNIT}`, 'i').test(rest))
  return /^(?:(?:for|then|and|plus|times|x)\s*)*\d+(?:\.\d+)?(?![\d%]|\.\d|\s*(?:rir|rpe|min|sec|(?:s|st|nd|rd|th)\b))/i.test(rest)
}

function parseSets(value: string, bodyweight: boolean, carried: number | undefined) {
  const sets: SetEntry[] = []
  const issues: LineIssue[] = []
  const gaps: string[] = []
  let index = 0; let gapStart = 0
  const add = (form: string, weight: number, reps: number[], unit = '', explicit = false) => {
    carried = undefined
    if (/k/i.test(unit)) { issues.push(ambiguous(`Weights are saved in pounds. ${weight} kg is about ${Math.round(weight * 2.20462 * 10) / 10} lb, so enter the pounds instead.`)); return }
    if (weight > 2000 || !reps.length || reps.some(rep => rep < 1 || rep > 100)) { issues.push(ambiguous('Check these numbers: weight goes up to 2,000 lb and reps from 1 to 100.')); return }
    const chosen = explicit || Boolean(unit) || !needsUnit(weight) || (bodyweight && !weight)
    if (!chosen && !bodyweight && !weight) { issues.push({ kind: 'incomplete', message: `Add the weight, or write bw x ${reps[0]} if there was none.` }); return }
    if (!chosen && bodyweight) { issues.push(ambiguous(`For added loads of 10 lb or less, write bw+ before the weight. For ${weight} sets, write bw ${weight}x${reps[0]}.`)); return }
    // "10 12,12,10" at the start of a line is a load and its reps; "3x10" and "3x12 @ 8" could each mean two things.
    if (!chosen && (form === 'load-cross' || form === 'sets-at-load' || value.slice(0, index).trim())) {
      issues.push(ambiguous(form === 'load-cross' ? `Is ${weight} the weight or the number of sets? Write ${weight} lb x ${reps[0]} for the weight, or put the weight first, like 135 ${weight}x${reps[0]}.` : `Add lb if ${weight} is the weight, like ${weight} lb x ${reps[0]}.`)); return
    }
    carried = weight
    const marksEffort = form.endsWith('cross') || form === 'carry'
    reps.forEach(rep => sets.push({ id: uid(), weight, reps: rep, bodyweight, ...(marksEffort ? { effort: sets.length === 0 ? '1 RIR' as const : sets.length === 1 ? 'Failure' as const : undefined } : {}) }))
  }
  const repeat = (count: string, reps: string) => Number(count) >= 1 && Number(count) <= 20 ? Array<number>(Number(count)).fill(parseInt(reps, 10)) : []
  while (index < value.length) {
    let found: { form: (typeof FORMS)[number][0]; match: RegExpExecArray } | undefined
    for (const [form, pattern] of FORMS) {
      if (form === 'reps-list' && (!bodyweight || carried || value.slice(0, index).trim())) continue
      pattern.lastIndex = index
      const match = pattern.exec(value)
      if (match) { found = { form, match }; break }
    }
    if (!found) { index++; continue }
    const { form, match } = found
    gaps.push(value.slice(gapStart, index))
    const [, a, b, c, d] = match
    if (form === 'body-sets') add(form, Number(a ?? 0), repeat(c, d), b, true)
    else if (form === 'sets-at-load') add(form, Number(c), repeat(a, b), d)
    else if (form === 'load-sets') add(form, Number(a), repeat(c, d), b)
    else {
      const text = form === 'carry' || form === 'reps-list' ? a : c
      const reps = text.match(/\d+/g)!.map(Number)
      if (/x/i.test(text) && reps.length === 2) {
        carried = undefined
        const load = !a || form === 'carry' ? (bodyweight ? 'bw ' : '') : `${form === 'body-cross' ? 'bw+' : ''}${a} `
        issues.push(ambiguous(`Is that ${reps[1]} sets of ${reps[0]}, or sets of ${reps[0]} and ${reps[1]}? Write ${load}${reps[1]}x${reps[0]} or ${load}${reps[0]},${reps[1]}.`))
      } else if (form === 'carry') {
        const weight = carried ?? (bodyweight ? 0 : undefined)
        if (weight === undefined) issues.push({ kind: 'incomplete', message: 'A completed set needs both weight and reps.' })
        else add(form, weight, reps, '', true)
      } else add(form, form === 'reps-list' ? 0 : Number(a ?? 0), reps, form === 'reps-list' ? '' : b, form === 'reps-list' || form.startsWith('body'))
    }
    index = gapStart = match.index + match[0].length
  }
  const matched = gapStart > 0
  gaps.push(value.slice(gapStart))
  // List numbering ("1. 135x8") is neither a set nor a comment.
  if (matched) gaps[0] = gaps[0].replace(/^\s*\d{1,2}[.):]\s*$/, '')
  if (matched && gaps.some(gap => looksLikeMissedSet(gap) || /^\W*(?:kgs?|kilos?)\b/i.test(gap))) issues.push(UNREAD)
  if (matched && bodyweight && gaps.slice(0, -1).some(gap => /assist|\b(?:bw|body\s*weight)\s*[-–]\s*$/i.test(gap))) issues.push(ambiguous('Only added weight can be saved. For assisted sets, write bw x reps and put the assistance after it.'))
  return { sets, issues, matched, lead: matched ? gaps[0] : '', comment: gaps.map(gap => /[^\s,;:/|&+\-–—.]/.test(gap) ? gap : ' ').join(' '), carried }
}

// Words that start a line of sets without naming a different exercise, as in "warmup 95x10".
const SET_WORDS = /\b(?:warm|sets?|drop|then|top|back|last|first|second|third|work|left|right|both|each|amrap|pause|tempo|final|next|finish|rest|slow|heavy|light|easy|felt|feel|good|hard|fail|again|also|plus|and|did|only|same|max|pr|day|round|weight|added|with|assist)/i

export function parseWorkoutNote(note: string, exercises: Exercise[]): ParseResult {
  // Accept the multiplication character shown by previous-set hints and iOS keyboards.
  note = note.replace(/[×✕]/g, 'x')
  const parsed = new Map<string, ParsedExercise>()
  const issues: ParseIssue[] = []
  const sessionComments: string[] = []
  let current: Exercise | undefined
  let carried: number | undefined
  note.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim()
    if (!line) return
    const recognized = findExercise(line, exercises)
    if (recognized) { current = recognized.exercise; carried = undefined }
    if (!current) {
      if (/\d/.test(line)) issues.push({ line: index + 1, text: line, kind: 'unrecognized', message: 'Name the exercise for these numbers.' })
      else sessionComments.push(line)
      return
    }
    const values = recognized ? line.slice(recognized.length).replace(/^\s*:\s*/, '') : line
    const result = parseSets(values, current.bodyweight, carried)
    carried = result.carried
    const lineIssues = result.issues
    if (!recognized && result.matched && /[a-z]{3}/i.test(result.lead) && !SET_WORDS.test(result.lead)) {
      // "Deadlift 315x5" under another lift must not be saved as that lift.
      result.sets = []
      lineIssues.unshift({ kind: 'unrecognized', message: 'This exercise is not in the workout. Add it first, or move the comment after the sets.' })
    }
    const incompleteSet = new RegExp(`\\b\\d+(?:\\.\\d+)?${UNIT}?\\s*x\\s*(?:$|[^\\d\\s])`, 'i').test(values)
    if (incompleteSet) lineIssues.unshift({ kind: 'incomplete', message: 'Finish the set by adding reps after ×.' })
    if (lineIssues.length) issues.push({ line: index + 1, text: line, ...lineIssues[0] })
    const comment = result.comment.replace(/^\s*[-–—,:]\s*/, '').replace(/\s{2,}/g, ' ').trim()
    if (result.sets.length) {
      const existing = parsed.get(current.id)
      if (existing) {
        existing.sets.push(...result.sets); existing.sourceLines.push(index + 1)
        if (comment) existing.comment = [existing.comment, comment].filter(Boolean).join(' · ')
      } else parsed.set(current.id, { exercise: current, sets: result.sets, comment: comment || undefined, sourceLines: [index + 1] })
    } else if (recognized && values) {
      if (lineIssues.length) return
      if (/\d/.test(values)) issues.push({ line: index + 1, text: line, kind: 'incomplete', message: 'A completed set needs both weight and reps.' })
      else {
        const existing = parsed.get(current.id)
        if (existing) existing.comment = [existing.comment, values].filter(Boolean).join(' · ')
        else parsed.set(current.id, { exercise: current, sets: [], comment: values || undefined, sourceLines: [index + 1] })
      }
    } else if (!recognized && /\d/.test(line)) {
      if (!lineIssues.length) issues.push({ line: index + 1, text: line, kind: 'ambiguous', message: 'Could not confidently read these sets.' })
    } else if (!recognized) {
      const existing = parsed.get(current.id)
      if (existing) existing.comment = [existing.comment, line].filter(Boolean).join(' · ')
    }
  })
  return { exercises: [...parsed.values()].filter((item) => item.sets.length > 0), issues, sessionComment: sessionComments.join(' · ') || undefined }
}

export const estimatedOneRepMax = (weight: number, reps: number) => Math.round(weight * (1 + reps / 30) * 10) / 10
