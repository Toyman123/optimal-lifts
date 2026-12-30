import { createSeedData } from './data'
import { mergeData, sameContent, type SyncFields } from './merge'
import type { AppData, Routine } from './types'

const KEY = 'optimal-lifts:data'
const UPDATED_KEY = 'optimal-lifts:updated-at'
const CLOUD_OWNER_KEY = 'optimal-lifts:cloud-owner'
const DEVICE_KEY = 'optimal-lifts:device-only'
const SYNC_KEY = 'optimal-lifts:last-sync'
const UNSAVED_KEY = 'optimal-lifts:unsaved:'

/** Brings pre-schema-3 routines up to date: adds missing starter items without undoing the user's own order or names. */
function migrateRoutines(saved: Routine[], starters: Routine[]): Routine[] {
  const retired: Record<string, string[]> = { pull: ['cable-row', 'curl'] }
  const sameName = (a: { name: string }, b: { name: string }) => a.name.toLowerCase() === b.name.toLowerCase()
  const starterFor = new Map(
    starters.map(starter => [
      saved.find(item => item.id === starter.id) ??
        saved.find(item => sameName(item, starter) && !starters.some(other => other.id === item.id)),
      starter,
    ]),
  )
  const migrated = saved.map(routine => {
    const starter = starterFor.get(routine)
    if (!starter) return routine
    const old = retired[starter.id] ?? []
    const added = starter.exercises.filter(exercise => !routine.exercises.some(item => item.id === exercise.id))
    return {
      ...routine,
      exercises: [
        ...routine.exercises.map(exercise => (old.includes(exercise.id) ? { ...exercise, archived: true } : exercise)),
        ...added,
      ],
      variations: [
        ...routine.variations.map(variation => {
          const current = starter.variations.find(item => item.id === variation.id || sameName(item, variation))
          return current
            ? {
                ...variation,
                exerciseIds: [
                  ...variation.exerciseIds.filter(id => !old.includes(id)),
                  ...current.exerciseIds.filter(
                    id => !variation.exerciseIds.includes(id) && added.some(item => item.id === id),
                  ),
                ],
              }
            : variation
        }),
        ...starter.variations.filter(
          variation => !routine.variations.some(item => item.id === variation.id || sameName(item, variation)),
        ),
      ],
    }
  })
  return [
    ...migrated,
    ...starters.filter(starter => ![...starterFor].some(([routine, match]) => routine && match === starter)),
  ]
}

const isDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00`))
const localDay = (value?: string) => {
  const given = new Date(value ?? NaN),
    date = Number.isNaN(given.getTime()) ? new Date() : given
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
/** A blank date once reached saved accounts and crashed every screen that sorts by it, so repair it on the way in. */
const withDate = <T extends { date: string }>(item: T, at?: string): T =>
  isDate(item.date) ? item : { ...item, date: localDay(at) }

export function normalizeData(input: unknown): AppData | null {
  try {
    const value = input as Partial<AppData> & { schemaVersion?: number }
    if (Array.isArray(value.routines) && Array.isArray(value.sessions)) {
      const seed = createSeedData()
      // Schema 3 documents belong to the user: loading must not reorder, rename, or drop anything.
      const routines = value.schemaVersion === 3 ? value.routines : migrateRoutines(value.routines, seed.routines)
      // Saved sessions are always returned exactly as stored, and examples are never added to them.
      return {
        schemaVersion: 3,
        sampleDataVersion: 1,
        startingDataVersion: 1,
        routines,
        sessions: value.sessions.map(session => withDate(session, session.savedAt)),
        draft: value.draft && withDate(value.draft, value.draft.updatedAt),
        drafts: value.drafts?.map(draft => withDate(draft, draft.updatedAt)),
        restSeconds: value.restSeconds,
        nextRoutineId: value.nextRoutineId ?? seed.nextRoutineId,
        ...(value.deleted ? { deleted: value.deleted } : {}),
      }
    }
  } catch {
    /* preserve a usable app when storage is malformed */
  }
  return null
}

/** An empty log. Without a saved time, it can never replace newer workouts in the account during sync. */
function startEmpty(): AppData {
  try {
    localStorage.removeItem(UPDATED_KEY)
  } catch {
    /* storage is unavailable */
  }
  return createSeedData()
}

export function loadData(): AppData {
  try {
    const stored = localStorage.getItem(KEY)
    seen = localStorage.getItem(UPDATED_KEY)
    return (stored && normalizeData(JSON.parse(stored))) || startEmpty()
  } catch {
    return startEmpty()
  }
}

/** The stamp on the copy this tab last read or wrote. A different one means another tab has saved since. */
let seen: string | null = null

/** Saves on this device. If another tab saved in between, combines both and returns the result. */
export function saveData(data: AppData): AppData {
  const stamp = localStorage.getItem(UPDATED_KEY)
  let next = data
  if (stamp && stamp !== seen) {
    const other = normalizeData(readJson(KEY))
    const owner = getCloudOwnerId()
    if (other) next = mergeData(data, other, owner ? getSyncBase(owner)?.fields : undefined)
    if (sameContent(next, data)) next = data
  }
  localStorage.setItem(KEY, JSON.stringify(next))
  seen = new Date(Math.max(Date.now(), (Date.parse(stamp ?? '') || 0) + 1)).toISOString()
  localStorage.setItem(UPDATED_KEY, seen)
  return next
}

export const getLocalDataUpdatedAt = () => localStorage.getItem(UPDATED_KEY)
export const getCloudOwnerId = () => localStorage.getItem(CLOUD_OWNER_KEY)
export const setCloudOwnerId = (userId: string) => localStorage.setItem(CLOUD_OWNER_KEY, userId)
export const clearCloudOwnerId = () => localStorage.removeItem(CLOUD_OWNER_KEY)

/** Whether this person chose to keep their log on this device, without an account. */
export const isDeviceOnly = () => localStorage.getItem(DEVICE_KEY) === 'true'
export const setDeviceOnly = (on: boolean) =>
  on ? localStorage.setItem(DEVICE_KEY, 'true') : localStorage.removeItem(DEVICE_KEY)

export function clearData() {
  localStorage.removeItem(KEY)
  localStorage.removeItem(UPDATED_KEY)
}

/** What the account held when this device last matched it, and whether this device has changes since then. */
export type SyncBase = { userId: string; updatedAt: string; fields: SyncFields }
type SyncRecord = { base?: SyncBase; unsaved?: boolean }
const readJson = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null
  } catch {
    return null
  }
}

export function getSyncBase(userId: string) {
  const base = readJson<SyncRecord>(SYNC_KEY)?.base
  return base?.userId === userId ? base : undefined
}
/** True only when this user's copy here is known to be in their account. */
export const isFullySaved = (userId: string) => Boolean(getSyncBase(userId)) && !readJson<SyncRecord>(SYNC_KEY)?.unsaved
export function setSyncBase(base: SyncBase | undefined, unsaved: boolean) {
  try {
    localStorage.setItem(SYNC_KEY, JSON.stringify({ base, unsaved }))
  } catch {
    localStorage.removeItem(SYNC_KEY)
  }
}

/** Unsaved workouts of someone who signed out, kept apart until that same person signs in again. */
export type UnsavedCopy = { data: AppData; updatedAt: string | null; base?: SyncBase }
export const keepUnsaved = (userId: string, copy: UnsavedCopy) =>
  localStorage.setItem(UNSAVED_KEY + userId, JSON.stringify(copy))
export function getUnsaved(userId: string): UnsavedCopy | undefined {
  const copy = readJson<UnsavedCopy>(UNSAVED_KEY + userId)
  const data = copy && normalizeData(copy.data)
  return copy && data ? { ...copy, data } : undefined
}
export const clearUnsaved = (userId: string) => localStorage.removeItem(UNSAVED_KEY + userId)

const ENTRY_KEY = 'optimal-lifts:entry-mode'
/** Opens the next workout the way this person last chose to log. */
export const getPreferredEntry = () => (localStorage.getItem(ENTRY_KEY) === 'sets' ? 'sets' : 'notes')
export const setPreferredEntry = (mode: 'notes' | 'sets') => localStorage.setItem(ENTRY_KEY, mode)
