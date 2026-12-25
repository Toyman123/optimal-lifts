import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSeedData } from './data'
import { mergeData, recordDeletions, syncFields } from './merge'
import { loadData, saveData } from './storage'
import type { AppData, Session } from './types'

/** A stand-in for the account table: conditional updates, unique rows, and access limited to the signed-in user. */
const server = vi.hoisted(() => ({
  rows: {} as Record<string, { data: unknown; updated_at: string }>, user: undefined as string | undefined, failWrites: false,
  beforeWrite: undefined as (() => void) | undefined, notify: undefined as ((session: unknown) => void) | undefined, writes: [] as { user: string; data: { sessions: { id: string }[] } }[],
}))
const authSession = (id?: string) => id ? { user: { id, email: `${id}@x.y`, user_metadata: {} }, access_token: 't' } : null
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  auth: {
    getSession: async () => ({ data: { session: authSession(server.user) }, error: null }),
    onAuthStateChange: (listener: (event: string, session: unknown) => void) => { server.notify = session => listener('SIGNED_IN', session); return { data: { subscription: { unsubscribe() {} } } } },
    signOut: async () => { server.user = undefined },
  },
  from: () => {
    const filters: Record<string, string> = {}
    let write: { kind: string; value: { data: AppData; updated_at: string; user_id?: string } } | undefined
    const run = async () => {
      if (!write) return { data: server.rows[filters.user_id] ?? null, error: null }
      server.beforeWrite?.()
      if (server.failWrites) return { data: null, error: { message: 'Failed to fetch' } }
      const id = write.value.user_id ?? filters.user_id
      if (id !== server.user) return { data: null, error: { message: 'row-level security' } }
      const row = server.rows[id]
      if (write.kind === 'insert' && row) return { data: null, error: { code: '23505', message: 'duplicate key' } }
      if (write.kind === 'update' && (!row || row.updated_at !== filters.updated_at)) return { data: [], error: null }
      const data = JSON.parse(JSON.stringify(write.value.data))
      server.rows[id] = { data, updated_at: write.value.updated_at.replace('Z', '+00:00') }
      server.writes.push({ user: id, data })
      return { data: [{ updated_at: server.rows[id].updated_at }], error: null }
    }
    const query = {
      select: () => query, eq: (key: string, value: string) => { filters[key] = value; return query }, maybeSingle: run,
      update: (value: never) => { write = { kind: 'update', value }; return query }, insert: (value: never) => { write = { kind: 'insert', value }; return query }, upsert: (value: never) => { write = { kind: 'upsert', value }; return query },
      then: (done: (value: unknown) => unknown, fail: (error: unknown) => unknown) => run().then(done, fail),
    }
    return query
  },
}) }))

let useCloudSync: typeof import('./cloud').useCloudSync
beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'http://localhost:1'); vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test')
  ;({ useCloudSync } = await import('./cloud'))
})
beforeEach(() => {
  localStorage.clear()
  Object.assign(server, { rows: {}, user: 'ann', failWrites: false, beforeWrite: undefined, writes: [] })
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const session = (id: string, savedAt = '2026-12-01T10:00:00.000Z', reps = 8): Session => ({ id, date: '2026-12-01', savedAt, routineId: 'push', routineName: 'Push', orderKind: 'one-off', actualExerciseOrder: ['pec-deck'], exercises: [{ exerciseId: 'pec-deck', exerciseName: 'Pec Deck', position: 1, sets: [{ id: `${id}-1`, weight: 100, reps, bodyweight: false }] }], rawNote: `Pec Deck 100x${reps}` })
const log = (...sessions: Session[]): AppData => ({ ...createSeedData(), sessions })
const put = (user: string, data: AppData, updated_at = '2026-12-01T10:00:01.000+00:00') => { server.rows[user] = { data: JSON.parse(JSON.stringify(data)), updated_at } }
const cloudIds = (user: string) => (server.rows[user].data as AppData).sessions.map(item => item.id).sort()

/** The same wiring as the app: load, sync, and save each change on this device. */
function open() {
  return renderHook(() => {
    const [data, setData] = useState(loadData)
    const cloud = useCloudSync(data, setData)
    useEffect(() => { if (data !== first.data) saveData(data) }, [data])
    const [first] = useState({ data })
    return { data, setData, cloud }
  })
}
type Device = ReturnType<typeof open>
const ready = (device: Device) => waitFor(() => expect(device.result.current.cloud.hydrated).toBe(true))
const add = (device: Device, ...items: Session[]) => act(() => device.result.current.setData(current => ({ ...current, sessions: [...current.sessions, ...items] })))
const saved = (device: Device) => waitFor(() => { expect(device.result.current.cloud.status).toBe('synced'); expect(JSON.parse(localStorage.getItem('optimal-lifts:last-sync')!).unsaved).toBe(false) }, { timeout: 3000 })

describe('saving to the account from more than one device', () => {
  it('keeps the sessions another device saved since this one last read', async () => {
    put('ann', log(session('old')))
    const phone = open(); await ready(phone)
    put('ann', log(session('old'), session('laptop')), '2026-12-01T11:00:00.000+00:00')
    add(phone, session('phone')); await saved(phone)
    expect(cloudIds('ann')).toEqual(['laptop', 'old', 'phone'])
    expect(phone.result.current.data.sessions.map(item => item.id).sort()).toEqual(['laptop', 'old', 'phone'])
  })

  it('merges again when another save lands in between', async () => {
    put('ann', log(session('old')))
    const phone = open(); await ready(phone)
    let turn = 0
    server.beforeWrite = () => { if (++turn <= 2) put('ann', log(session('old'), ...Array.from({ length: turn }, (_, i) => session(`other-${i + 1}`))), `2026-12-01T1${turn}:00:00.000+00:00`) }
    add(phone, session('phone')); await saved(phone)
    expect(cloudIds('ann')).toEqual(['old', 'other-1', 'other-2', 'phone'])
  })

  it('merges changes made offline before the app was closed', async () => {
    put('ann', log(session('old')))
    const phone = open(); await ready(phone)
    server.failWrites = true
    add(phone, session('offline'))
    await waitFor(() => expect(phone.result.current.cloud.status).toBe('error'), { timeout: 3000 })
    phone.unmount()
    server.failWrites = false
    put('ann', log(session('old'), session('laptop')), '2099-01-01T00:00:00.000+00:00')
    const again = open(); await ready(again)
    expect(cloudIds('ann')).toEqual(['laptop', 'offline', 'old'])
  })

  it('writes nothing when it opens an account that has not changed', async () => {
    const data = log(session('b'), session('a')); data.routines.reverse()
    put('ann', data)
    for (let i = 0; i < 2; i++) { const phone = open(); await ready(phone); expect(phone.result.current.data.sessions).toEqual(data.sessions); expect(phone.result.current.data.routines).toEqual(data.routines); phone.unmount() }
    expect(server.writes).toEqual([])
  })
})

describe('signing out with unsaved workouts', () => {
  it('keeps them for that person only, and saves them when they return', async () => {
    put('ann', log(session('old'))); put('bob', log(session('bobs')))
    const device = open(); await ready(device)
    server.failWrites = true
    add(device, session('unsaved'))
    await act(() => device.result.current.cloud.signOut())
    server.failWrites = false

    server.user = 'bob'; act(() => server.notify!(authSession('bob'))); await ready(device)
    expect(device.result.current.data.sessions.map(item => item.id)).toEqual(['bobs'])
    add(device, session('bobs-2')); await saved(device)
    expect(cloudIds('bob')).toEqual(['bobs', 'bobs-2'])
    await act(() => device.result.current.cloud.signOut())

    server.user = 'ann'; act(() => server.notify!(authSession('ann'))); await ready(device)
    expect(cloudIds('ann')).toEqual(['old', 'unsaved'])
    expect(server.writes.filter(write => write.user === 'bob').flatMap(write => write.data.sessions.map(item => item.id))).not.toContain('unsaved')
    expect(localStorage.getItem('optimal-lifts:unsaved:ann')).toBeNull()
  })

  it('gives a new account an empty log, not the last person\'s', async () => {
    put('ann', log(session('old')))
    const device = open(); await ready(device)
    server.failWrites = true; add(device, session('unsaved'))
    await act(() => device.result.current.cloud.signOut())
    server.failWrites = false
    server.user = 'new'; act(() => server.notify!(authSession('new'))); await ready(device)
    expect(cloudIds('new')).toEqual([])
    expect(localStorage.getItem('optimal-lifts:unsaved:ann')).toContain('unsaved')
  })

  it('leaves nothing behind when everything was saved', async () => {
    put('ann', log(session('old')))
    const device = open(); await ready(device)
    await act(() => device.result.current.cloud.signOut())
    server.user = 'bob'; act(() => server.notify!(authSession('bob'))); await ready(device)
    expect(cloudIds('bob')).toEqual([])
    expect(JSON.stringify({ ...localStorage })).not.toContain('Pec Deck 100x8')
  })
})

describe('combining two copies of a log', () => {
  it('keeps the newest edit of the same session, whichever side has it', () => {
    const older = session('s', '2026-12-01T10:00:00.000Z', 8), newer = session('s', '2026-12-02T10:00:00.000Z', 9)
    expect(mergeData(log(older), log(newer)).sessions).toEqual([newer])
    expect(mergeData(log(newer), log(older)).sessions).toEqual([newer])
  })
  it('honours recorded deletions, but keeps a session that is only missing or was edited later', () => {
    const cleared = { ...log(), deleted: recordDeletions(log(session('s')), ['s']) }
    expect(mergeData(cleared, log(session('s'), session('other'))).sessions.map(item => item.id)).toEqual(['other'])
    expect(mergeData(log(session('s')), cleared).sessions).toEqual([])
    expect(mergeData(cleared, log(session('s', '2099-01-01T00:00:00.000Z'))).sessions).toHaveLength(1)
    expect(mergeData(log(), log(session('s'))).sessions).toHaveLength(1)
  })
  it('keeps routine changes from both sides', () => {
    const base = log(), local = log(), remote = log()
    const extra = { id: 'mine', name: 'Dips', aliases: [], bodyweight: true }
    local.routines[0].exercises.push(extra); local.routines[0].variations[0].exerciseIds.push('mine')
    remote.routines[0].exercises[0].name = 'Low Incline'; remote.routines[1].variations[0].exerciseIds.reverse()
    const merged = mergeData(local, remote, syncFields(base))
    expect(merged.routines[0].exercises[0].name).toBe('Low Incline')
    expect(merged.routines[0].exercises).toContainEqual(extra)
    expect(merged.routines[0].variations[0].exerciseIds).toContain('mine')
    expect(merged.routines[1]).toEqual(remote.routines[1])
  })
  it('keeps the open workout here and an unfinished one from the other device', () => {
    const draft = (routineId: string, note: string) => ({ routineId, date: '2026-12-01', note, order: [], updatedAt: '2026-12-01T10:00:00Z' })
    const merged = mergeData({ ...log(), draft: draft('push', 'Pec Deck 100x8') }, { ...log(), draft: draft('pull', 'Pull Up x8') }, syncFields(log()))
    expect(merged.draft?.routineId).toBe('push')
    expect(merged.drafts?.map(item => item.note)).toEqual(['Pull Up x8'])
  })
})
