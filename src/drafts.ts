import { workoutKey } from './useRestTimer'
import { getPreferredEntry } from './storage'
import type { AppData, Draft, Routine } from './types'
import { today } from './ui'

export const allDrafts = (data: AppData) =>
  [data.draft, ...(data.drafts ?? [])].filter((draft): draft is Draft => Boolean(draft))
export const liveDraft = (data: AppData, routineId?: string) =>
  allDrafts(data).find(draft => !draft.isHistorical && (!routineId || draft.routineId === routineId))
export const hasEntries = (draft: Draft) =>
  /\d/.test(draft.note) ||
  Object.values(draft.rows ?? {})
    .flat()
    .some(row => row.completed || row.reps)
/** Whether anything here would be missed: a set, a comment, a changed date, or a workout that is already in the history. */
export const isTouched = (draft: Draft, data: AppData) => {
  if (hasEntries(draft) || data.sessions.some(session => session.id === draft.editingSessionId)) return true
  const names = new Set(data.routines.flatMap(routine => routine.exercises.map(item => item.name.trim().toLowerCase())))
  const typed = draft.note.split('\n').some(line => line.trim() && !names.has(line.trim().toLowerCase()))
  const weights = Object.entries(draft.rows ?? {}).some(([id, rows]) => {
    const bodyweight = data.routines.some(routine => routine.exercises.some(item => item.id === id && item.bodyweight))
    return rows.some(row => (bodyweight ? Number(row.weight) : row.weight))
  })
  const moved = draft.startedAt !== undefined && draft.date !== today(new Date(draft.startedAt))
  return typed || weights || moved
}
/** An old workout opened for fixing is safe to close once its text matches what is saved. */
const isWorthKeeping = (draft: Draft, data: AppData) =>
  draft.isHistorical
    ? data.sessions.find(session => session.id === draft.editingSessionId)?.rawNote !== draft.note
    : isTouched(draft, data)

/** Makes `next` the open draft and keeps every other one that still holds unsaved work. */
export function openDraft(data: AppData, next: Draft | undefined): AppData {
  const others = allDrafts(data).filter(
    draft => (!next || workoutKey(draft) !== workoutKey(next)) && isWorthKeeping(draft, data),
  )
  return { ...data, draft: next, drafts: others }
}

export function newDraft(routine: Routine): Draft {
  const variation = routine.variations.find(item => !item.archived)
  const order = variation?.exerciseIds ?? routine.exercises.filter(item => !item.archived).map(item => item.id)
  const names = order.map(id => routine.exercises.find(item => item.id === id && !item.archived)?.name).filter(Boolean)
  return {
    routineId: routine.id,
    startedAt: Date.now(),
    variationId: variation?.id,
    date: today(),
    note: names.join('\n'),
    entryMode: getPreferredEntry(),
    order,
    updatedAt: new Date().toISOString(),
  }
}

/** The workout after this one in the person's own rotation. */
export function routineAfter(data: AppData, routineId: string) {
  const active = data.routines.filter(routine => !routine.archived || routine.id === routineId)
  return active[(active.findIndex(routine => routine.id === routineId) + 1) % active.length]?.id ?? routineId
}
