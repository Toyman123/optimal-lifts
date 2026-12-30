import { useState, type Dispatch, type SetStateAction } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  DotsThree,
  NotePencil,
  Plus,
  Repeat,
} from '@phosphor-icons/react'
import { liveDraft } from './drafts'
import { renameExerciseForFutureWorkouts, withExercise } from './exercises'
import { PageHeader, plural, Pressable, Sheet, uid } from './ui'
import type { AppData, Routine } from './types'

type SetData = Dispatch<SetStateAction<AppData>>
const swap = <T,>(list: T[], a: number, b: number) => {
  const next = [...list]
  ;[next[a], next[b]] = [next[b], next[a]]
  return next
}

/** Keeps what is typed until the field is left, so clearing a name to retype it never saves a blank one. */
function NameField({
  value,
  label,
  onSave,
  id,
}: {
  value: string
  label: string
  onSave: (name: string) => void
  id?: string
}) {
  const [text, setText] = useState(value)
  const save = () => {
    const name = text.trim()
    if (name && name !== value) onSave(name)
    setText(name || value)
  }
  return (
    <input
      id={id}
      aria-label={label}
      value={text}
      onChange={event => setText(event.target.value)}
      onBlur={save}
      onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

export function Workouts({
  data,
  setData,
  startWorkout,
  toast,
}: {
  data: AppData
  setData: SetData
  startWorkout: (id: string) => void
  toast: (message: string) => void
}) {
  const [editingId, setEditingId] = useState<string>()
  const [newName, setNewName] = useState('')
  const editing = data.routines.find(routine => routine.id === editingId)
  const active = data.routines.filter(routine => !routine.archived)
  const archived = data.routines.filter(routine => routine.archived)
  const isLive = (id: string) => Boolean(liveDraft(data, id))
  const add = () => {
    const name = newName.trim()
    if (!name) return
    const routine: Routine = {
      id: uid(),
      name,
      exercises: [],
      variations: [{ id: uid(), name: 'Standard order', exerciseIds: [] }],
    }
    setData(current => ({ ...current, routines: [...current.routines, routine] }))
    setNewName('')
    setEditingId(routine.id)
  }
  const move = (id: string, by: number) =>
    setData(current => {
      const shown = current.routines.filter(routine => !routine.archived),
        other = shown[shown.findIndex(routine => routine.id === id) + by]
      return other
        ? {
            ...current,
            routines: swap(
              current.routines,
              current.routines.findIndex(item => item.id === id),
              current.routines.indexOf(other),
            ),
          }
        : current
    })
  return (
    <div className="page workouts-page">
      <PageHeader title="Workouts" />
      <div className="routine-list">
        {active.map((routine, index) => (
          <motion.article layout="position" key={routine.id} className="routine-row">
            <Pressable
              className="routine-open"
              onClick={() => startWorkout(routine.id)}
              ariaLabel={(isLive(routine.id) ? 'Continue ' : 'Start ') + routine.name}
            >
              <span className="routine-name">
                {routine.name}
                <small>{plural(routine.exercises.filter(item => !item.archived).length, 'exercise')}</small>
              </span>
              {isLive(routine.id) ? (
                <span className="routine-status">In progress</span>
              ) : data.nextRoutineId === routine.id ? (
                <span className="routine-status">Up next</span>
              ) : null}
              <span className="routine-arrow">
                <ArrowUpRight size={24} />
              </span>
            </Pressable>
            <details
              className="routine-menu"
              name="routine-actions"
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  event.currentTarget.open = false
                  event.currentTarget.querySelector('summary')?.focus()
                }
              }}
            >
              <summary aria-label={`Options for ${routine.name}`}>
                <DotsThree size={23} weight="bold" />
              </summary>
              <div
                onClick={event => {
                  event.currentTarget.closest('details')!.open = false
                }}
              >
                <button onClick={() => setEditingId(routine.id)}>
                  <NotePencil /> Edit exercises
                </button>
                <button onClick={() => setData(current => ({ ...current, nextRoutineId: routine.id }))}>
                  <Check /> Set as next
                </button>
                <button disabled={!index} onClick={() => move(routine.id, -1)}>
                  <ArrowUp /> Move up
                </button>
                <button disabled={index === active.length - 1} onClick={() => move(routine.id, 1)}>
                  <ArrowDown /> Move down
                </button>
              </div>
            </details>
          </motion.article>
        ))}
      </div>
      <details className="add-routine-drawer">
        <summary>
          <Plus size={18} /> New workout
        </summary>
        <form
          className="inline-create"
          onSubmit={event => {
            event.preventDefault()
            add()
          }}
        >
          <label htmlFor="routine-name">Workout name</label>
          <div>
            <input
              id="routine-name"
              value={newName}
              onChange={event => setNewName(event.target.value)}
              placeholder="Upper, Full body, Arms"
            />
            <Pressable type="submit" className="primary-button" disabled={!newName.trim()}>
              <Plus /> Add
            </Pressable>
          </div>
        </form>
      </details>
      {archived.length > 0 && (
        <details className="archive-drawer">
          <summary>
            <Archive /> Archived workouts <span>{archived.length}</span>
          </summary>
          {archived.map(routine => (
            <button
              key={routine.id}
              onClick={() =>
                setData(current => ({
                  ...current,
                  routines: current.routines.map(item =>
                    item.id === routine.id ? { ...item, archived: false } : item,
                  ),
                }))
              }
            >
              {routine.name}
              <span>
                <Repeat /> Restore
              </span>
            </button>
          ))}
        </details>
      )}
      <AnimatePresence>
        {editing && (
          <RoutineEditor
            key={editing.id}
            routine={editing}
            onClose={() => setEditingId(undefined)}
            setData={setData}
            toast={toast}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

function RoutineEditor({
  routine,
  onClose,
  setData,
  toast,
}: {
  routine: Routine
  onClose: () => void
  setData: SetData
  toast: (message: string) => void
}) {
  const [name, setName] = useState('')
  const [bodyweight, setBodyweight] = useState(false)
  const shown = routine.exercises.filter(item => !item.archived)
  const update = (change: (routine: Routine) => Routine) =>
    setData(current => ({
      ...current,
      routines: current.routines.map(item => (item.id === routine.id ? change(item) : item)),
    }))
  const move = (id: string, by: number) =>
    update(current => {
      const active = current.exercises.filter(item => !item.archived),
        other = active[active.findIndex(item => item.id === id) + by]
      if (!other) return current
      const exercises = swap(
        current.exercises,
        current.exercises.findIndex(item => item.id === id),
        current.exercises.indexOf(other),
      )
      const ids = exercises.filter(item => !item.archived).map(item => item.id)
      return {
        ...current,
        exercises,
        variations: current.variations.map((item, index) => (index ? item : { ...item, exerciseIds: ids })),
      }
    })
  const add = () => {
    if (!name.trim()) return
    update(current => withExercise(current, name, bodyweight).routine)
    setName('')
    setBodyweight(false)
  }
  const archive = (id: string) =>
    update(current => ({
      ...current,
      exercises: current.exercises.map(item => (item.id === id ? { ...item, archived: true } : item)),
      variations: current.variations.map(item => ({
        ...item,
        exerciseIds: item.exerciseIds.filter(other => other !== id),
      })),
    }))
  const variations = routine.variations.filter(item => !item.archived)
  return (
    <Sheet title={`Edit ${routine.name}`} onClose={onClose} wide>
      <div className="field">
        <label htmlFor="edit-routine-name">Workout name</label>
        <NameField
          id="edit-routine-name"
          label="Workout name"
          value={routine.name}
          onSave={value => update(current => ({ ...current, name: value }))}
        />
      </div>
      <div className="editor-section">
        <div className="section-heading small">
          <h3>Exercises</h3>
        </div>
        {!shown.length && <p className="settings-text">No exercises yet. Add your first one below.</p>}
        <div className="exercise-editor-list">
          {shown.map((exercise, index) => (
            <div className="exercise-editor-row" key={exercise.id}>
              <NameField
                label={`Name of exercise ${index + 1}`}
                value={exercise.name}
                onSave={value => {
                  const taken = routine.exercises.some(
                    item => item.id !== exercise.id && item.name.toLowerCase() === value.trim().toLowerCase(),
                  )
                  if (taken) return toast(`${value.trim()} is already in this workout`)
                  setData(current => renameExerciseForFutureWorkouts(current, exercise.id, value))
                }}
              />
              <div>
                <button disabled={!index} onClick={() => move(exercise.id, -1)} aria-label={`Move ${exercise.name} up`}>
                  <ArrowUp />
                </button>
                <button
                  disabled={index === shown.length - 1}
                  onClick={() => move(exercise.id, 1)}
                  aria-label={`Move ${exercise.name} down`}
                >
                  <ArrowDown />
                </button>
                <button onClick={() => archive(exercise.id)} aria-label={`Remove ${exercise.name}`}>
                  <Archive />
                </button>
              </div>
            </div>
          ))}
        </div>
        <form
          className="mini-form"
          onSubmit={event => {
            event.preventDefault()
            add()
          }}
        >
          <input
            value={name}
            onChange={event => setName(event.target.value)}
            placeholder="Add an exercise"
            aria-label="New exercise name"
          />
          <label className="check-label">
            <input type="checkbox" checked={bodyweight} onChange={event => setBodyweight(event.target.checked)} />{' '}
            Bodyweight
          </label>
          <Pressable className="icon-button" type="submit" ariaLabel="Add exercise" disabled={!name.trim()}>
            <Plus />
          </Pressable>
        </form>
      </div>
      {variations.length > 1 && (
        <div className="editor-section">
          <div className="section-heading small">
            <h3>Saved orders</h3>
          </div>
          {variations.map(item => (
            <div className="variation-row" key={item.id}>
              <div>
                <strong>{item.name}</strong>
                <span>
                  {item.exerciseIds
                    .map(id => routine.exercises.find(exercise => exercise.id === id)?.name)
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="sheet-footer">
        <Pressable
          className="danger-text"
          onClick={() => {
            update(current => ({ ...current, archived: true }))
            onClose()
            toast(`${routine.name} archived`)
          }}
        >
          <Archive /> Archive workout
        </Pressable>
        <Pressable className="primary-button" onClick={onClose}>
          <Check /> Done
        </Pressable>
      </div>
    </Sheet>
  )
}
