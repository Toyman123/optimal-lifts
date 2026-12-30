import { Fragment, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { AnimatePresence } from 'framer-motion'
import { ArrowLeft, Check, ClockCountdown, Pause, Play, Plus, SlidersHorizontal, Trash } from '@phosphor-icons/react'
import { recordDeletions } from './merge'
import { addToNote, matchableExercises, parseWorkoutNote, readNote, writeSet } from './parser'
import { tap } from './native'
import { withExercise } from './exercises'
import { setPreferredEntry } from './storage'
import { ConfirmSheet, longDate, plural, today, uid } from './ui'
import { WorkoutReader } from './WorkoutReader'
import { formatClock, workoutKey, type WorkoutClock } from './useRestTimer'
import { newlyLoggedExerciseIds } from './timer'
import type { SetEntry, AppData, Draft, Exercise, ParseResult, Session, WorkoutRow } from './types'

const blank = (weight = '', reps = ''): WorkoutRow => ({ id: uid(), weight, reps, completed: false })
export const validRow = (row: WorkoutRow) =>
  row.weight.trim() !== '' &&
  Number.isFinite(Number(row.weight)) &&
  Number(row.weight) >= 0 &&
  Number(row.weight) <= 2000 &&
  /^\d+$/.test(row.reps) &&
  Number(row.reps) > 0 &&
  Number(row.reps) <= 100

const rowsFrom = (parsed: ParseResult, exercises: Exercise[]): Record<string, WorkoutRow[]> =>
  Object.fromEntries(
    exercises.map(exercise => {
      const entry = parsed.exercises.find(item => item.exercise.id === exercise.id)
      return [
        exercise.id,
        entry?.sets.map(set => ({
          id: set.id,
          weight: String(set.weight),
          reps: String(set.reps),
          completed: true,
          effort: set.effort,
        })) ?? [blank(exercise.bodyweight ? '0' : '')],
      ]
    }),
  )

const matchesSession = (rows: Record<string, WorkoutRow[]>, session: Session) => {
  const done = Object.entries(rows).flatMap(([id, list]) =>
    list.filter(row => row.completed).map(row => `${id} ${Number(row.weight)}x${Number(row.reps)}`),
  )
  const saved = session.exercises.flatMap(entry =>
    entry.sets.map(set => `${entry.exerciseId} ${set.weight}x${set.reps}`),
  )
  return done.sort().join() === saved.sort().join()
}

export function WorkoutLogger({
  data,
  setData,
  clock,
  onBack,
  onFinish,
  onDiscard,
  toast,
  saveStatus = 'Saved',
  demo,
}: {
  data: AppData
  setData: Dispatch<SetStateAction<AppData>>
  clock: WorkoutClock
  onBack: () => void
  onFinish: (sessionId: string, historical: boolean) => void
  onDiscard?: () => void
  toast: (message: string) => void
  /** Where the workout is really saved right now. */
  saveStatus?: string
  demo?: boolean
}) {
  const draft = data.draft!
  const routine = data.routines.find(item => item.id === draft.routineId)!
  const sessionId = useRef(draft.editingSessionId ?? uid())
  const stored = data.sessions.find(s => s.id === sessionId.current)
  // The session's own exercises stay readable even if they were renamed or archived since.
  const known = useRef(stored)
  const allExercises = matchableExercises(routine.exercises, known.current)
  const read = (note: string) => readNote(note, allExercises, stored)
  const initialParsed = useRef(read(draft.note))
  const [entryMode, setEntryMode] = useState<'notes' | 'sets'>(draft.entryMode ?? 'notes')
  const hasSets = (list?: WorkoutRow[]) => Boolean(list?.some(row => row.completed || row.reps))
  const toNote = (values: Record<string, WorkoutRow[]>) =>
    [
      initialParsed.current.sessionComment,
      ...[...new Set([...draft.order, ...allExercises.map(e => e.id)])]
        .map(id => allExercises.find(e => e.id === id))
        .filter((e): e is Exercise => Boolean(e && (!e.archived || hasSets(values[e.id]))))
        .map(exercise => {
          const sets = (values[exercise.id] ?? [])
            // A bodyweight row starts at 0 lb, which isn't something the person entered.
            .filter(row => row.reps || (exercise.bodyweight ? Number(row.weight) : row.weight))
            .map(row => writeSet(row.weight, row.reps, exercise.bodyweight))
            .join(' ')
          const comment = initialParsed.current.exercises.find(item => item.exercise.id === exercise.id)?.comment
          return [exercise.name, sets, comment].filter(Boolean).join('\n')
        }),
    ]
      .filter(Boolean)
      .join('\n\n')
  const [notesText, setNotesText] = useState(() => (draft.rows && !draft.entryMode ? toNote(draft.rows) : draft.note))
  const [rows, setRows] = useState(() =>
    entryMode === 'sets' && draft.rows ? draft.rows : rowsFrom(read(notesText), allExercises),
  )
  const rowsRef = useRef(rows)
  // Rows already in the saved session, so changing only its date or order never rebuilds its sets.
  const savedRows = useRef(stored && matchesSession(rows, stored) ? rows : undefined)
  const [newExercise, setNewExercise] = useState('')
  const [error, setError] = useState('')
  const [rowError, setRowError] = useState('')
  const [discarding, setDiscarding] = useState(false)
  const [unchecked, setUnchecked] = useState(0)
  const order = [
    ...new Set([...draft.order, ...allExercises.filter(e => !e.archived || hasSets(rows[e.id])).map(e => e.id)]),
  ]
  const exercises = order
    .map(id => allExercises.find(e => e.id === id))
    .filter((e): e is Exercise => Boolean(e && (!e.archived || hasSets(rows[e.id]))))
  const key = workoutKey(draft)
  const completed = Object.values(rows)
    .flat()
    .filter(row => row.completed && validRow(row)).length
  const previous = (id: string) =>
    [...data.sessions]
      .filter(s => s.id !== sessionId.current && s.routineId === routine.id)
      .sort((a, b) => b.date.localeCompare(a.date) || b.savedAt.localeCompare(a.savedAt))
      .find(s => s.exercises.some(e => e.exerciseId === id))
  const restFor = (id: string) => data.restSeconds?.[id] ?? 120
  const [lastExerciseId, setLastExerciseId] = useState('')
  const setCounts = (parsed: ReturnType<typeof parseWorkoutNote>) =>
    Object.fromEntries(parsed.exercises.map(item => [item.exercise.id, item.sets.length]))
  const changeNotes = (note: string, startRest = true) => {
    setNotesText(note)
    setError('')
    const before = setCounts(initialParsed.current)
    initialParsed.current = read(note)
    // Start rest the moment a set is written (new or re-entered).
    const logged = newlyLoggedExerciseIds(setCounts(initialParsed.current), before)
    const newest = [...initialParsed.current.exercises].reverse().find(item => logged.includes(item.exercise.id))
    if (newest) setLastExerciseId(newest.exercise.id)
    if (newest && startRest && !draft.isHistorical)
      clock.start(key, newest.exercise.id, newest.exercise.name, restFor(newest.exercise.id))
    const next = rowsFrom(initialParsed.current, allExercises)
    rowsRef.current = next
    setRows(next)
    const noteOrder = initialParsed.current.exercises.map(item => item.exercise.id)
    setData(current => ({
      ...current,
      draft: {
        ...current.draft!,
        entryMode: 'notes',
        note,
        rows: next,
        order: [...new Set([...noteOrder, ...current.draft!.order])],
        updatedAt: new Date().toISOString(),
      },
    }))
  }
  const switchEntry = (mode: 'notes' | 'sets') => {
    if (mode === entryMode) return
    if (entryMode === 'notes' && read(notesText).issues.length) {
      setError('Fix the incomplete sets in your notes before switching to set entry.')
      return
    }
    const note =
      mode === 'sets'
        ? notesText
        : stored && savedRows.current === rowsRef.current
          ? stored.rawNote
          : toNote(rowsRef.current)
    setNotesText(note)
    initialParsed.current = read(note)
    setEntryMode(mode)
    setPreferredEntry(mode)
    setData(current => ({
      ...current,
      draft: { ...current.draft!, entryMode: mode, note, rows: rowsRef.current, updatedAt: new Date().toISOString() },
    }))
  }

  // Commit draft fields and completed sets together. Field editing never starts rest.
  const commit = (next: Record<string, WorkoutRow[]>, extra: Partial<Draft> = {}) => {
    const onlyDetails = stored && (entryMode === 'notes' ? notesText === stored.rawNote : savedRows.current === next)
    rowsRef.current = next
    setRows(next)
    setError('')
    if (onlyDetails) {
      const variation = extra.variationId ? routine.variations.find(v => v.id === extra.variationId) : undefined
      const place = (id: string) => {
        const at = extra.order?.indexOf(id) ?? 0
        return at < 0 ? Infinity : at
      }
      // Built from the newest saved copy: sets saved a moment ago in the same tap are not in `stored` yet.
      const withDetails = (session: Session): Session => {
        const sorted = extra.order
          ? [...session.exercises]
              .sort((a, b) =>
                place(a.exerciseId) === place(b.exerciseId) ? 0 : place(a.exerciseId) - place(b.exerciseId),
              )
              .map((entry, index) => ({ ...entry, position: index + 1 }))
          : session.exercises
        return {
          ...session,
          date: extra.date ?? draft.date,
          savedAt: new Date().toISOString(),
          exercises: sorted,
          actualExerciseOrder: extra.order ? sorted.map(entry => entry.exerciseId) : session.actualExerciseOrder,
          ...(variation
            ? { variationId: variation.id, variationName: variation.name, orderKind: 'variation' as const }
            : {}),
        }
      }
      savedRows.current = next
      setData(current => ({
        ...current,
        draft: { ...current.draft!, ...extra, rows: next, updatedAt: new Date().toISOString() },
        sessions: current.sessions.map(s => (s.id === stored.id ? withDetails(s) : s)),
      }))
      return
    }
    const ordered = extra.order
      ? [...exercises].sort((a, b) => extra.order!.indexOf(a.id) - extra.order!.indexOf(b.id))
      : exercises
    const entries = ordered
      .flatMap(exercise => {
        const saved = stored?.exercises.find(entry => entry.exerciseId === exercise.id)?.sets ?? []
        const sets = (next[exercise.id] ?? []).flatMap(row => {
          if (!row.completed) return []
          // While a saved set is being retyped it is briefly blank or wrong; keep what was saved until it is right.
          if (!validRow(row)) return saved.filter(set => set.id === row.id)
          return [
            {
              id: row.id,
              weight: Number(row.weight),
              reps: Number(row.reps),
              bodyweight: exercise.bodyweight,
              effort: row.effort,
            },
          ]
        })
        return sets.length
          ? [
              {
                exerciseId: exercise.id,
                exerciseName: exercise.name,
                position: 0,
                sets,
                comment: initialParsed.current.exercises.find(item => item.exercise.id === exercise.id)?.comment,
              },
            ]
          : []
      })
      .map((entry, index) => ({ ...entry, position: index + 1 }))
    const note =
      entryMode === 'notes' && !Object.values(next).some(list => list.some(row => !row.completed && row.reps))
        ? notesText
        : [
            initialParsed.current.sessionComment,
            ...entries.map(
              entry =>
                `${entry.exerciseName}\n${entry.sets.map(set => writeSet(set.weight, set.reps, set.bodyweight)).join(' ')}${entry.comment ? `\n${entry.comment}` : ''}`,
            ),
          ]
            .filter(Boolean)
            .join('\n\n')
    const variation = routine.variations.find(v => v.id === (extra.variationId ?? draft.variationId))
    const session: Session = {
      durationSeconds: stored?.durationSeconds,
      id: sessionId.current,
      date: extra.date ?? draft.date,
      savedAt: new Date().toISOString(),
      routineId: routine.id,
      routineName: routine.name,
      variationId: variation?.id,
      variationName: variation?.name,
      orderKind: variation ? 'variation' : 'one-off',
      actualExerciseOrder: entries.map(e => e.exerciseId),
      exercises: entries,
      comment: initialParsed.current.sessionComment,
      rawNote: note,
    }
    // Notes with unread lines stay in the draft; saving them would drop those sets from the stored workout.
    const unread = entryMode === 'notes' && initialParsed.current.issues.length > 0
    if (!unread) savedRows.current = next
    // Emptying a past workout never deletes it: that takes the Delete button, which asks first.
    const keepPast = draft.isHistorical && !entries.length
    const removed = !unread && !keepPast && !entries.length && data.sessions.some(s => s.id === sessionId.current)
    setData(current => ({
      ...current,
      ...(removed ? { deleted: recordDeletions(current, [sessionId.current]) } : {}),
      draft: {
        ...current.draft!,
        ...extra,
        rows: next,
        note,
        editingSessionId: sessionId.current,
        updatedAt: new Date().toISOString(),
      },
      sessions:
        unread || keepPast
          ? current.sessions
          : entries.length
            ? [...current.sessions.filter(s => s.id !== sessionId.current), session]
            : current.sessions.filter(s => s.id !== sessionId.current),
    }))
  }
  const updateRow = (id: string, rowId: string, patch: Partial<WorkoutRow>) =>
    commit({
      ...rowsRef.current,
      [id]: rowsRef.current[id].map(row => (row.id === rowId ? { ...row, ...patch } : row)),
    })
  const completeRow = (exerciseId: string, typedRow: WorkoutRow, last?: SetEntry) => {
    // The faint numbers are last time's. Checking the set accepts whichever of them were left showing.
    const row = typedRow.completed
      ? typedRow
      : {
          ...typedRow,
          weight: typedRow.weight || String(last?.weight ?? ''),
          reps: typedRow.reps || String(last?.reps ?? ''),
        }
    if (!row.completed && !validRow(row)) {
      setRowError(row.id)
      const field = !row.weight || !(Number(row.weight) >= 0 && Number(row.weight) <= 2000) ? 'weight' : 'reps'
      document.getElementById(`${row.id}-${field}`)?.focus()
      return
    }
    setRowError('')
    updateRow(exerciseId, row.id, { weight: row.weight, reps: row.reps, completed: !row.completed })
    tap()
    setLastExerciseId(exerciseId)
    if (!row.completed && !draft.isHistorical) {
      clock.start(key, exerciseId, exercises.find(e => e.id === exerciseId)!.name, restFor(exerciseId))
    }
  }
  const checked = () =>
    Object.values(rowsRef.current)
      .flat()
      .filter(row => row.completed).length
  const typed = () =>
    Object.values(rowsRef.current)
      .flat()
      .filter(row => !row.completed && validRow(row) && row.reps)
  const finish = (leaveUnchecked = false) => {
    if (!checked() && !typed().length) return
    if (entryMode === 'notes' && read(notesText).issues.length) {
      setError('Fix the incomplete sets in your notes before finishing. Your draft is saved.')
      return
    }
    // Closing an old session without changing its sets keeps the order it was saved with.
    const keepOrder = Boolean(
      draft.isHistorical &&
      stored &&
      (entryMode === 'notes' ? notesText === stored.rawNote : savedRows.current === rowsRef.current),
    )
    if (
      Object.values(rowsRef.current)
        .flat()
        .some(row => row.completed && !validRow(row))
    ) {
      setError('Fix the highlighted sets before finishing: 0–2,000 lb and 1–100 whole reps.')
      return
    }
    // A weight with no reps (or the reverse) was started and forgotten.
    const half = exercises
      .flatMap(exercise => (rowsRef.current[exercise.id] ?? []).map(row => ({ exercise, row })))
      .find(
        ({ exercise, row }) =>
          !row.completed && !validRow(row) && (row.reps || (exercise.bodyweight ? Number(row.weight) : row.weight)),
      )
    if (!leaveUnchecked && half) {
      setError(
        `${half.exercise.name} has a set with only ${half.row.reps ? 'reps' : 'a weight'}. Finish it or delete it.`,
      )
      if (entryMode === 'sets') document.getElementById(`${half.row.id}-${half.row.reps ? 'weight' : 'reps'}`)?.focus()
      return
    }
    if (!leaveUnchecked && typed().length) {
      setUnchecked(typed().length)
      return
    }
    commit(rowsRef.current)
    const ids = exercises.filter(e => rowsRef.current[e.id]?.some(row => row.completed)).map(e => e.id)
    const exact = routine.variations.find(
      v => !v.archived && v.exerciseIds.filter(id => ids.includes(id)).join('|') === ids.join('|'),
    )
    setData(current => ({
      ...current,
      sessions: keepOrder
        ? current.sessions
        : current.sessions.map(s =>
            s.id === sessionId.current
              ? {
                  ...s,
                  variationId: exact?.id,
                  variationName: exact?.name,
                  orderKind: exact ? 'variation' : 'one-off',
                }
              : s,
          ),
      draft: undefined,
      drafts: current.drafts?.filter(d => workoutKey(d) !== key),
    }))
    if (clock.timer?.workoutKey === key) clock.cancel()
    onFinish(sessionId.current, Boolean(draft.isHistorical))
  }
  const finishUnchecked = (count: boolean) => {
    setUnchecked(0)
    if (count)
      commit(
        Object.fromEntries(
          Object.entries(rowsRef.current).map(([id, list]) => [
            id,
            list.map(row => (row.reps && validRow(row) ? { ...row, completed: true } : row)),
          ]),
        ),
      )
    finish(true)
  }
  const addExercise = (name: string) => {
    if (!name.trim()) return
    const { routine: changed, id } = withExercise(routine, name)
    const added = { ...rowsRef.current, [id]: rowsRef.current[id]?.length ? rowsRef.current[id] : [blank()] }
    rowsRef.current = added
    setRows(added)
    setData(current => ({
      ...current,
      routines: current.routines.map(r => (r.id === routine.id ? changed : r)),
      draft: { ...current.draft!, order: [...new Set([...current.draft!.order, id])], rows: added },
    }))
  }
  // A line that named an unknown exercise can be read once that exercise is added.
  const active = routine.exercises.filter(item => !item.archived).length
  const exerciseCount = useRef(active)
  useEffect(() => {
    if (exerciseCount.current === active) return
    exerciseCount.current = active
    if (entryMode === 'notes') changeNotes(notesText, false)
  }, [active])
  const addRead = (note: string) => {
    if (entryMode === 'notes') changeNotes(addToNote(notesText, note, allExercises), false)
    else {
      const next = { ...rowsRef.current }
      for (const item of parseWorkoutNote(note, exercises).exercises) {
        const list = (next[item.exercise.id] ?? []).filter(row => row.completed || row.reps)
        next[item.exercise.id] = [
          ...list,
          ...item.sets.map(set => ({
            id: set.id,
            weight: String(set.weight),
            reps: String(set.reps),
            completed: true,
          })),
        ]
      }
      commit(next)
    }
    tap('success')
    toast('Sets added')
  }
  const rest = exercises.find(e => e.id === lastExerciseId) ?? exercises[0]
  const durations = (id: string) =>
    [...new Set([30, 60, 90, 120, 150, 180, 240, 300, restFor(id)])].sort((a, b) => a - b)
  const setRest = (id: string, seconds: number) =>
    setData(current => ({ ...current, restSeconds: { ...current.restSeconds, [id]: seconds } }))
  const issues = entryMode === 'notes' ? initialParsed.current.issues : []
  const newName = (issue: (typeof issues)[number]) =>
    issue.kind === 'unrecognized'
      ? issue.text.match(/^[a-z][a-z .'’-]*[a-z]/i)?.[0].replace(/\s+(?:for|at|with|x)$/i, '')
      : undefined
  const writtenSets = (sets: SetEntry[]) =>
    sets.map(set => (set.bodyweight && !set.weight ? `${set.reps}` : `${set.weight}×${set.reps}`)).join('  ')
  const lastTime = exercises.flatMap(exercise => {
    const sets = previous(exercise.id)?.exercises.find(entry => entry.exerciseId === exercise.id)?.sets
    return sets?.length ? [{ name: exercise.name, sets: writtenSets(sets) }] : []
  })
  const example = exercises[0]?.name ?? 'Shoulder Press'
  const reader = !draft.isHistorical && exercises.length > 0 && (
    <section className="panel reader-panel">
      <WorkoutReader exercises={exercises} onApply={addRead} demo={demo} />
    </section>
  )
  return (
    <div className="page training-page">
      <div className="training-top">
        <button className="back-button" onClick={onBack} aria-label="Back">
          <ArrowLeft />
        </button>
        <div className="training-title">
          <h1>{routine.name}</h1>
          <span className="save-status" role="status">
            {draft.isHistorical ? `${longDate(draft.date)}. ` : ''}
            {draft.isHistorical && stored && entryMode === 'notes' && notesText !== stored.rawNote
              ? 'Tap Save to keep your changes'
              : saveStatus}
          </span>
        </div>
        <button
          className="primary-button"
          aria-label={draft.isHistorical ? 'Save workout' : 'Finish workout'}
          disabled={!checked() && !typed().length}
          onClick={() => finish()}
        >
          {draft.isHistorical ? 'Save' : 'Finish'}
        </button>
      </div>
      <div className="training-bar">
        <div className="entry-switch segmented" role="group" aria-label="How to log">
          <button
            className={entryMode === 'notes' ? 'active' : ''}
            aria-pressed={entryMode === 'notes'}
            onClick={() => switchEntry('notes')}
          >
            Notes
          </button>
          <button
            className={entryMode === 'sets' ? 'active' : ''}
            aria-pressed={entryMode === 'sets'}
            onClick={() => switchEntry('sets')}
          >
            Set entry
          </button>
        </div>
        {!clock.timer && !draft.isHistorical && rest && (
          <button
            className="secondary-button rest-start"
            onClick={() => clock.start(key, rest.id, rest.name, restFor(rest.id))}
          >
            <ClockCountdown /> Rest {formatClock(restFor(rest.id))}
          </button>
        )}
      </div>
      {!draft.isHistorical && draft.date !== today() && (
        <p className="date-note" role="status">
          This will be saved under {longDate(draft.date)}.
          <button className="text-link" onClick={() => commit(rowsRef.current, { date: today() })}>
            Use today
          </button>
        </p>
      )}
      {entryMode === 'notes' && reader}
      <details className="training-options">
        <summary>
          <SlidersHorizontal /> Date, order and rest times
        </summary>
        <div>
          <label>
            Date
            <input
              aria-label="Workout date"
              type="date"
              required
              value={draft.date}
              max={today()}
              onChange={event => {
                if (event.target.value && event.target.value <= today())
                  commit(rowsRef.current, { date: event.target.value })
              }}
            />
          </label>
          {routine.variations.filter(v => !v.archived).length > 1 && (
            <label>
              Order
              <select
                aria-label="Workout order"
                value={draft.variationId ?? ''}
                onChange={event => {
                  const variation = routine.variations.find(v => v.id === event.target.value)
                  if (variation) commit(rowsRef.current, { variationId: variation.id, order: variation.exerciseIds })
                }}
              >
                {routine.variations
                  .filter(v => !v.archived)
                  .map(v => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <button className="text-link" onClick={() => void clock.enableAlerts()}>
            {clock.alerts ? 'Turn off rest alerts' : 'Turn on rest alerts'}
          </button>
          <h2>Rest after each set</h2>
          {exercises.map(e => (
            <label key={e.id}>
              {e.name}
              <select
                aria-label={`Rest for ${e.name}`}
                value={restFor(e.id)}
                onChange={event => setRest(e.id, Number(event.target.value))}
              >
                {durations(e.id).map(n => (
                  <option key={n} value={n}>
                    {formatClock(n)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </details>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {entryMode === 'notes' && (
        <section className="workout-notes panel">
          <label htmlFor="workout-notes">Workout notes</label>
          <p>Weight x reps under each exercise, like {example} 70x8 70x7.</p>
          {lastTime.length > 0 && (
            <details className="last-time">
              <summary>Show last time</summary>
              {lastTime.map(({ name, sets }) => (
                <p key={name}>
                  {name} <b>{sets}</b>
                </p>
              ))}
            </details>
          )}
          <textarea
            id="workout-notes"
            spellCheck={false}
            autoCapitalize="words"
            value={notesText}
            onChange={event => changeNotes(event.target.value)}
          />
          {issues.map((issue, index) => {
            const name = newName(issue)
            return (
              <div className="form-error note-issue" key={`${issue.line}-${index}`}>
                <strong>
                  Line {issue.line}: {issue.text}
                </strong>
                <br />
                {issue.message}
                {name && (
                  <button className="secondary-button" onClick={() => addExercise(name)}>
                    <Plus /> Add {name}
                  </button>
                )}
              </div>
            )
          })}
          <footer>
            <span>{completed ? `${plural(completed, 'set')} logged` : 'Nothing logged yet'}</span>
            <button
              className="text-link"
              disabled={!completed}
              onClick={() => {
                if (issues.length) {
                  setError('Fix the incomplete sets before saving. Your draft is saved.')
                  return
                }
                commit(rowsRef.current)
                toast('Notes saved')
              }}
            >
              Save notes
            </button>
          </footer>
        </section>
      )}
      {entryMode === 'sets' && (
        <div className="exercise-stack">
          {exercises.map(exercise => {
            const list = rows[exercise.id] ?? [blank(exercise.bodyweight ? '0' : '')]
            const prior = previous(exercise.id)
            const priorSets = prior?.exercises.find(e => e.exerciseId === exercise.id)?.sets
            const entered = list.filter(row => row.completed || row.reps || Number(row.weight))
            return (
              <section key={exercise.id} className="exercise-log panel" aria-label={exercise.name}>
                <header>
                  <h2>{exercise.name}</h2>
                  <p>
                    {priorSets ? (
                      <>
                        Last time <b>{writtenSets(priorSets)}</b>
                      </>
                    ) : exercise.bodyweight ? (
                      'Bodyweight. Enter any added weight.'
                    ) : (
                      'No earlier sets'
                    )}
                  </p>
                </header>
                <div className="log-set-head">
                  <span>Set</span>
                  <span>{exercise.bodyweight ? 'Added lb' : 'Pounds'}</span>
                  <span>Reps</span>
                  <span className="sr-only">Done</span>
                  <span />
                </div>
                {list.map((row, index) => {
                  const wrong = row.completed && !validRow(row)
                  return (
                    <Fragment key={row.id}>
                      <div className={`log-set-row ${row.completed ? 'is-complete' : ''} ${wrong ? 'is-wrong' : ''}`}>
                        <span>{index + 1}</span>
                        <input
                          id={`${row.id}-weight`}
                          aria-label={`${exercise.name} set ${index + 1} weight`}
                          aria-invalid={wrong || rowError === row.id}
                          enterKeyHint="next"
                          onKeyDown={event => {
                            if (event.key === 'Enter') document.getElementById(`${row.id}-reps`)?.focus()
                          }}
                          inputMode="decimal"
                          type="number"
                          min="0"
                          max="2000"
                          step="0.5"
                          placeholder={String(priorSets?.[index]?.weight ?? '—')}
                          value={row.weight}
                          onFocus={event => event.target.select()}
                          onChange={e => updateRow(exercise.id, row.id, { weight: e.target.value })}
                        />
                        <input
                          id={`${row.id}-reps`}
                          aria-label={`${exercise.name} set ${index + 1} reps`}
                          aria-invalid={wrong || rowError === row.id}
                          enterKeyHint="done"
                          onKeyDown={event => {
                            if (event.key === 'Enter' && !row.completed)
                              completeRow(exercise.id, row, priorSets?.[index])
                          }}
                          inputMode="numeric"
                          type="number"
                          min="1"
                          max="100"
                          placeholder={String(priorSets?.[index]?.reps ?? '—')}
                          value={row.reps}
                          onFocus={event => event.target.select()}
                          onChange={e => updateRow(exercise.id, row.id, { reps: e.target.value })}
                        />
                        <button
                          className="set-check"
                          aria-label={`${row.completed ? 'Undo' : 'Complete'} ${exercise.name} set ${index + 1}`}
                          aria-pressed={row.completed}
                          onClick={() => completeRow(exercise.id, row, priorSets?.[index])}
                        >
                          {row.completed ? <Check weight="bold" /> : <span />}
                        </button>
                        <button
                          className="delete-set"
                          aria-label={`Delete ${exercise.name} set ${index + 1}`}
                          onClick={() =>
                            commit({ ...rowsRef.current, [exercise.id]: list.filter(r => r.id !== row.id) })
                          }
                        >
                          <Trash />
                        </button>
                      </div>
                      {rowError === row.id && (
                        <p className="row-error" role="alert">
                          Enter a weight up to 2,000 lb and 1–100 whole reps.
                        </p>
                      )}
                    </Fragment>
                  )
                })}
                <footer>
                  <button
                    className="secondary-button"
                    onClick={() => {
                      const last = list.at(-1)
                      commit({
                        ...rowsRef.current,
                        [exercise.id]: [
                          ...list,
                          blank(last?.weight ?? (exercise.bodyweight ? '0' : ''), last?.reps ?? ''),
                        ],
                      })
                    }}
                  >
                    <Plus /> Add set
                  </button>
                  {priorSets && entered.length < priorSets.length && (
                    <button
                      className="text-link"
                      onClick={() =>
                        commit({
                          ...rowsRef.current,
                          [exercise.id]: [
                            ...entered,
                            ...priorSets.slice(entered.length).map(s => blank(String(s.weight), String(s.reps))),
                          ],
                        })
                      }
                    >
                      Fill in last time
                    </button>
                  )}
                </footer>
              </section>
            )
          })}
          <form
            className="add-exercise"
            onSubmit={event => {
              event.preventDefault()
              addExercise(newExercise)
              setNewExercise('')
            }}
          >
            <input
              aria-label="New exercise name"
              placeholder="Add an exercise"
              value={newExercise}
              onChange={e => setNewExercise(e.target.value)}
            />
            <button className="secondary-button" disabled={!newExercise.trim()}>
              <Plus /> Add
            </button>
          </form>
        </div>
      )}
      {entryMode === 'sets' && reader}
      {onDiscard && (
        <button className="danger-text discard-workout" onClick={() => setDiscarding(true)}>
          <Trash /> {draft.isHistorical ? 'Delete this workout' : 'Discard workout'}
        </button>
      )}
      <AnimatePresence>
        {discarding && (
          <ConfirmSheet
            key="discard"
            title={draft.isHistorical ? 'Delete this workout?' : 'Discard this workout?'}
            text={
              completed
                ? `${plural(completed, 'set')} will be removed. This can’t be undone.`
                : 'Nothing has been logged yet.'
            }
            cancel="Keep it"
            action={draft.isHistorical ? 'Delete' : 'Discard'}
            onConfirm={() => {
              if (clock.timer?.workoutKey === key) clock.cancel()
              onDiscard?.()
            }}
            onClose={() => setDiscarding(false)}
          />
        )}
        {unchecked > 0 && (
          <ConfirmSheet
            key="unchecked"
            danger={false}
            title={`Count ${plural(unchecked, 'unchecked set')}?`}
            text="You typed the weight and reps but didn’t check them off."
            cancel="Leave out"
            action="Count them"
            onConfirm={() => finishUnchecked(true)}
            onCancel={() => (completed ? finishUnchecked(false) : setUnchecked(0))}
            onClose={() => setUnchecked(0)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

export function RestTimerBar({ clock, onOpen }: { clock: WorkoutClock; onOpen: () => void }) {
  const timer = clock.timer
  if (!timer) return null
  return (
    <section className={`rest-dock ${timer.remaining === 0 ? 'complete' : ''}`} aria-label="Rest timer">
      <button className="rest-label" onClick={onOpen}>
        <ClockCountdown />
        <span>
          {timer.remaining === 0 ? 'Ready for your next set' : timer.running ? timer.name : 'Rest paused'}
          <strong role="timer">{formatClock(timer.remaining)}</strong>
        </span>
      </button>
      <div className="rest-actions">
        <button aria-label="Subtract 15 seconds" onClick={() => clock.adjust(-15)}>
          −15
        </button>
        {timer.remaining > 0 && (
          <button aria-label={timer.running ? 'Pause timer' : 'Resume timer'} onClick={clock.toggle}>
            {timer.running ? <Pause /> : <Play />}
          </button>
        )}
        <button aria-label="Add 15 seconds" onClick={() => clock.adjust(15)}>
          +15
        </button>
        <button onClick={clock.cancel}>{timer.remaining === 0 ? 'Next set' : 'Skip'}</button>
      </div>
    </section>
  )
}
