import { useState } from 'react'
import { ArrowRight, ChartLineUp, NotePencil } from '@phosphor-icons/react'
import { bestSet, byDate } from './coach-facts'
import { estimatedOneRepMax } from './parser'
import { plural, Pressable, round } from './ui'
import type { AppData, Session, SessionExercise } from './types'

/** How an exercise went against the last time it was done. */
export function compareLift(entry: SessionExercise, sessions: Session[], session: Session) {
  const before = sessions.filter(item => item.id !== session.id && byDate(item, session) > 0).sort(byDate)
  const history = before.flatMap(item =>
    item.exercises.filter(other => other.exerciseId === entry.exerciseId && other.sets.length),
  )
  if (!history.length) return { text: 'First time', record: false }
  const now = bestSet(entry.sets),
    last = bestSet(history[0].sets)
  const past = history.flatMap(item => item.sets)
  // Without a bodyweight on file, added weight and reps can't be combined into one score.
  // So a bodyweight best is a set that no earlier set matched on both.
  const record = now.bodyweight
    ? !past.some(set => set.weight >= now.weight && set.reps >= now.reps)
    : past.every(set => estimatedOneRepMax(now.weight, now.reps) > estimatedOneRepMax(set.weight, set.reps))
  // Reps are named too when both changed, since a lighter set for more reps isn't a step back.
  if (now.weight !== last.weight && now.reps !== last.reps && now.weight < last.weight === now.reps > last.reps)
    return { text: `Last time ${last.weight}×${last.reps}`, record }
  if (now.weight !== last.weight)
    return { text: `${now.weight > last.weight ? '+' : '−'}${round(Math.abs(now.weight - last.weight))} lb`, record }
  if (now.reps !== last.reps)
    return { text: `${now.reps > last.reps ? '+' : '−'}${plural(Math.abs(now.reps - last.reps), 'rep')}`, record }
  return { text: 'Same as last time', record }
}

type Props = {
  data: AppData
  sessionId: string
  onDone: () => void
  onProgress: () => void
  onEdit: (session: Session) => void
  onNameOrder: (session: Session, name: string) => void
}
export function Summary({ data, sessionId, onDone, onProgress, onEdit, onNameOrder }: Props) {
  const [orderName, setOrderName] = useState('')
  const session = data.sessions.find(item => item.id === sessionId)
  if (!session)
    return (
      <div className="page">
        <p>This workout is no longer saved.</p>
        <Pressable className="primary-button" onClick={onDone}>
          Back to home
        </Pressable>
      </div>
    )
  const sets = session.exercises.flatMap(item => item.sets)
  const volume = sets.reduce((sum, set) => sum + set.weight * set.reps, 0)
  const next = data.routines.find(item => item.id === data.nextRoutineId && !item.archived)
  const lifts = session.exercises.map(entry => ({ entry, change: compareLift(entry, data.sessions, session) }))
  const records = lifts.filter(item => item.change.record).length
  return (
    <div className="page summary-page">
      <section className="summary-sheet" aria-label="Workout summary">
        <h1>{session.routineName}, done.</h1>
        <p className="summary-totals">
          {plural(sets.length, 'set')}
          {volume > 0 && `, ${plural(volume, 'pound')} lifted`}
          {records > 0 && `, ${plural(records, 'personal best')}`}
        </p>
        <ul>
          {lifts.map(({ entry, change }) => (
            <li key={entry.exerciseId}>
              <strong>{entry.exerciseName}</strong>
              <span className="summary-sets">
                {entry.sets
                  .map(set => (set.bodyweight && !set.weight ? `${set.reps}` : `${set.weight}×${set.reps}`))
                  .join('  ')}
              </span>
              <small className={change.record ? 'is-record' : ''}>
                {change.record ? `Personal best, ${change.text}` : change.text}
              </small>
            </li>
          ))}
        </ul>
        {next && <p className="summary-next">Next up: {next.name}</p>}
        <Pressable className="primary-button" onClick={onDone}>
          Done <ArrowRight />
        </Pressable>
      </section>
      {session.orderKind === 'one-off' && lifts.length > 1 && (
        <details className="summary-order">
          <summary>Save this exercise order</summary>
          <form
            onSubmit={event => {
              event.preventDefault()
              if (orderName.trim()) onNameOrder(session, orderName.trim())
            }}
          >
            <input
              aria-label="Order name"
              placeholder="Name it, like Press first"
              value={orderName}
              onChange={event => setOrderName(event.target.value)}
            />
            <button className="secondary-button" disabled={!orderName.trim()}>
              Save
            </button>
          </form>
        </details>
      )}
      <div className="summary-links">
        <Pressable className="text-link" onClick={onProgress}>
          <ChartLineUp /> See progress
        </Pressable>
        <Pressable className="text-link" onClick={() => onEdit(session)}>
          <NotePencil /> Fix a set
        </Pressable>
      </div>
    </div>
  )
}
