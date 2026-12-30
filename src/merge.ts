import { parseWorkoutNote, splitByExercise, writeSet } from './parser'
import type { AppData, Draft, Exercise, Routine, Session, SetEntry, Variation, WorkoutRow } from './types'

/** The parts of the log without their own edit time, as they were when this device last matched the account. */
export type SyncFields = Pick<AppData, 'routines' | 'restSeconds' | 'nextRoutineId' | 'draft' | 'drafts'> & {
  open?: Session[]
}
/** A routine can have a live workout and an old session open for editing at once. */
const draftKey = (draft: Draft) =>
  draft.isHistorical ? `${draft.routineId} ${draft.editingSessionId ?? ''}` : `${draft.routineId} live`
export const syncFields = ({ routines, sessions, restSeconds, nextRoutineId, draft, drafts }: AppData): SyncFields => ({
  routines,
  restSeconds,
  nextRoutineId,
  draft,
  drafts,
  // Sessions still being logged, so two devices adding to one workout can be told apart from one deleting a set.
  open: sessions.filter(session => [draft, ...(drafts ?? [])].some(item => item?.editingSessionId === session.id)),
})

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, item]) => item !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value
/** Compares content only: the database does not keep the order of object keys. */
export const sameContent = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
const time = (value?: string) => Date.parse(value ?? '') || 0

/** Takes whichever side changed since `base`. When both did, `both` decides; an item is only removed if the other side left it alone. */
function mergeList<T>(
  local: T[],
  remote: T[],
  base: T[],
  key: (item: T) => string,
  both: (local: T, remote: T, base?: T) => T,
): T[] {
  const find = (list: T[], id: string) => list.find(item => key(item) === id)
  const reordered = !sameContent(local.map(key), base.map(key))
  const ids = [...new Set((reordered ? [...local, ...remote] : [...remote, ...local]).map(key))]
  return ids.flatMap(id => {
    const mine = find(local, id),
      theirs = find(remote, id),
      before = find(base, id)
    if (mine === undefined || theirs === undefined) {
      const only = (mine ?? theirs) as T
      return before !== undefined && sameContent(only, before) ? [] : [only]
    }
    if (sameContent(mine, theirs) || (before !== undefined && sameContent(theirs, before))) return [mine]
    return before !== undefined && sameContent(mine, before) ? [theirs] : [both(mine, theirs, before)]
  })
}
const byId = (item: { id: string }) => item.id
const mergeVariation = (local: Variation, remote: Variation, base?: Variation): Variation => ({
  ...local,
  exerciseIds: mergeList(
    local.exerciseIds,
    remote.exerciseIds,
    base?.exerciseIds ?? [],
    id => id,
    id => id,
  ),
})
const mergeRoutine = (local: Routine, remote: Routine, base?: Routine): Routine => ({
  ...local,
  exercises: mergeList<Exercise>(local.exercises, remote.exercises, base?.exercises ?? [], byId, mine => mine),
  variations: mergeList(local.variations, remote.variations, base?.variations ?? [], byId, mergeVariation),
})

/** What is in `from` more often than in `other`. */
function extras<T>(from: T[], other: T[], content: (item: T) => unknown) {
  const left = other.map(item => JSON.stringify(content(item)))
  return from.filter(item => {
    const at = left.indexOf(JSON.stringify(content(item)))
    if (at < 0) return true
    left.splice(at, 1)
    return false
  })
}

/** Combines the sets of one exercise. A set added on either side is kept; when both changed the same set, the newer wins. */
function pickSets<T>(
  mine: T[] | undefined,
  theirs: T[] | undefined,
  before: T[] | undefined,
  content: (item: T) => unknown,
  mineIsNewer: boolean,
): T[] {
  const [a, b, base] = [mine ?? [], theirs ?? [], before ?? []]
  const same = (x: T[], y: T[]) => sameContent(x.map(content), y.map(content))
  if (same(b, base) || same(a, b)) return a
  if (same(a, base)) return b
  const [top, other] = mineIsNewer ? [a, b] : [b, a]
  // One side removed a set: keep the newer list, and add what the other side logged.
  if (a.length < base.length || b.length < base.length)
    return [...top, ...extras(extras(other, base, content), extras(top, base, content), content)]
  const shared = base.map((item, index) => (same([top[index]], [item]) ? other[index] : top[index]))
  const added = top.slice(base.length)
  return [...shared, ...added, ...extras(other.slice(base.length), added, content)]
}

/** The same for an exercise written in notes. The newer text stays as typed, and missing sets are added under it. */
function mergeLines(mine: string[], theirs: string[], before: string[], exercises: Exercise[], mineIsNewer: boolean) {
  if (sameContent(theirs, before) || sameContent(mine, theirs)) return mine
  if (sameContent(mine, before)) return theirs
  const setsIn = (lines: string[]) => parseWorkoutNote(lines.join('\n'), exercises).exercises.flatMap(item => item.sets)
  const content = (set: SetEntry) => [set.weight, set.reps]
  const [top, other] = mineIsNewer ? [mine, theirs] : [theirs, mine]
  const merged = pickSets(setsIn(mine), setsIn(theirs), setsIn(before), content, mineIsNewer)
  const missing = extras(merged, setsIn(top), content)
  const comments = other.filter(line => !/\d/.test(line) && !top.includes(line) && !before.includes(line))
  return [
    ...top,
    ...(missing.length ? [missing.map(set => writeSet(set.weight, set.reps, set.bodyweight)).join(' ')] : []),
    ...comments,
  ]
}

function mergeSession(mine: Session, theirs: Session, before?: Session, combine = false): Session {
  const newer = time(mine.savedAt) >= time(theirs.savedAt),
    top = newer ? mine : theirs
  if ((!before && !combine) || sameContent(mine.exercises, theirs.exercises)) return top
  const entry = (session: Session, id: string) => session.exercises.find(item => item.exerciseId === id)
  const ids = [...new Set([...top.exercises, ...mine.exercises, ...theirs.exercises].map(item => item.exerciseId))]
  const exercises = ids
    .flatMap(id => {
      const sets = pickSets(
        entry(mine, id)?.sets,
        entry(theirs, id)?.sets,
        before && entry(before, id)?.sets,
        set => [set.weight, set.reps],
        newer,
      )
      return sets.length ? [{ ...(entry(top, id) ?? entry(mine, id) ?? entry(theirs, id))!, sets }] : []
    })
    .map((item, index) => ({ ...item, position: index + 1 }))
  if (sameContent(exercises, top.exercises)) return top
  const rawNote = [
    top.comment,
    ...exercises.map(item =>
      [item.exerciseName, item.sets.map(set => writeSet(set.weight, set.reps, set.bodyweight)).join(' '), item.comment]
        .filter(Boolean)
        .join('\n'),
    ),
  ]
    .filter(Boolean)
    .join('\n\n')
  return { ...top, exercises, actualExerciseOrder: exercises.map(item => item.exerciseId), rawNote }
}

/** Two devices wrote in the same unfinished workout: combine them exercise by exercise. */
function mergeDraft(mine: Draft, theirs: Draft, before: Draft | undefined, exercises: Exercise[]): Draft {
  const newer = time(mine.updatedAt) >= time(theirs.updatedAt),
    top = newer ? mine : theirs
  // Both devices started this workout on their own: nothing is shared yet, so everything on either side is kept.
  const parts = [mine.note, theirs.note, before?.note ?? ''].map(note => splitByExercise(note, exercises))
  const ids = [...new Set([...(newer ? parts[0] : parts[1]).keys(), ...parts[0].keys(), ...parts[1].keys()])]
  const lines = (part: Map<string, string[]>, id: string) => (part.get(id) ?? []).filter(line => line.trim())
  const note = ids
    .map(id => mergeLines(lines(parts[0], id), lines(parts[1], id), lines(parts[2], id), exercises, newer).join('\n'))
    .filter(Boolean)
    .join('\n')
  const rowIds = [...new Set([...Object.keys(mine.rows ?? {}), ...Object.keys(theirs.rows ?? {})])]
  const content = (row: WorkoutRow) => [row.weight, row.reps, row.completed]
  const filled = (list?: WorkoutRow[]) => list?.filter(row => row.completed || row.reps || Number(row.weight))
  const rows = Object.fromEntries(
    rowIds.map(id => {
      const [a, b, c] = [mine, theirs, before].map(draft => filled(draft?.rows?.[id]))
      const sets = pickSets(a, b, c, content, newer)
      return [id, sets.length ? sets : (top.rows?.[id] ?? [])]
    }),
  )
  return {
    ...top,
    note,
    rows: mine.rows || theirs.rows ? rows : undefined,
    order: [...new Set([...top.order, ...mine.order, ...theirs.order])],
    // Both devices must settle on the same workout, whichever merges first.
    editingSessionId: [mine.editingSessionId, theirs.editingSessionId].filter(Boolean).sort()[0],
  }
}

function mergeSessions(local: Session[], remote: Session[], deleted: Record<string, string>, open: Session[] = []) {
  const mine = new Map(local.map(session => [session.id, session]))
  const known = new Set(remote.map(byId))
  return [
    ...remote.map(theirs => {
      const own = mine.get(theirs.id)
      return own
        ? mergeSession(
            own,
            theirs,
            open.find(item => item.id === own.id),
          )
        : theirs
    }),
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
  const exercisesOf = (routineId: string) => [
    ...new Map(
      [remote, local].flatMap(data =>
        (data.routines.find(item => item.id === routineId)?.exercises ?? []).map(item => [item.id, item] as const),
      ),
    ).values(),
  ]
  const drafts = (data: Partial<SyncFields> = {}) =>
    [data.draft, ...(data.drafts ?? [])].filter((draft): draft is Draft => Boolean(draft))
  const mergedDrafts = mergeList(drafts(local), drafts(remote), drafts(base), draftKey, (mine, theirs, before) =>
    mergeDraft(mine, theirs, before, exercisesOf(mine.routineId)),
  )
  // The same workout was started on two devices, and each saved it separately. Make them one.
  const [localSessions, remoteSessions] = [[...local.sessions], [...remote.sessions]]
  for (const mine of drafts(local)) {
    const theirs = drafts(remote).find(item => !item.isHistorical && draftKey(item) === draftKey(mine))
    const [keep, drop] = [mine.editingSessionId, theirs?.editingSessionId].filter(Boolean).sort()
    if (mine.isHistorical || !keep || !drop || keep === drop) continue
    const every = [...localSessions, ...remoteSessions]
    const [first, second] = [every.find(item => item.id === keep), every.find(item => item.id === drop)]
    if (!second) continue
    const one = first ? mergeSession(first, second, undefined, true) : second
    const savedAt = new Date(Math.max(time(first?.savedAt), time(second.savedAt)) + 1).toISOString()
    for (const list of [localSessions, remoteSessions]) {
      const others = list.filter(item => item.id !== keep && item.id !== drop)
      list.splice(0, list.length, ...others, { ...one, id: keep, savedAt })
    }
    deleted[drop] = savedAt
  }
  // The workout open on this device stays the open one.
  const open = local.draft ?? (base?.draft ? undefined : remote.draft)
  const found = open && mergedDrafts.find(item => draftKey(item) === draftKey(open))
  // The editor keeps its own copy while open; the stamp tells it to load what came from the other device.
  const changed =
    found &&
    local.draft &&
    !sameContent(
      [found.note, found.rows, found.order, found.editingSessionId],
      [local.draft.note, local.draft.rows, local.draft.order, local.draft.editingSessionId],
    )
  const draft = changed ? { ...found, mergedAt: `${local.draft!.updatedAt} ${found.updatedAt}` } : found
  const parked = mergedDrafts.filter(item => item !== found)
  const rest = mergeList(
    Object.entries(local.restSeconds ?? {}),
    Object.entries(remote.restSeconds ?? {}),
    Object.entries(base?.restSeconds ?? {}),
    ([id]) => id,
    mine => mine,
  )
  return {
    ...local,
    routines: mergeList(local.routines, remote.routines, base?.routines ?? [], byId, mergeRoutine),
    sessions: mergeSessions(localSessions, remoteSessions, deleted, base?.open),
    draft,
    drafts: parked.length || local.drafts || remote.drafts ? parked : undefined,
    restSeconds: rest.length || local.restSeconds || remote.restSeconds ? Object.fromEntries(rest) : undefined,
    nextRoutineId: base && local.nextRoutineId === base.nextRoutineId ? remote.nextRoutineId : local.nextRoutineId,
    ...(Object.keys(deleted).length ? { deleted } : {}),
  }
}

/** Records deletions, so another device's copy does not bring these sessions back. */
export function recordDeletions(data: AppData, ids: string[]): Record<string, string> {
  const at = Math.max(
    Date.now(),
    ...data.sessions.filter(session => ids.includes(session.id)).map(session => time(session.savedAt)),
  )
  return { ...data.deleted, ...Object.fromEntries(ids.map(id => [id, new Date(at).toISOString()])) }
}
