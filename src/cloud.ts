import { createClient, type Session as AuthSession } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createSeedData } from './data'
import { mergeData, sameContent, syncFields } from './merge'
import {
  isDeviceOnly,
  setDeviceOnly,
  clearCloudOwnerId,
  clearData,
  clearUnsaved,
  getCloudOwnerId,
  getLocalDataUpdatedAt,
  getSyncBase,
  getUnsaved,
  isFullySaved,
  keepUnsaved,
  loadData,
  normalizeData,
  setCloudOwnerId,
  setSyncBase,
  type SyncBase,
} from './storage'
import { isNative, SITE } from './native'
import type { AppData } from './types'

const projectUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const publishableKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY)?.trim()
const client = projectUrl && publishableKey ? createClient(projectUrl, publishableKey) : null

export async function getCloudAccessToken() {
  if (!client) return undefined
  const { data } = await client.auth.getSession()
  return data.session?.access_token
}

export type CloudState = {
  configured: boolean
  /** The account can't be reached, but this device already has that person's log, so they can keep training. */
  offline: boolean
  authReady: boolean
  /** True once the signed-in user's account data has been loaded into the app. */
  hydrated: boolean
  googleEnabled: boolean
  displayName?: string
  email?: string
  status: 'signed-out' | 'connecting' | 'syncing' | 'synced' | 'error'
  message?: string
  signInWithPassword: (email: string, password: string) => Promise<void>
  signUpWithPassword: (email: string, password: string) => Promise<boolean>
  signInWithGoogle: () => Promise<void>
  /** Opened from a password reset email. */
  recovering: boolean
  sendPasswordReset: (email: string) => Promise<void>
  setNewPassword: (password: string) => Promise<void>
  signOut: () => Promise<void>
  retry: () => void
}

const OFFLINE = 'Can’t reach the Optimal Lifts server. Check your connection and try again.'
export const friendlyCloudError = (error: unknown, fallback: string) => {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error && 'message' in error
        ? String((error as { message: unknown }).message)
        : ''
  if (/failed to fetch|networkerror|load failed/i.test(message)) return OFFLINE
  if (/relation .* does not exist|could not find the table/i.test(message))
    return 'The account database isn’t set up yet (missing user_workout_data table).'
  return message || fallback
}

async function readCloudData(userId: string) {
  if (!client) return null
  const { data, error } = await client
    .from('user_workout_data')
    .select('data, updated_at')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const normalized = normalizeData(data.data)
  if (!normalized) throw new Error('Saved workout data has an unsupported format.')
  return { data: normalized, updatedAt: data.updated_at as string }
}

/** Saves only if the account still holds the version this device last read. Returns the new version, or null if it has moved on. */
async function writeCloudData(userId: string, data: AppData, lastRead?: string) {
  if (!client) return null
  let updated_at = new Date().toISOString()
  if (lastRead && Date.parse(updated_at) === Date.parse(lastRead))
    updated_at = new Date(Date.parse(lastRead) + 1).toISOString()
  const table = client.from('user_workout_data')
  const { data: rows, error } = lastRead
    ? await table.update({ data, updated_at }).eq('user_id', userId).eq('updated_at', lastRead).select('updated_at')
    : await table.insert({ user_id: userId, data, updated_at }).select('updated_at')
  if (error) {
    if (!lastRead && error.code === '23505') return null // Another device created the row first.
    throw error
  }
  return (rows?.[0]?.updated_at as string | undefined) ?? null
}

export function useCloudSync(data: AppData, setData: Dispatch<SetStateAction<AppData>>, enabled = true): CloudState {
  const supabase = enabled ? client : null
  const [session, setSession] = useState<AuthSession | null>(null)
  const [authReady, setAuthReady] = useState(!supabase)
  const [hydratedId, setHydratedId] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [googleEnabled, setGoogleEnabled] = useState(false)
  const [status, setStatus] = useState<CloudState['status']>(supabase ? 'connecting' : 'signed-out')
  const [message, setMessage] = useState<string>()
  const [offline, setOffline] = useState(false)
  const [recovering, setRecovering] = useState(false)
  const dataRef = useRef(data)
  const syncTimer = useRef<number | undefined>(undefined)
  const dirty = useRef(false)
  /** The exact copy the account is known to hold. */
  const settled = useRef<AppData | undefined>(undefined)
  dataRef.current = data
  const base = useRef<SyncBase | undefined>(undefined)
  /** Whose workouts are in memory. Another tab can change accounts without this one reloading. */
  const holder = useRef<string | undefined>(undefined)
  const saving = useRef<Promise<void>>(Promise.resolve())
  const userId = session?.user.id
  const userRef = useRef(userId)
  userRef.current = userId
  const hydrated = Boolean(userId && hydratedId === userId)

  /** Saves the current log. If another device saved first, combines both copies and tries again. */
  const push = useCallback(
    async (id: string) => {
      for (let attempt = 0; attempt < 5; attempt++) {
        if (userRef.current !== id) return
        const local = dataRef.current
        const savedAt = await writeCloudData(id, local, base.current?.updatedAt)
        if (userRef.current !== id) return
        if (savedAt) {
          base.current = { userId: id, updatedAt: savedAt, fields: syncFields(local) }
          dirty.current = dataRef.current !== local
          settled.current = local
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
          setData(current => (current === before ? merged : mergeData(current, remote.data, fields)))
        }
        base.current = remote ? { userId: id, updatedAt: remote.updatedAt, fields: syncFields(remote.data) } : undefined
      }
      throw new Error('Another device is saving to this account. Your changes are kept here; try again in a moment.')
    },
    [setData],
  )

  useEffect(() => {
    if (!supabase) return
    let cancelled = false
    const timeout = window.setTimeout(() => {
      if (!cancelled) {
        setAuthReady(true)
        setStatus('error')
        setMessage(OFFLINE)
        setOffline(Boolean(getCloudOwnerId() && getLocalDataUpdatedAt()))
      }
    }, 10000)
    supabase.auth
      .getSession()
      .then(({ data: result, error }) => {
        if (cancelled) return
        window.clearTimeout(timeout)
        setSession(result.session)
        setStatus(error ? 'error' : result.session ? 'connecting' : 'signed-out')
        setMessage(error ? friendlyCloudError(error, 'Could not restore your sign-in.') : undefined)
        setAuthReady(true)
        if (error && !result.session) setOffline(Boolean(getCloudOwnerId() && getLocalDataUpdatedAt()))
      })
      .catch(error => {
        if (!cancelled) {
          window.clearTimeout(timeout)
          setAuthReady(true)
          setStatus('error')
          setMessage(friendlyCloudError(error, 'Could not connect to your account.'))
        }
      })
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
      setSession(nextSession)
      setAuthReady(true)
    })
    return () => {
      cancelled = true
      window.clearTimeout(timeout)
      listener.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!projectUrl || !publishableKey) return
    fetch(`${projectUrl}/auth/v1/settings`, { headers: { apikey: publishableKey } })
      .then(response => (response.ok ? response.json() : Promise.reject(new Error('Auth settings unavailable'))))
      .then((settings: { external?: { google?: boolean } }) => setGoogleEnabled(Boolean(settings.external?.google)))
      .catch(() => setGoogleEnabled(false))
  }, [])

  // Load the account's data once per signed-in user before the app is shown.
  useEffect(() => {
    if (!supabase || !userId) {
      if (supabase && authReady && !userId) setStatus('signed-out')
      return
    }
    if (hydratedId === userId) return
    let cancelled = false
    setStatus('syncing')
    setMessage(undefined)
    ;(async () => {
      try {
        const remote = await readCloudData(userId)
        if (cancelled) return
        if (holder.current && holder.current !== userId) {
          if (dirty.current)
            keepUnsaved(holder.current, {
              data: dataRef.current,
              updatedAt: new Date().toISOString(),
              base: base.current?.userId === holder.current ? base.current : undefined,
            })
          dataRef.current = loadData()
        }
        const owner = getCloudOwnerId()
        const someoneElses = Boolean(owner && owner !== userId)
        const localUpdatedAt = getLocalDataUpdatedAt()
        const kept = getUnsaved(userId)
        // Workouts logged here without an account join the account on first sign-in.
        const mine = owner === userId || (!owner && isDeviceOnly())
        const local =
          mine && localUpdatedAt
            ? {
                data: kept ? mergeData(dataRef.current, kept.data) : dataRef.current,
                updatedAt: localUpdatedAt,
                base: kept ? undefined : getSyncBase(userId),
              }
            : kept
        // Set aside the last person's unsaved workouts before this account's data replaces them here.
        if (owner && someoneElses) {
          if (localUpdatedAt && !isFullySaved(owner))
            keepUnsaved(owner, { data: dataRef.current, updatedAt: localUpdatedAt, base: getSyncBase(owner) })
          clearData()
          clearCloudOwnerId()
        }
        let next: AppData
        // New account: keep this device's data only if it isn't another user's.
        if (!remote)
          next = local?.data ?? (someoneElses || !getLocalDataUpdatedAt() ? createSeedData() : dataRef.current)
        else if (!local) next = remote.data
        else if (local.base) next = mergeData(local.data, remote.data, local.base.fields)
        else
          next =
            Date.parse(local.updatedAt ?? '') > Date.parse(remote.updatedAt)
              ? mergeData(local.data, remote.data)
              : mergeData(remote.data, local.data)
        base.current = remote ? { userId, updatedAt: remote.updatedAt, fields: syncFields(remote.data) } : undefined
        const changed = !remote || !sameContent(next, remote.data)
        setCloudOwnerId(userId)
        setDeviceOnly(false)
        setSyncBase(local?.base ?? (changed ? undefined : base.current), changed)
        dataRef.current = next
        holder.current = userId
        setData(next)
        // push() notes whether anything was logged while it was saving.
        if (changed) await push(userId)
        else {
          dirty.current = false
          settled.current = next
        }
        clearUnsaved(userId)
        if (cancelled) return
        setHydratedId(userId)
        setOffline(false)
        setStatus(dirty.current ? 'syncing' : 'synced')
      } catch (error) {
        if (!cancelled) {
          setStatus('error')
          setMessage(friendlyCloudError(error, 'Could not load your workouts.'))
          setOffline(getCloudOwnerId() === userId && Boolean(getLocalDataUpdatedAt()))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [userId, hydratedId, authReady, attempt, setData, push])

  /** Picks up what another device saved, when the app comes back to the front. */
  const refresh = useCallback(async () => {
    if (!userId || dirty.current || userRef.current !== userId) return
    try {
      const remote = await readCloudData(userId)
      if (!remote || userRef.current !== userId || dirty.current) return
      if (Date.parse(remote.updatedAt) === Date.parse(base.current?.updatedAt ?? '')) return
      const merged = mergeData(dataRef.current, remote.data, base.current?.fields)
      base.current = { userId, updatedAt: remote.updatedAt, fields: syncFields(remote.data) }
      settled.current = sameContent(merged, remote.data) ? merged : undefined
      setSyncBase(base.current, !settled.current)
      setData(current => (current === dataRef.current ? merged : mergeData(current, remote.data, base.current?.fields)))
    } catch {
      /* offline: the next save or visit tries again */
    }
  }, [userId, setData])

  const flush = useCallback(() => {
    saving.current = saving.current.then(async () => {
      if (!userId || !dirty.current || userRef.current !== userId) return
      window.clearTimeout(syncTimer.current)
      try {
        setStatus('syncing')
        await push(userId)
        if (userRef.current === userId) {
          setStatus('synced')
          setMessage(undefined)
        }
      } catch (error) {
        if (userRef.current === userId) {
          setStatus('error')
          setMessage(friendlyCloudError(error, 'Could not save your latest changes.'))
        }
      }
    })
    return saving.current
  }, [userId, push])

  // Opened without a connection: remember that this log now holds something the account doesn't.
  const opened = useRef(data)
  useEffect(() => {
    if (!supabase || hydrated || data === opened.current) return
    const owner = getCloudOwnerId()
    if (owner) setSyncBase(getSyncBase(owner), true)
  }, [data, hydrated])

  // Save every change to the account shortly after it happens.
  const skipFirst = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!hydrated || !userId) return
    if (skipFirst.current !== userId) {
      skipFirst.current = userId
      // A change made during that first save may only show up now.
      if (data === settled.current) return
    }
    if (data === settled.current) return
    // Remember how each past workout looked before it was edited here, so another device's edit can be combined with it.
    const before = settled.current?.sessions
    if (before && base.current) {
      const open = base.current.fields.open ?? []
      const known = new Set(open.map(item => item.id))
      const now = new Map(data.sessions.map(item => [item.id, item]))
      const edited = before.filter(item => !known.has(item.id) && now.has(item.id) && now.get(item.id) !== item)
      if (edited.length)
        base.current = { ...base.current, fields: { ...base.current.fields, open: [...open, ...edited] } }
    }
    dirty.current = true
    setSyncBase(base.current, true)
    setStatus(current => (current === 'synced' ? 'syncing' : current))
    window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(() => {
      void flush()
    }, 900)
    return () => window.clearTimeout(syncTimer.current)
  }, [data, hydrated, userId, flush])

  // Opened offline: load the account as soon as the connection is back.
  useEffect(() => {
    if (!offline) return
    const again = () => {
      setMessage(undefined)
      void client?.auth.getSession().then(({ data }) => setSession(data.session))
      setAttempt(count => count + 1)
    }
    window.addEventListener('online', again)
    return () => window.removeEventListener('online', again)
  }, [offline])

  // Retry unsaved changes when the connection returns or the app is backgrounded.
  useEffect(() => {
    if (!hydrated) return
    const onOnline = () => {
      void flush()
    }
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush()
      else void refresh()
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [hydrated, flush, refresh])

  const signInWithPassword = async (email: string, password: string) => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    setStatus('connecting')
    setMessage(undefined)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      setStatus('signed-out')
      throw new Error(friendlyCloudError(error, 'Could not sign in.'))
    }
  }
  const signUpWithPassword = async (email: string, password: string) => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    setStatus('connecting')
    setMessage(undefined)
    const { data: result, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: window.location.origin },
    })
    if (error) {
      setStatus('signed-out')
      throw new Error(friendlyCloudError(error, 'Could not create your account.'))
    }
    const needsConfirmation = !result.session
    setStatus(needsConfirmation ? 'signed-out' : 'connecting')
    return needsConfirmation
  }
  const signInWithGoogle = async () => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    setStatus('connecting')
    setMessage(undefined)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    if (error) {
      setStatus('signed-out')
      throw new Error(friendlyCloudError(error, 'Google sign-in failed.'))
    }
  }
  const sendPasswordReset = async (email: string) => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${isNative ? SITE : window.location.origin}/app`,
    })
    if (error) throw new Error(friendlyCloudError(error, 'Could not send the email.'))
  }
  const setNewPassword = async (password: string) => {
    if (!supabase) throw new Error('Sign-in is not configured.')
    const { error } = await supabase.auth.updateUser({ password })
    if (error) throw new Error(friendlyCloudError(error, 'Could not save the new password.'))
    setRecovering(false)
  }
  const signOut = async () => {
    setRecovering(false)
    if (hydrated && dirty.current) await flush()
    const saved = hydrated ? !dirty.current : Boolean(userId && isFullySaved(userId))
    if (supabase) await supabase.auth.signOut()
    // Leave nothing behind for the next person unless it failed to save.
    if (saved) {
      clearData()
      clearCloudOwnerId()
      setSyncBase(undefined, false)
      setData(createSeedData())
    }
    setOffline(false)
    setHydratedId(undefined)
    setSession(null)
    setStatus('signed-out')
    setMessage(undefined)
  }
  const retry = () => {
    if (hydrated) return void flush()
    setMessage(undefined)
    setAttempt(n => n + 1)
  }

  const meta = session?.user.user_metadata
  return {
    configured: Boolean(supabase),
    offline,
    authReady,
    hydrated,
    googleEnabled,
    displayName: meta?.full_name || meta?.name,
    email: session?.user.email,
    status,
    message,
    signInWithPassword,
    signUpWithPassword,
    signInWithGoogle,
    recovering,
    sendPasswordReset,
    setNewPassword,
    signOut,
    retry,
  }
}
