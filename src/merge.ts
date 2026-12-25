import type { AppData, Draft, Exercise, Routine, Session, Variation } from './types'

/** The parts of the log without their own edit time, as they were when this device last matched the account. */
export type SyncFields = Pick<AppData, 'routines' | 'restSeconds' | 'nextRoutineId' | 'draft' | 'drafts'>
/** A routine can have a live workout and an old session open for editing at once. */
const draftKey = (draft: Draft) => `${draft.routineId} ${draft.editingSessionId ?? ''}`
export const syncFields = ({ routines, restSeconds, nextRoutineId, draft, drafts }: AppData): SyncFields => ({ routines, restSeconds, nextRoutineId, draft, drafts })

const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, canonical(item)]))
    : value
/** Compares content only: the database does not keep the order of object keys. */
export const sameContent = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
const time = (value?: string) => Date.parse(value ?? '') || 0

/** Takes whichever side changed since `base`. When both did, `both` decides; an item is only removed if the other side left it alone. */
function mergeList<T>(local: T[], remote: T[], base: T[], key: (item: T) => string, both: (local: T, remote: T, base?: T) => T): T[] {
  const find = (list: T[], id: string) => list.find(item => key(item) === id)
  const reordered = !sameContent(local.map(key), base.map(key))
  const ids = [...new Set((reordered ? [...local, ...remote] : [...remote, ...local]).map(key))]
  return ids.flatMap(id => {
    const mine = find(local, id), theirs = find(remote, id), before = find(base, id)
    if (mine === undefined || theirs === undefined) {
      const only = (mine ?? theirs) as T
      return before !== undefined && sameContent(only, before) ? [] : [only]
    }
    if (sameContent(mine, theirs) || (before !== undefined && sameContent(theirs, before))) return [mine]
    return before !== undefined && sameContent(mine, before) ? [theirs] : [both(mine, theirs, before)]
  })
}
const byId = (item: { id: string }) => item.id
const mergeVariation = (local: Variation, remote: Variation, base?: Variation): Variation => ({ ...local, exerciseIds: mergeList(local.exerciseIds, remote.exerciseIds, base?.exerciseIds ?? [], id => id, id => id) })
const mergeRoutine = (local: Routine, remote: Routine, base?: Routine): Routine => ({
  ...local,
  exercises: mergeList<Exercise>(local.exercises, remote.exercises, base?.exercises ?? [], byId, mine => mine),
  variations: mergeList(local.variations, remote.variations, base?.variations ?? [], byId, mergeVariation),
})

function mergeSessions(local: Session[], remote: Session[], deleted: Record<string, string>) {
  const mine = new Map(local.map(session => [session.id, session]))
  const known = new Set(remote.map(byId))
  return [
    ...remote.map(theirs => { const own = mine.get(theirs.id); return own && time(own.savedAt) >= time(theirs.savedAt) ? own : theirs }),
    ...local.filter(session => !known.has(session.id)),
  ].filter(session => !(session.id in deleted) || time(session.savedAt) > time(deleted[session.id]))
}

/**
 * Combines two copies of one person's log. Every session on either side is kept, the newest edit winning,
 * unless its deletion was recorded after that edit. `local` wins other conflicts.
 */
export function mergeData(local: AppData, remote: AppData, base?: SyncFields): AppData {
  const deleted = { ...remote.deleted }
  for (const [id, at] of Object.entries(local.deleted ?? {})) if (time(at) >= time(deleted[id])) deleted[id] = at
  const drafts = (data: Partial<SyncFields> = {}) => [data.draft, ...(data.drafts ?? [])].filter((draft): draft is Draft => Boolean(draft))
  const mergedDrafts = mergeList(drafts(local), drafts(remote), drafts(base), draftKey, (mine, theirs) => time(theirs.updatedAt) > time(mine.updatedAt) ? theirs : mine)
  // The workout open on this device stays the open one.
  const open = local.draft ?? (base?.draft ? undefined : remote.draft)
  const draft = open && mergedDrafts.find(item => draftKey(item) === draftKey(open))
  const parked = mergedDrafts.filter(item => item !== draft)
  const rest = mergeList(Object.entries(local.restSeconds ?? {}), Object.entries(remote.restSeconds ?? {}), Object.entries(base?.restSeconds ?? {}), ([id]) => id, mine => mine)
  return {
    ...local,
    routines: mergeList(local.routines, remote.routines, base?.routines ?? [], byId, mergeRoutine),
    sessions: mergeSessions(local.sessions, remote.sessions, deleted),
    draft,
    drafts: parked.length || local.drafts || remote.drafts ? parked : undefined,
    restSeconds: rest.length || local.restSeconds || remote.restSeconds ? Object.fromEntries(rest) : undefined,
    nextRoutineId: base && local.nextRoutineId === base.nextRoutineId ? remote.nextRoutineId : local.nextRoutineId,
    ...(Object.keys(deleted).length ? { deleted } : {}),
  }
}

/** Records deletions, so another device's copy does not bring these sessions back. */
export function recordDeletions(data: AppData, ids: string[]): Record<string, string> {
  const at = Math.max(Date.now(), ...data.sessions.filter(session => ids.includes(session.id)).map(session => time(session.savedAt)))
  return { ...data.deleted, ...Object.fromEntries(ids.map(id => [id, new Date(at).toISOString()])) }
}
