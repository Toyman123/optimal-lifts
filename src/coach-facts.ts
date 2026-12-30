import { withDigits } from './note-numbers'
import { estimatedOneRepMax } from './parser'
import { plural, shortDate } from './ui'
import type { Session, SetEntry } from './types'

const written = (sets: SetEntry[]) =>
  sets
    .map(
      set =>
        `${set.bodyweight ? (set.weight ? `bodyweight+${set.weight}` : 'bodyweight') : `${set.weight} lb`} x ${set.reps}`,
    )
    .join(', ')
export const bestSet = (sets: SetEntry[]) =>
  sets.reduce((best, set) => {
    const [a, b] = [estimatedOneRepMax(set.weight, set.reps), estimatedOneRepMax(best.weight, best.reps)]
    return a > b || (a === b && set.reps > best.reps) ? set : best
  })
export const byDate = (a: Session, b: Session) => b.date.localeCompare(a.date) || b.savedAt.localeCompare(a.savedAt)

/** A plain rule of thumb, so the coach never has to invent a number. */
export function nextTarget(sets: SetEntry[]) {
  const top = bestSet(sets)
  const allAtTop = sets.filter(set => set.weight === top.weight)
  if (top.bodyweight) return `${written([top])}, plus one rep`
  return allAtTop.every(set => set.reps >= 8)
    ? `${top.weight + 5} lb for ${Math.max(5, top.reps - 2)} or more reps`
    : `${top.weight} lb again, for ${Math.min(100, top.reps + 1)} reps`
}

/** Works out the numbers a question needs from the whole log, so the model only has to explain them. */
export function coachFacts(sessions: Session[], question: string): string {
  if (!sessions.length) return 'No workouts are saved yet.'
  const sorted = [...sessions].sort(byDate)
  const asked = question.toLowerCase()
  const names = [
    ...new Map(
      sorted.flatMap(session => session.exercises.map(entry => [entry.exerciseId, entry.exerciseName] as const)),
    ).entries(),
  ]
  const mentioned = names.filter(([, name]) => {
    const words = name
      .toLowerCase()
      .split(/\W+/)
      .filter(word => word.length > 2)
    return (
      asked.includes(name.toLowerCase()) ||
      words.filter(word => asked.includes(word)).length >= Math.min(2, words.length)
    )
  })
  const routine = sorted.find(session => asked.includes(session.routineName.toLowerCase()))
  const chosen = mentioned.length
    ? mentioned
    : (routine ?? sorted[0]).exercises.map(entry => [entry.exerciseId, entry.exerciseName] as const)
  const lines = [
    `Today is ${new Date().toDateString()}. ${sorted.length} saved workouts, from ${sorted.at(-1)!.date} to ${sorted[0].date}.`,
    `Latest workout: ${sorted[0].routineName} on ${sorted[0].date}.${sorted[0].comment ? ` Comment: ${sorted[0].comment.slice(0, 160)}` : ''}`,
  ]
  for (const [id, name] of chosen.slice(0, 8)) {
    const history = sorted.flatMap(session =>
      session.exercises
        .filter(entry => entry.exerciseId === id && entry.sets.length)
        .map(entry => ({ date: session.date, entry })),
    )
    if (!history.length) continue
    const top = bestSet(history.flatMap(item => item.entry.sets))
    const when = history.find(item =>
      item.entry.sets.some(set => set.weight === top.weight && set.reps === top.reps),
    )!.date
    lines.push(
      `${name}: last time (${history[0].date}) ${written(history[0].entry.sets)}.${history[1] ? ` Before that (${history[1].date}) ${written(history[1].entry.sets)}.` : ''} Best set ever: ${written([top])} on ${when}. Done in ${history.length} workouts. Suggested next: ${nextTarget(history[0].entry.sets)}.${history[0].entry.comment ? ` Comment: ${history[0].entry.comment.slice(0, 120)}` : ''}`,
    )
  }
  return lines.join('\n')
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const DATE = new RegExp(
  `(\\d{4})-(\\d\\d)-(\\d\\d)|\\b(${MONTHS.join('|')})[a-z]*\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (\\d{4}))?`,
  'gi',
)
const dayOf = (match: RegExpMatchArray) =>
  match[2] ? `${Number(match[2])}/${Number(match[3])}` : `${MONTHS.indexOf(match[4].toLowerCase()) + 1}/${match[5]}`
const SET = /(\d+(?:\.\d+)?)\s*(?:lbs?|pounds?)?\s*(?:x|×|for)\s*(\d+)/gi
const setsIn = (text: string) => [...text.matchAll(SET)].map(match => [Number(match[1]), Number(match[2])] as const)

/**
 * Numbers in an answer that the log doesn't back up. Dates are checked as dates and sets as pairs, and a sentence
 * about one lift is checked against that lift, so another lift's best can't pass as this one's.
 */
export function unsupportedNumbers(answer: string, facts: string, sessions: Session[] = []) {
  const lines = facts.split('\n')
  const names = [
    ...new Set([
      ...lines.flatMap(line => line.match(/^(.+?): last time \(/)?.[1] ?? []),
      ...sessions.flatMap(session => session.exercises.map(entry => entry.exerciseName)),
    ]),
  ]
  const wrong = answer.split(/(?<=[.!?])\s+(?=[A-Z])/).flatMap(sentence => {
    const said = names.filter(name => sentence.toLowerCase().includes(name.toLowerCase()))
    const only = said.length === 1 ? said[0] : undefined
    const own = lines.filter(line => !only || line.startsWith(`${only}:`)).join('\n')
    const entries = sessions.flatMap(({ date, exercises }) =>
      exercises.filter(entry => !only || entry.exerciseName === only).map(entry => ({ date, sets: entry.sets })),
    )
    const days = new Set([
      ...[...own.matchAll(DATE)].map(dayOf),
      ...entries.map(({ date }) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`),
    ])
    const plainFacts = (only ? `${lines[0]}\n${own}` : own).replace(DATE, ' ')
    const pairs = [
      ...setsIn(plainFacts),
      ...entries.flatMap(entry => entry.sets.map(set => [set.weight, set.reps] as const)),
    ]
    // Counts and pounds lifted that follow from the sets are fine too.
    const groups = [
      ...plainFacts.split(/\.\s|\n/).map(setsIn),
      ...entries.map(entry => entry.sets.map(set => [set.weight, set.reps] as const)),
    ].filter(group => group.length)
    const known = new Set([
      ...(plainFacts.match(/\d+(?:\.\d+)?/g) ?? []).map(Number),
      ...pairs.flat(),
      ...groups.flatMap(group => [group.length, group.reduce((sum, [weight, reps]) => sum + weight * reps, 0)]),
    ])
    const plain = withDigits(sentence.replace(DATE, ' '))
      .replace(/(\d),(?=\d{3}\b)/g, '$1')
      .replace(/(\d+)\s*reps?\s*(?:at|with|of)\s*(\d+(?:\.\d+)?)/gi, '$2 x $1')
      // Advice isn't a claim about the log: how long to rest, how many sets to do, or how much to add.
      .replace(/\b(?:rest|wait)\b[^.]*?\d+(?:\s*(?:-|to)\s*\d+)?\s*(?:minutes?|mins?|seconds?|secs?)\b/gi, ' ')
      .replace(/\b(?:add|adding)\s+(?:another\s+)?\d+(?:\.\d+)?\s*(?:lbs?|pounds?|reps?)\b/gi, ' ')
      .replace(
        /\b((?:do|try|aim|start|add|go|next|then)\b[^.]*?)\b[1-5]\s+(?:more\s+|fewer\s+|working\s+)?sets?(?:\s+of\s+\d+)?\b/i,
        '$1',
      )
    return [
      ...[...sentence.matchAll(DATE)].filter(match => !days.has(dayOf(match))).map(match => match[0]),
      ...setsIn(plain)
        .filter(([weight, reps]) => !pairs.some(pair => pair[0] === weight && pair[1] === reps))
        .map(([weight, reps]) => `${weight} × ${reps}`),
      ...[...plain.replace(SET, ' ').matchAll(/\d+(?:\.\d+)?/g)]
        .map(match => match[0])
        .filter(value => !known.has(Number(value))),
    ]
  })
  return [...new Set(wrong)]
}

/** What the demo's coach says. It has no account to ask an AI with, so code answers the questions it suggests. */
export function demoAnswer(sessions: Session[], question: string): string {
  const sorted = [...sessions].sort(byDate)
  const asked = question.toLowerCase()
  const entries = sorted.flatMap(session => session.exercises.map(entry => ({ ...entry, date: session.date })))
  const lift = entries.filter(entry => asked.includes(entry.exerciseName.toLowerCase()) && entry.sets.length)
  if (lift.length) {
    const { exerciseName, sets, date } = lift[0]
    if (/best|record|max|pr\b/.test(asked)) {
      const top = bestSet(lift.flatMap(entry => entry.sets))
      const day = lift
        .filter(entry => entry.sets.some(set => set.weight === top.weight && set.reps === top.reps))
        .at(-1)!.date
      return `Your best ${exerciseName} set is ${written([top])}, from ${shortDate(day)}.`
    }
    return `Try ${nextTarget(sets)}. On ${shortDate(date)} you did ${written(sets)}.`
  }
  const routine = sorted.find(session => asked.includes(session.routineName.toLowerCase()))
  if (!routine) return 'The demo can answer about a lift or a workout in the sample data, by name.'
  const top = routine.exercises.slice(0, 3).map(entry => `${entry.exerciseName} ${written([bestSet(entry.sets)])}`)
  return `${routine.routineName} on ${shortDate(routine.date)}: ${plural(routine.exercises.length, 'exercise')}, ${plural(
    routine.exercises.reduce((sum, entry) => sum + entry.sets.length, 0),
    'set',
  )}. Top sets were ${top.join(', ')}.`
}
