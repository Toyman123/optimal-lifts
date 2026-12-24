// Shared helpers for rest-complete push notifications. The leading underscore keeps
// Vercel from deploying this file as its own function.
import webpush from 'web-push'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { parse as legacyParse } from 'node:url'

export const MAX_DELAY_MS = 15 * 60_000
/** Each invocation waits at most this long before handing off to a fresh one (Vercel limit is 300s). */
export const HOP_MS = 270_000

/** Exact push hosts used by Chrome, Edge/Brave/Opera (FCM) and Firefox. */
const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com']
/** Apple (Safari, iPhone) and Microsoft (Edge) document these as wildcards; the leading dot is required. */
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com']
/** Plain DNS names only. URL also allows characters such as ; and ' that web-push's older parser treats as the end of the host. */
const DNS_NAME = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]+$/
const MAX_ALERTS_PER_MINUTE = 30
const recentAlerts = new Map<string, number[]>()

export type PushSubscriptionJSON = { endpoint: string; expirationTime?: number | null; keys: { p256dh: string; auth: string } }
export type RestAlertRequest = { subscription: PushSubscriptionJSON; alertId: string; dueAt: number; name: string }
export type AuthUser = { id: string; user_metadata?: { rest_alert?: { id?: string } | null } }

export class PushError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

/** Returns the normalized endpoint when it belongs to a real browser push service; throws PushError(400) otherwise. */
export function pushEndpoint(value: unknown) {
  const url = typeof value === 'string' && value.length <= 2048 && URL.canParse(value) ? new URL(value) : undefined
  const allowed = url && url.protocol === 'https:' && !url.username && !url.password && !url.port && DNS_NAME.test(url.hostname)
    && (PUSH_HOSTS.includes(url.hostname) || PUSH_HOST_SUFFIXES.some(suffix => url.hostname.endsWith(suffix)))
  if (!allowed) throw new PushError(400, 'A valid push subscription is required.')
  // web-push re-parses with url.parse, so also require that it sees the same destination in the exact string we send.
  const seen = legacyParse(url.href)
  if (seen.protocol !== 'https:' || seen.hostname !== url.hostname || seen.port || seen.auth) throw new PushError(400, 'A valid push subscription is required.')
  return url.href
}

/** Per-instance limit on scheduled alerts; the durable one is in _quota.ts. */
export function checkAlertRate(userId: string, now = Date.now()) {
  const recent = (recentAlerts.get(userId) ?? []).filter(time => now - time < 60_000)
  if (recent.length >= MAX_ALERTS_PER_MINUTE) throw new PushError(429, 'Too many rest alerts at once. Try again in a minute.')
  recent.push(now); recentAlerts.set(userId, recent)
}

/** Validates the request body; throws PushError(400) when anything is off. */
export function parseRestAlert(body: unknown, now = Date.now()): RestAlertRequest {
  const value = (typeof body === 'string' ? JSON.parse(body) : body) as Partial<RestAlertRequest> | null
  const sub = value?.subscription
  if (!sub || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys?.auth !== 'string' || sub.keys.p256dh.length > 200 || sub.keys.auth.length > 100) throw new PushError(400, 'A valid push subscription is required.')
  const endpoint = pushEndpoint(sub.endpoint)
  if (typeof value.alertId !== 'string' || !value.alertId || value.alertId.length > 120) throw new PushError(400, 'A valid alert id is required.')
  if (typeof value.dueAt !== 'number' || !Number.isFinite(value.dueAt) || value.dueAt < now - 30_000 || value.dueAt > now + MAX_DELAY_MS) throw new PushError(400, 'The alert time must be within the next 15 minutes.')
  const name = typeof value.name === 'string' ? value.name.slice(0, 80) : ''
  return { subscription: { endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } }, alertId: value.alertId, dueAt: value.dueAt, name }
}

export function bearerToken(req: { headers: Record<string, unknown> }) {
  const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : ''
  return header.startsWith('Bearer ') ? header.slice(7) : ''
}

/** Looks the user up with their own token, so a stale or cancelled alert can be detected. */
export async function fetchUser(token: string, env: Record<string, string | undefined> = process.env): Promise<AuthUser> {
  const url = env.VITE_SUPABASE_URL, key = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) throw new PushError(503, 'Sign-in is not configured.')
  if (!token) throw new PushError(401, 'Sign in to schedule rest alerts.')
  const response = await fetch(`${url}/auth/v1/user`, { signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, apikey: key } })
  if (!response.ok) throw new PushError(401, 'Your sign-in has expired.')
  const user = await response.json() as AuthUser
  if (!user.id) throw new PushError(401, 'Your sign-in could not be verified.')
  return user
}

export async function sendRestPush(alert: RestAlertRequest, env: Record<string, string | undefined> = process.env) {
  const publicKey = env.VITE_VAPID_PUBLIC_KEY, privateKey = env.VAPID_PRIVATE_KEY
  if (!publicKey || !privateKey) throw new PushError(503, 'Push notifications are not configured.')
  webpush.setVapidDetails('https://optimal-lifts.vercel.app', publicKey, privateKey)
  const body = alert.name ? `Ready for your next ${alert.name} set.` : 'Ready for your next set.'
  await webpush.sendNotification(alert.subscription, JSON.stringify({ title: 'Rest complete', body }), { TTL: 60, urgency: 'high', timeout: 10_000 })
}

/** Signature proving that this server, not the user, is continuing an alert that was already counted. */
function handOffSignature(alert: RestAlertRequest, userId: string, env: Record<string, string | undefined>) {
  const { endpoint, keys } = alert.subscription
  return env.VAPID_PRIVATE_KEY && createHmac('sha256', env.VAPID_PRIVATE_KEY)
    .update(JSON.stringify(['rest-alert-hand-off', userId, endpoint, keys.p256dh, keys.auth, alert.alertId, alert.dueAt, alert.name])).digest('hex')
}

export function isHandOff(signature: unknown, alert: RestAlertRequest, userId: string, env: Record<string, string | undefined> = process.env) {
  const expected = handOffSignature(alert, userId, env)
  if (!expected || typeof signature !== 'string') return false
  const given = Buffer.from(signature), wanted = Buffer.from(expected)
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}

/** This app's own address, from Vercel's settings rather than the request, because the user's token is sent there. */
export function appHost(env: Record<string, string | undefined> = process.env) {
  return (env.VERCEL_ENV === 'preview' ? env.VERCEL_URL : env.VERCEL_PROJECT_PRODUCTION_URL) || 'optimal-lifts.vercel.app'
}

/** Continues an alert in a fresh invocation; throws when that invocation does not accept it. */
export async function handOffAlert(alert: RestAlertRequest, token: string, userId: string, env: Record<string, string | undefined> = process.env) {
  const response = await fetch(`https://${appHost(env)}/api/rest-alert`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-rest-alert-hand-off': handOffSignature(alert, userId, env) ?? '' },
    body: JSON.stringify(alert),
  })
  if (!response.ok) throw new Error(`hand-off was refused with status ${response.status}`)
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Waits until the alert is due, then sends it if it is still the user's current alert.
 * When the wait is longer than one invocation allows, `handOff` continues it in a fresh one.
 */
export async function runRestAlert(alert: RestAlertRequest, token: string, handOff: () => Promise<unknown>, env: Record<string, string | undefined> = process.env, now = Date.now) {
  const start = now()
  const wait = Math.max(0, Math.min(alert.dueAt - start, HOP_MS))
  await sleep(wait)
  if (alert.dueAt - now() > 1_000) { await handOff(); return 'handed-off' as const }
  const user = await fetchUser(token, env)
  if (user.user_metadata?.rest_alert?.id !== alert.alertId) return 'cancelled' as const
  await sendRestPush(alert, env)
  return 'sent' as const
}
