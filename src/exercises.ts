import type { AppData, Draft, Routine } from './types'

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const renameInDraft = (draft: Draft | undefined, oldNames: string[], name: string) => {
  if (!draft) return draft
  const note = draft.note
    .split(/\r?\n/)
    .map(line => {
      for (const oldName of oldNames) {
        if (!oldName.trim()) continue // An empty name would match every line.
        const pattern = new RegExp(`^(\\s*)${escapePattern(oldName)}(?=\\s|:|$)`, 'i')
        if (pattern.test(line)) return line.replace(pattern, `$1${name}`)
      }
      return line
    })
    .join('\n')
  return note === draft.note ? draft : { ...draft, note, updatedAt: new Date().toISOString() }
}

export function renameExerciseForFutureWorkouts(data: AppData, exerciseId: string, name: string): AppData {
  const oldNames = [
    ...new Set(
      data.routines.flatMap(routine =>
        routine.exercises.filter(exercise => exercise.id === exerciseId).map(exercise => exercise.name),
      ),
    ),
  ]
  if (!oldNames.length || oldNames.every(oldName => oldName === name)) return data
  return {
    ...data,
    routines: data.routines.map(routine => ({
      ...routine,
      exercises: routine.exercises.map(exercise => (exercise.id === exerciseId ? { ...exercise, name } : exercise)),
    })),
    draft: renameInDraft(data.draft, oldNames, name),
    drafts: data.drafts?.map(draft => renameInDraft(draft, oldNames, name)!),
  }
}

/** Adds an exercise, or brings back the archived one with that name so its history stays in one place. */
export function withExercise(routine: Routine, typed: string, bodyweight = false): { routine: Routine; id: string } {
  const name = typed.trim()
  const known = routine.exercises.find(item => item.name.toLowerCase() === name.toLowerCase())
  if (known && !known.archived) return { routine, id: known.id }
  const id = known?.id ?? crypto.randomUUID()
  return {
    id,
    routine: {
      ...routine,
      exercises: known
        ? routine.exercises.map(item => (item.id === id ? { ...item, archived: false } : item))
        : [...routine.exercises, { id, name, aliases: [], bodyweight }],
      variations: routine.variations.map(item => ({ ...item, exerciseIds: [...new Set([...item.exerciseIds, id])] })),
    },
  }
}
