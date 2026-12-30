import { validateExtractedWorkout, type CheckedWorkout } from './gemini-parser'
import { unclearWording, withDigits, withoutUnfinished } from './note-numbers'
import { parseWorkoutNote, writeSet } from './parser'
import type { Exercise } from './types'

// Words that change what a set means. The local parser only reads numbers, so these notes go to the AI.
const NEEDS_READING =
  /\b(?:no wait|wait|actually|meant|sorry|scratch that|not|then|twice|again|another|more|rounds?|bumped|added|both|each|same|dropped|failed|either|maybe)\b/i

/** What the AI is given: digits instead of number words, without the parts that were not done. */
export function prepareNote(note: string) {
  const { text, leftOut } = withoutUnfinished(note)
  const plain = withDigits(text)
    // "4x12 @ 120" is four sets of 12 at 120. A small number after @ is effort, not weight.
    .replace(
      /(?<![\d.])([1-9]|10)\s*x\s*(\d{1,2})\s*(?:@|at)\s*(\d{2,4}(?:\.\d+)?)(?![\d.])(?!\s*k)/gi,
      (all, sets: string, reps: string, weight: string) =>
        Number(weight) > 10 ? Array.from({ length: Number(sets) }, () => `${weight}x${reps}`).join(' ') : all,
    )
    // The time of day.
    .replace(/\s*\b(?:at\s+)?\d{1,2}:\d\d\s*(?:am|pm)\b/gi, '')
    // "set 1 75x8, set 2 75x7"
    .replace(/\bset\s+\d{1,2}\s*[:.)-]?\s+(?=\d+(?:\.\d+)?\s*(?:lbs?\s*)?(?:x|for))/gi, '')
    .replace(/\b(?:body\s*weight|weighed(?:\s+in)?(?:\s+at)?|scale said)\s+\d{3}(?:\.\d+)?\b(?!\s*(?:x|for))/gi, '')
  return { text: plain, leftOut }
}

/** Whether every number is part of a plainly written set. "105 for 10. bumped it up 10 lbs and got 6" is not. */
function onlyPlainSets(text: string, exercises: Exercise[]) {
  const names = exercises.flatMap(item => [item.name, ...item.aliases]).sort((a, b) => b.length - a.length)
  let rest = text.toLowerCase()
  for (const name of names) if (name.trim()) rest = rest.replaceAll(name.trim().toLowerCase(), ' : ')
  const reps = String.raw`\d+(?![\d.])(?!\s*(?:lbs?|pounds?|sets?|x|for|[a-z]*\s*(?:sec|min|sets?))\b)(?:\s*reps?)?`
  const more = String.raw`(?:\s*(?:,|and|&|\s)\s*(?:and\s+)?${reps}(?!\s*(?!and\b)[a-z]))*`
  const load = String.raw`(?:bw|body\s*weight|\+?\d+(?:\.\d+)?)\s*(?:lbs?|pounds?)?`
  rest = rest
    .replace(new RegExp(`(?:${load})?\\s*(?:x|×|✕|\\*|for)\\s*${reps}${more}`, 'g'), ' ')
    .replace(new RegExp(`:\\s*${reps}${more}`, 'g'), ' ')
  return !/\d/.test(rest)
}

/** Notes already written as plain sets, like "Pec Deck 130x11 120x9", need no AI at all. */
export function readLocally(text: string, exercises: Exercise[]): CheckedWorkout | undefined {
  if (NEEDS_READING.test(text) || unclearWording(text)) return undefined
  if (!onlyPlainSets(text, exercises)) return undefined
  const parsed = parseWorkoutNote(text, exercises)
  if (!parsed.exercises.length || parsed.issues.length || parsed.sessionComment) return undefined
  return {
    issues: [],
    note: parsed.exercises
      .map(item =>
        [item.exercise.name, ...item.sets.map(set => writeSet(set.weight, set.reps, set.bodyweight))].join('\n'),
      )
      .join('\n\n'),
  }
}

/** Reads a note exactly when it is already clear, and otherwise with an AI model whose answer is checked. */
export async function readWorkout(
  note: string,
  exercises: Exercise[],
  ask: (text: string) => Promise<unknown>,
): Promise<CheckedWorkout> {
  const { text, leftOut } = prepareNote(note)
  if (!text && leftOut.length) return { note: '', issues: [], leftOut }
  const read = readLocally(text, exercises) ?? validateExtractedWorkout(await ask(text), exercises, text, note)
  return { ...read, leftOut }
}
