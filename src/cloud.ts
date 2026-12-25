import { createClient, type Session as AuthSession } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createSeedData } from './data'
import { mergeData, sameContent, syncFields } from './merge'
import { clearCloudOwnerId, clearData, clearUnsaved, getCloudOwnerId, getLocalDataUpdatedAt, getSyncBase, getUnsaved, isFullySaved, keepUnsaved, normalizeData, setCloudOwnerId, setSyncBase, type SyncBase } from './storage'
import type { AppData } from './types'

const projectUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY)?.trim()
// Read before the client consumes the URL: a password-reset email link lands here with type=recovery.
const openedFromRecoveryLink = typeof window !== 'undefined' && /type=recovery/.test(window.location.hash)
const supabase = projectUrl && publishableKey ? createClient(projectUrl, publishableKey) : null

export async function getCloudAccessToken() {
  if (!supabase) return undefined
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token
}

/**
 * Asks the server to push "Rest complete" at `endAt`, so it arrives even when the phone is locked.
 * The alert id is stored on the account; replacing or clearing it cancels the pending push.
 */
export async function scheduleRestPush(timer: { id: string; name: string; endAt: number }, subscription: PushSubscriptionJSON) {
  if (!supabase) return
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) return
  const alertId = `${timer.id}:${timer.endAt}`
  const { error } = await supabase.auth.updateUser({ data: { rest_alert: { id: alertId } } })
  if (error) throw error
  const response = await fetch('/api/rest-alert', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ subscription, alertId, dueAt: timer.endAt, name: timer.name }) })
  if (!response.ok) throw new Error((await response.json().catch(() => null) as { message?: string } | null)?.message || 'Could not schedule the rest alert.')
}

/** Cancels any pending locked-screen rest alert for this account. */
export async function cancelRestPush() {
  if (!supabase) return
  const { data } = await supabase.auth.getSession()
  if (!data.session) return
  await supabase.auth.updateUser({ data: { rest_alert: null } })
}

export type CloudState = {
  configured: boolean
  authReady: boolean
  /** True once the signed-in user's account data has been loaded into the app. */
  hydrated: boolean
  googleEnabled: boolean
  email?: string
  status: 'signed-out' | 'connecting' | 'syncing' | 'synced' | 'error'
  message?: string
  signInWithPassword: (email: string, password: string) => Promise<void>
  signUpWithPassword: (email: string, password: string) => Promise<boolean>
  signInWithGoogle: () => Promise<void>
  /** True after the user opens a password-reset link; they must choose a new password. */
  recovering: boolean
  sendPasswordReset: (email: string) => Promise<void>
  updatePassword: (password: string) => Promise<void>
  signOut: () => Promise<void>
  retry: () => void
}

const friendly = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : ''
  if (/failed to fetch|networkerror|load failed/i.test(message)) return 'Can’t reach the Optimal Lifts server. Check your connection and try again.'
  if (/relation .* does not exist|could not find the table/i.test(message)) return 'The account database isn’t set up yet (missing user_workout_data table).'
  return message || fallback
}

async function readCloudData(userId: string) {
  if (!supabase) return null
  const { data, error } = await supabase.from('user_workout_data').select('data, updated_at').eq('user_id', userId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const normalized = normalizeData(data.data)
  if (!normalized) throw new Error('Saved workout data has an unsupported format.')
  return { data: normalized, updatedAt: data.updated_at as string }
}

/** Saves only if the account still holds the version this device last read. Returns the new version, or null if it has moved on. */
async function writeCloudData(userId: string, data: AppData, lastRead?: string) {
  if (!supabase) return null
  let updated_at = new Date().toISOString()
  if (lastRead && Date.parse(updated_at) === Date.parse(lastRead)) updated_at = new Date(Date.parse(lastRead) + 1).toISOString()
  const table = supabase.from('user_workout_data')
  const { data: rows, error } = lastRead
    ? await table.update({ data, updated_at }).eq('user_id', userId).eq('updated_at', lastRead).select('updated_at')
    : await table.insert({ user_id: userId, data, updated_at }).select('updated_at')
  if (error) {
    if (!lastRead && error.code === '23505') return null // Another device created the row first.
    throw error
  }
  return (rows?.[0]?.updated_at as string | undefined) ?? null
}

export function useCloudSync(data: AppData, setData: Dispatch<SetStateAction<AppData>>): CloudState {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [authReady, setAuthReady] = useState(!supabase)
  const [hydratedId, setHydratedId] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [googleEnabled, setGoogleEnabled] = useState(false)
  const [recovering, setRecovering] = useState(Boolean(supabase) && openedFromRecoveryLink)
  const [status, setStatus] = useState<CloudState['status']>(supabase ? 'connecting' : 'signed-out')
  const [message, setMessage] = useState<string>()
  const dataRef = useRef(data)
  const syncTimer = useRef<number | undefined>(undefined)
  const dirty = useRef(false)
  dataRef.current = data
  const base = useRef<SyncBase | undefined>(undefined)
  const saving = useRef<Promise<void>>(Promise.resolve())
  const userId = session?.user.id
  const userRef = useRef(userId)
  userRef.current = userId
  const hydrated = Boolean(userId && hydratedId === userId)

  /** Saves the current log. If another device saved first, combines both copies and tries again. */
  const push = useCallback(async (id: string) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      if (userRef.current !== id) return
      const local = dataRef.current
      const savedAt = await writeCloudData(id, local, base.current?.updatedAt)
      if (userRef.current !== id) return
      if (savedAt) {
        base.current = { userId: id, updatedAt: savedAt, fields: syncFields(local) }
        dirty.current = dataRef.current !== local
        setSyncBase(base.current, dirty.current)
        return
      }
      const remote = await readCloudData(id)
      if (userRef.current !== id) return
      if (remote) {
        const fields = base.current?.fields
        const before = dataRef.current
        const merged = mergeData(before, remote.data, fields)
        dataRef.current = merged
        setData(current => current === before ? merged : mergeData(current, remote.data, fields))
      }
      base.current = remote ? { userId: id, updatedAt: remote.updatedAt, fields: syncFields(remote.data) } : undefined
    }
    throw new Error('Another device is saving to this account. Your changes are kept here; try again in a moment.')
  }, [setData])

  useEffect(() => {
    if (!supabase) return
    let cancelled = false
    const timeout = window.setTimeout(() => {
      if (!cancelled) { setAuthReady(true); setStatus('error'); setMessage('Can’t reach the Optimal Lifts server. Check your connection and try again.') }
    }, 10000)
    supabase.auth.getSession().then(({ data: result, error }) => {
      if (cancelled) return
      window.clearTimeout(timeout)
      setSession(result.session); setStatus(error ? 'error' : result.session ? 'connecting' : 'signed-out'); setMessage(error ? friendly(error, 'Could not restore your sign-in.') : undefined); setAuthReady(true)
    }).catch(error => {
      if (!cancelled) { window.clearTimeout(timeout); setAuthReady(true); setStatus('error'); setMessage(friendly(error, 'Could not connect to your account.')) }
    })
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => { if (event === 'PASSWORD_RECOVERY') setRecovering(true); setSession(nextSession); setAuthReady(true) })
    return () => { cancelled = true; window.clearTimeout(timeout); listener.subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    if (!projectUrl || !publishableKey) return
    fetch(`${projectUrl}/auth/v1/settings`, { headers: { apikey: publishableKey } })
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Auth settings unavailable')))
      .then((settings: { external?: { google?: boolean } }) => setGoogleEnabled(Boolean(settings.external?.google)))
      .catch(() => setGoogleEnabled(false))
  }, [])

  // Load the account's data once per signed-in user before the app is shown.
  useEffect(() => {
    if (!supabase || !userId) { if (supabase && authReady && !userId) setStatus('signed-out'); return }
    if (hydratedId === userId) return
    let cancelled = false
    setStatus('syncing'); setMessage(undefined)
    ;(async () => {
      try {
        const remote = await readCloudData(userId)
        if (cancelled) return
        const owner = getCloudOwnerId()
        const someoneElses = Boolean(owner && owner !== userId)
        const localUpdatedAt = getLocalDataUpdatedAt()
        const kept = getUnsaved(userId)
        const local = owner === userId && localUpdatedAt
          ? { data: kept ? mergeData(dataRef.current, kept.data) : dataRef.current, updatedAt: localUpdatedAt, base: kept ? undefined : getSyncBase(userId) }
          : kept
        // Set aside the last person's unsaved workouts before this account's data replaces them here.
        if (owner && someoneElses) {
          if (localUpdatedAt && !isFullySaved(owner)) keepUnsaved(owner, { data: dataRef.current, updatedAt: localUpdatedAt, base: getSyncBase(owner) })
          clearData(); clearCloudOwnerId()
        }
        let next: AppData
        // New account: keep this device's data only if it isn't another user's.
        if (!remote) next = local?.data ?? (someoneElses ? createSeedData() : dataRef.current)
        else if (!local) next = remote.data
        else if (local.base) next = mergeData(local.data, remote.data, local.base.fields)
        else next = Date.parse(local.updatedAt ?? '') > Date.parse(remote.updatedAt) ? mergeData(local.data, remote.data) : mergeData(remote.data, local.data)
        base.current = remote ? { userId, updatedAt: remote.updatedAt, fields: syncFields(remote.data) } : undefined
        const changed = !remote || !sameContent(next, remote.data)
        setCloudOwnerId(userId)
        setSyncBase(local?.base ?? (changed ? undefined : base.current), changed)
        dataRef.current = next
        setData(next)
        if (changed) await push(userId)
        clearUnsaved(userId)
        if (cancelled) return
        dirty.current = false
        setHydratedId(userId)
        setStatus('synced')
      } catch (error) {
        if (!cancelled) { setStatus('error'); setMessage(friendly(error, 'Could not load your workouts.')) }
      }
    })()
    return () => { cancelled = true }
  }, [userId, hydratedId, authReady, attempt, setData, push])

  const flush = useCallback(() => {
    saving.current = saving.current.then(async () => {
      if (!userId || !dirty.current || userRef.current !== userId) return
      window.clearTimeout(syncTimer.current)
      try { setStatus('syncing'); await push(userId); if (userRef.current === userId) { setStatus('synced'); setMessage(undefined) } }
      catch (error) { if (userRef.current === userId) { setStatus('error'); setMessage(friendly(error, 'Could not save your latest changes.')) } }
    })
    return saving.current
  }, [userId, push])

  // Save every change to the account shortly after it happens.
  const skipFirst = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!hydrated || !userId) return
    if (skipFirst.current !== userId) { skipFirst.current = userId; return }
    dirty.current = true
    setSyncBase(base.current, true)
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => { void flush() }, 900)
    return () => window.clearTimeout(syncTimer.current)
  }, [data, hydrated, userId, flush])

  // Retry unsaved changes when the connection returns or the app is backgrounded.
  useEffect(() => {
    if (!hydrated) return
    const onOnline = () => { void flush() }
    const onHide = () => { if (document.visibilityState === 'hidden') void flush() }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onHide)
    return () => { window.removeEventListener('online', onOnline); document.removeEventListener('visibilitychange', onHide) }
  }, [hydrated, flush])

  const signInWithPassword = async (email: string, password: string) => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    setStatus('connecting'); setMessage(undefined)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) { setStatus('signed-out'); throw new Error(friendly(error, 'Could not sign in.')) }
  }
  const signUpWithPassword = async (email: string, password: string) => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    setStatus('connecting'); setMessage(undefined)
    const { data: result, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
    if (error) { setStatus('signed-out'); throw new Error(friendly(error, 'Could not create your account.')) }
    const needsConfirmation = !result.session
    setStatus(needsConfirmation ? 'signed-out' : 'connecting')
    return needsConfirmation
  }
  const signInWithGoogle = async () => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    setStatus('connecting'); setMessage(undefined)
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } })
    if (error) { setStatus('signed-out'); throw new Error(friendly(error, 'Google sign-in failed.')) }
  }
  const sendPasswordReset = async (email: string) => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin })
    if (error) throw new Error(friendly(error, 'Could not send the reset email.'))
  }
  const updatePassword = async (password: string) => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) throw new Error(friendly(error, 'Could not update your password.'))
    setRecovering(false)
    if (window.location.hash.includes('type=recovery') || window.location.hash.includes('access_token')) window.history.replaceState(null, '', '#dashboard')
  }
  const signOut = async () => {
    if (hydrated && dirty.current) await flush()
    const saved = hydrated ? !dirty.current : Boolean(userId && isFullySaved(userId))
    if (supabase) await supabase.auth.signOut()
    setRecovering(false)
    // Leave nothing behind for the next person unless it failed to save.
    if (saved) { clearData(); clearCloudOwnerId(); setSyncBase(undefined, false); setData(createSeedData()) }
    setHydratedId(undefined); setSession(null); setStatus('signed-out'); setMessage(undefined)
  }
  const retry = () => { setMessage(undefined); setAttempt(n => n + 1) }

  return { configured: Boolean(supabase), authReady, hydrated, googleEnabled, email: session?.user.email, status, message, signInWithPassword, signUpWithPassword, signInWithGoogle, recovering, sendPasswordReset, updatePassword, signOut, retry }
}
