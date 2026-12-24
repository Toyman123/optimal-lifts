import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.hoisted(() => ({ setVapidDetails: vi.fn(), sendNotification: vi.fn(async () => undefined) }))
const waitUntil = vi.hoisted(() => vi.fn())
vi.mock('web-push', () => ({ default: push }))
vi.mock('@vercel/functions', () => ({ waitUntil }))

import handler from '../api/rest-alert'
import { HOP_MS, appHost } from '../api/_push'

const keys = { p256dh: 'p', auth: 'a' }
let user = 0

function mockServices(quota: () => Response, signedIn = true) {
  const id = `alert-user-${++user}`
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/auth/v1/user')) return signedIn ? new Response(JSON.stringify({ id, user_metadata: { rest_alert: { id: 'mine' } } })) : new Response('{}', { status: 401 })
    return quota()
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
async function call(endpoint: string, authorization?: string, dueAt = Date.now(), extra: Record<string, unknown> = {}) {
  const response = { status: vi.fn(), json: vi.fn() }
  response.status.mockReturnValue(response)
  await handler({ method: 'POST', headers: { host: 'attacker.example.com', authorization, ...extra }, body: { subscription: { endpoint, keys }, alertId: 'mine', dueAt, name: 'Bench' } }, response)
  return response.status.mock.calls[0][0]
}
const good = 'https://fcm.googleapis.com/fcm/send/abc'

beforeEach(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.example.com')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'pk')
  vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'public')
  vi.stubEnv('VAPID_PRIVATE_KEY', 'private')
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'lifts.example.com')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  waitUntil.mockClear(); push.sendNotification.mockClear()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('rest alert endpoint', () => {
  it.each([['"ok"', 200], ['{"code":"PGRST202"}', 404], ['{}', 500]])('sends to a real push service (quota answer %s, status %i)', async (body, status) => {
    mockServices(() => new Response(body, { status }))
    expect(await call(good, 'Bearer token')).toBe(202)
    await waitUntil.mock.calls[0][0]
    expect(push.sendNotification).toHaveBeenCalledOnce()
    expect(push.sendNotification).toHaveBeenCalledWith(expect.objectContaining({ endpoint: good }), expect.any(String), expect.objectContaining({ timeout: 10_000 }))
  })
  it('requires sign-in', async () => {
    mockServices(() => new Response('"ok"'), false)
    expect(await call(good)).toBe(401)
    expect(await call(good, 'Bearer expired')).toBe(401)
    expect(waitUntil).not.toHaveBeenCalled()
  })
  it('refuses other hosts without making any request', async () => {
    const fetchMock = mockServices(() => new Response('"ok"'))
    expect(await call('https://internal.example.com/admin', 'Bearer token')).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(waitUntil).not.toHaveBeenCalled()
  })
  it.each(['"day"', '"minute"'])('schedules nothing when the quota answers %s', async body => {
    mockServices(() => new Response(body))
    expect(await call(good, 'Bearer token')).toBe(429)
    expect(waitUntil).not.toHaveBeenCalled()
  })
  it('limits one user to 30 alerts a minute even without the migration', async () => {
    mockServices(() => new Response('{"code":"PGRST202"}', { status: 404 }))
    const statuses = []
    for (let i = 0; i < 31; i++) statuses.push(await call(good, 'Bearer token'))
    await Promise.all(waitUntil.mock.calls.map(([work]) => work))
    expect(statuses.filter(status => status === 202)).toHaveLength(30)
    expect(statuses[30]).toBe(429)
  })

  describe('rests longer than one invocation', () => {
    const quotaCalls = (fetchMock: ReturnType<typeof mockServices>) => fetchMock.mock.calls.filter(([url]) => url.includes('/rpc/')).length
    async function startLongRest(answer = 202) {
      vi.useFakeTimers()
      const fetchMock = mockServices(() => new Response('"ok"'))
      const services = fetchMock.getMockImplementation()!
      fetchMock.mockImplementation(async url => url.endsWith('/api/rest-alert') ? new Response('{}', { status: answer }) : services(url))
      const dueAt = Date.now() + HOP_MS + 60_000
      expect(await call(good, 'Bearer token', dueAt)).toBe(202)
      await vi.advanceTimersByTimeAsync(HOP_MS)
      await waitUntil.mock.calls[0][0]
      const [url, init] = fetchMock.mock.calls.find(([url]) => url.endsWith('/api/rest-alert')) as unknown as [string, RequestInit]
      return { fetchMock, dueAt, url, signature: (init.headers as Record<string, string>)['x-rest-alert-hand-off'] }
    }
    it('continues at the configured address, not the Host header, and is counted once', async () => {
      const { fetchMock, dueAt, url, signature } = await startLongRest()
      expect(url).toBe('https://lifts.example.com/api/rest-alert')
      expect(quotaCalls(fetchMock)).toBe(1)
      expect(await call(good, 'Bearer token', dueAt, { 'x-rest-alert-hand-off': signature })).toBe(202)
      expect(quotaCalls(fetchMock)).toBe(1)
      await vi.advanceTimersByTimeAsync(60_000)
      await waitUntil.mock.calls[1][0]
      expect(push.sendNotification).toHaveBeenCalledOnce()
    })
    it('counts a request whose hand-off signature is forged, or copied to another alert or user', async () => {
      const { fetchMock, dueAt, signature } = await startLongRest()
      await call(good, 'Bearer token', dueAt, { 'x-rest-alert-hand-off': 'x'.repeat(64) })
      await call(good, 'Bearer token', dueAt + 1, { 'x-rest-alert-hand-off': signature })
      expect(quotaCalls(fetchMock)).toBe(3)
      const other = mockServices(() => new Response('"ok"'))
      await call(good, 'Bearer token', dueAt, { 'x-rest-alert-hand-off': signature })
      expect(quotaCalls(other)).toBe(1)
    })
    it('logs a refused hand-off', async () => {
      await startLongRest(429)
      expect(console.error).toHaveBeenCalledWith('rest alert failed', expect.stringContaining('429'))
    })
  })
  it('picks the preview address only on preview deployments', () => {
    const env = { VERCEL_URL: 'preview.example.com', VERCEL_PROJECT_PRODUCTION_URL: 'lifts.example.com' }
    expect(appHost({ ...env, VERCEL_ENV: 'preview' })).toBe('preview.example.com')
    expect(appHost({ ...env, VERCEL_ENV: 'production' })).toBe('lifts.example.com')
    expect(appHost({})).toBe('optimal-lifts.vercel.app')
  })
})
