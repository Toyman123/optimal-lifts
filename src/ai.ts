import { getCloudAccessToken } from './cloud'
import { coachFacts, unsupportedNumbers, byDate } from './coach-facts'
import { appleStatus, callApi, WorkoutAI } from './native'
import type { CheckedWorkout } from './gemini-parser'
import { parseWorkoutNote } from './parser'
import { readWorkout } from './read-workout'
import type { Exercise, Session } from './types'

export type Reader = 'apple' | 'gemini' | 'none'

/** Apple's model is on this phone but could not answer. Sending the text to Gemini instead is the person's call. */
export class AppleFailed extends Error {
  constructor(readonly canUseGemini: boolean) {
    super('Apple Intelligence couldn’t read this on your iPhone. Nothing was sent anywhere.')
  }
}

async function askGemini(note: string, exercises: Exercise[]): Promise<unknown> {
  const token = await getCloudAccessToken()
  if (!token) throw new Error('Sign in to have Gemini read this, or write each set like 105x8.')
  const { ok, body } = await callApi('/api/parse', token, { note, exercises })
  if (!ok) throw new Error(typeof body.message === 'string' ? body.message : 'Gemini couldn’t read this. Try again.')
  if (body.reading) return body.reading
  // A server without `reading` sends the finished note instead.
  if (typeof body.note !== 'string' || !Array.isArray(body.issues))
    throw new Error('Gemini’s answer was incomplete. Try again.')
  return {
    issues: body.issues,
    exercises: parseWorkoutNote(body.note, exercises).exercises.map(item => ({
      name: item.exercise.name,
      sets: item.sets,
    })),
  }
}

/** Reads a description of a workout: in code if it is already plain sets, else Apple's model on the phone, else Gemini. */
export async function readDescription(
  note: string,
  exercises: Exercise[],
  useGemini = false,
): Promise<CheckedWorkout & { reader: Reader }> {
  let reader: Reader = 'none'
  const list = exercises.map(({ name, aliases, bodyweight }) => ({ name, aliases, bodyweight }))
  const checked = await readWorkout(note, exercises, async text => {
    if (!useGemini && (await appleStatus()) === 'ready') {
      try {
        const { json } = await WorkoutAI.read({ note: text, exercises: list })
        reader = 'apple'
        return JSON.parse(json)
      } catch {
        throw new AppleFailed(Boolean(await getCloudAccessToken()))
      }
    }
    reader = 'gemini'
    return askGemini(text, exercises)
  })
  return { ...checked, reader }
}

export type CoachAnswer = { text: string; unsupported: string[]; reader: Reader }
export async function askCoach(question: string, sessions: Session[], useGemini = false): Promise<CoachAnswer> {
  const facts = coachFacts(sessions, question)
  // Apple's model only sees the facts. Gemini also gets the last 30 workouts.
  const recent = [...sessions].sort(byDate).slice(0, 30)
  const finish = (text: string, reader: Reader) => ({
    text,
    reader,
    unsupported: unsupportedNumbers(text, facts, reader === 'gemini' ? recent : []),
  })
  if (!useGemini && (await appleStatus()) === 'ready') {
    try {
      return finish((await WorkoutAI.coach({ question, facts })).answer, 'apple')
    } catch {
      throw new AppleFailed(Boolean(await getCloudAccessToken()))
    }
  }
  const token = await getCloudAccessToken()
  if (!token) throw new Error('Sign in under Settings to ask the coach.')
  const history = recent.map(session => ({
    date: session.date,
    routine: session.routineName,
    variation: session.variationName,
    orderKind: session.orderKind,
    comment: session.comment,
    exercises: session.exercises.map(({ exerciseName, position, comment, sets }) => ({
      name: exerciseName,
      position,
      comment,
      sets: sets.map(({ weight, reps, bodyweight }) => ({ weight, reps, bodyweight })),
    })),
  }))
  const { ok, body } = await callApi('/api/coach', token, { question, facts, sessions: history })
  if (!ok)
    throw new Error(
      typeof body.message === 'string' ? body.message : 'The coach is unavailable. Your workouts are unchanged.',
    )
  if (typeof body.answer !== 'string' || !body.answer)
    throw new Error('The coach didn’t answer. Try asking another way.')
  return finish(body.answer, 'gemini')
}
