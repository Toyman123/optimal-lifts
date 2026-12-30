import { useState } from 'react'
import { Check, Info, WarningCircle } from '@phosphor-icons/react'
import { AppleFailed, readDescription, type Reader } from './ai'
import type { CheckedWorkout } from './gemini-parser'
import { validateExtractedWorkout } from './gemini-parser'
import { useAppleStatus } from './useAppleStatus'
import { prepareNote, readLocally } from './read-workout'
import { parseWorkoutNote } from './parser'
import { plural, Pressable } from './ui'
import savedAnswers from './demo-answers.json'
import type { Exercise, SetEntry } from './types'

type Result = CheckedWorkout & { reader: Reader; routine: string }

const showSet = (set: SetEntry) =>
  set.bodyweight ? (set.weight ? `+${set.weight} × ${set.reps}` : `${set.reps} reps`) : `${set.weight} × ${set.reps}`

/** Turns "two sets of shoulder press at 105 for 10" into sets to review. Nothing is logged until the person adds it. */
export function WorkoutReader({
  exercises,
  onApply,
  demo,
}: {
  exercises: Exercise[]
  onApply: (note: string) => void
  demo?: boolean
}) {
  const [input, setInput] = useState('')
  const [used, setUsed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [offerGemini, setOfferGemini] = useState(false)
  const [result, setResult] = useState<Result>()
  const apple = useAppleStatus()
  const routine = JSON.stringify(exercises)
  const current = result?.routine === routine ? result : undefined
  const sets = current ? parseWorkoutNote(current.note, exercises).exercises : []
  const count = sets.reduce((sum, item) => sum + item.sets.length, 0)
  const examples = demo ? savedAnswers.filter(item => exercises.some(exercise => exercise.id === item.exerciseId)) : []

  const read = async (useGemini = false) => {
    setBusy(true)
    setError('')
    setOfferGemini(false)
    setResult(undefined)
    try {
      if (demo) {
        // The demo has no account, so it replays answers the model really gave. The checks still run live.
        const saved = savedAnswers.find(item => item.note === input.trim())
        const { text, leftOut } = prepareNote(input)
        const checked = saved ? validateExtractedWorkout(saved.output, exercises, text) : readLocally(text, exercises)
        if (!checked)
          throw new Error(
            'The demo has no live AI. It reads the examples above, or plain sets like “Shoulder Press 105x8”. The app reads your own wording.',
          )
        setResult({ ...checked, leftOut, reader: saved ? 'apple' : 'none', routine })
      } else setResult({ ...(await readDescription(input, exercises, useGemini)), routine })
    } catch (caught) {
      setOfferGemini(caught instanceof AppleFailed && caught.canUseGemini)
      setError(caught instanceof Error ? caught.message : 'That couldn’t be read. Your workout is unchanged.')
    } finally {
      setBusy(false)
    }
  }
  const change = (value: string) => {
    setInput(value)
    setResult(undefined)
    setError('')
    setOfferGemini(false)
  }

  return (
    <section className="reader" aria-label="Describe your sets">
      <label htmlFor="describe-workout">Say what you did</label>
      <textarea
        id="describe-workout"
        rows={1}
        value={input}
        disabled={busy}
        maxLength={4000}
        placeholder={`Two sets of ${exercises[0]?.name.toLowerCase() ?? 'shoulder press'} at 70 for 8`}
        onChange={event => change(event.target.value)}
      />
      {examples.length > 0 && !used && (!input || error) && (
        <div className="reader-examples">
          <span>Try one:</span>
          {examples.map(item => (
            <button key={item.note} type="button" onClick={() => change(item.note)}>
              {item.note}
            </button>
          ))}
        </div>
      )}
      {input.trim() && (
        <Pressable className="secondary-button" disabled={busy || !input.trim()} onClick={() => void read()}>
          {busy ? 'Reading…' : 'Turn into sets'}
        </Pressable>
      )}
      {error && (
        <p className="reader-note is-problem" role="alert">
          <WarningCircle /> {error}
        </p>
      )}
      {offerGemini && (
        <Pressable className="secondary-button" onClick={() => void read(true)}>
          Send this note to Gemini instead
        </Pressable>
      )}
      {current && (
        <div className="reader-result" aria-live="polite">
          {sets.map(item => (
            <div className="reader-lift" key={item.exercise.id}>
              <strong>{item.exercise.name}</strong>
              <span>{item.sets.map(showSet).join(', ')}</span>
            </div>
          ))}
          {!sets.length && <p className="reader-note">No sets to add yet.</p>}
          {current.issues.map(issue => (
            <p className="reader-note is-problem" key={issue}>
              <WarningCircle /> {issue}
            </p>
          ))}
          {current.leftOut?.map(part => (
            <p className="reader-note" key={part}>
              <Info /> Left out: “{part}”
            </p>
          ))}
          {count > 0 && (
            <Pressable
              className="primary-button"
              onClick={() => {
                onApply(current.note)
                setUsed(true)
                change('')
              }}
            >
              <Check />{' '}
              {current.issues.length
                ? `Add only ${count === 1 ? 'this set' : `these ${count} sets`}`
                : `Add ${plural(count, 'set')}`}
            </Pressable>
          )}
        </div>
      )}
      {(input || (demo && !used)) && (
        <p className="reader-privacy">
          {demo
            ? 'Demo: saved answers from Apple’s on-device model, checked live by the app.'
            : apple === 'ready'
              ? 'Read on your iPhone by Apple Intelligence. It never leaves your phone.'
              : 'Read by Google Gemini. Only this text and your exercise names are sent.'}
        </p>
      )}
    </section>
  )
}
