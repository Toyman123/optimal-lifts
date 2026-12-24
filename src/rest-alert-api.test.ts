import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.hoisted(() => ({ setVapidDetails: vi.fn(), sendNotification: vi.fn(async () => undefined) }))
const waitUntil = vi.hoisted(() => vi.fn())
vi.mock('web-push', () => ({ default: push }))
vi.mock('@vercel/functions', () => ({ waitUntil }))

import handler from '../api/rest-alert'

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
async function call(endpoint: string, authorization?: string) {
  const response = { status: vi.fn(), json: vi.fn() }
  response.status.mockReturnValue(response)
  await handler({ method: 'POST', headers: { host: 'app.example.com', authorization }, body: { subscription: { endpoint, keys }, alertId: 'mine', dueAt: Date.now(), name: 'Bench' } }, response)
  return response.status.mock.calls[0][0]
}
const good = 'https://fcm.googleapis.com/fcm/send/abc'

beforeEach(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.example.com')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'pk')
  vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'public')
  vi.stubEnv('VAPID_PRIVATE_KEY', 'private')
  waitUntil.mockClear(); push.sendNotification.mockClear()
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('rest alert endpoint', () => {
  it.each([['"ok"', 200], ['{}', 404]])('sends to a real push service (quota answer %s, status %i)', async (body, status) => {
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
  it.each([['"day"', 200, 429], ['"minute"', 200, 429], ['{}', 500, 503]])('schedules nothing when the quota answers %s with status %i', async (body, status, expected) => {
    mockServices(() => new Response(body, { status }))
    expect(await call(good, 'Bearer token')).toBe(expected)
    expect(waitUntil).not.toHaveBeenCalled()
  })
  it('limits one user to 30 alerts a minute even without the migration', async () => {
    mockServices(() => new Response('{}', { status: 404 }))
    const statuses = []
    for (let i = 0; i < 31; i++) statuses.push(await call(good, 'Bearer token'))
    expect(statuses.filter(status => status === 202)).toHaveLength(30)
    expect(statuses[30]).toBe(429)
  })
})
