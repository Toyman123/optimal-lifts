import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOP_MS, PushError, parseRestAlert, pushEndpoint, runRestAlert } from './_push'

const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'p', auth: 'a' } }
const env = { VITE_SUPABASE_URL: 'https://db.example.com', VITE_SUPABASE_PUBLISHABLE_KEY: 'pk' }

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('parseRestAlert', () => {
  const now = 1_000_000
  it('accepts an alert due within 15 minutes', () => {
    expect(parseRestAlert({ subscription, alertId: 't1:1', dueAt: now + 90_000, name: 'Bench' }, now)).toMatchObject({ alertId: 't1:1', dueAt: now + 90_000, name: 'Bench' })
  })
  it('rejects alerts too far ahead, in the past, or with a non-https endpoint', () => {
    expect(() => parseRestAlert({ subscription, alertId: 'x', dueAt: now + 16 * 60_000, name: '' }, now)).toThrow(PushError)
    expect(() => parseRestAlert({ subscription, alertId: 'x', dueAt: now - 60_000, name: '' }, now)).toThrow(PushError)
    expect(() => parseRestAlert({ subscription: { ...subscription, endpoint: 'http://fcm.googleapis.com/fcm/send/abc' }, alertId: 'x', dueAt: now + 1000, name: '' }, now)).toThrow(PushError)
  })
})

describe('pushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://fcm.googleapis.com/wp/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc',
    'https://wns2-by3p.notify.windows.com/w/?token=a%2bb%3d',
  ])('accepts %s unchanged', endpoint => expect(pushEndpoint(endpoint)).toBe(endpoint))

  it.each([
    'https://example.com/abc', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://localhost/',
    'http://fcm.googleapis.com/abc', 'https://fcm.googleapis.com:8443/abc',
    'https://user:pass@fcm.googleapis.com/abc', 'https://fcm.googleapis.com@example.com/abc',
    'https://fcm.googleapis.com.example.com/abc', 'https://evilfcm.googleapis.com/abc', 'https://storage.googleapis.com/abc',
    'https://evilpush.apple.com/abc', 'https://push.apple.com.example.com/', 'https://evil-notify.windows.com/',
    'https://example.com/#.push.apple.com', 'https://example.com/?.notify.windows.com', 'https://example.com\\.push.apple.com/',
    'https://', '', undefined, { href: 'https://fcm.googleapis.com/' }, `https://fcm.googleapis.com/${'x'.repeat(2048)}`,
  ])('rejects %s', endpoint => expect(() => pushEndpoint(endpoint)).toThrow(PushError))

  it('normalizes a URL that other parsers could read as a different host', () => {
    expect(pushEndpoint('https://fcm.googleapis.com\\@example.com/')).toBe('https://fcm.googleapis.com/@example.com/')
  })
})

describe('runRestAlert', () => {
  const userWith = (id: string | null) => vi.fn(async () => new Response(JSON.stringify({ id: 'u1', user_metadata: { rest_alert: id ? { id } : null } })))

  it('skips the push when the alert was cancelled or replaced', async () => {
    vi.stubGlobal('fetch', userWith('other-alert'))
    const result = await runRestAlert({ subscription, alertId: 'mine', dueAt: Date.now(), name: 'Bench' }, 'token', vi.fn(), env)
    expect(result).toBe('cancelled')
  })

  it('hands off to a fresh invocation when the rest is longer than one allows', async () => {
    vi.useFakeTimers()
    const handOff = vi.fn(async () => undefined)
    const pending = runRestAlert({ subscription, alertId: 'mine', dueAt: Date.now() + HOP_MS + 60_000, name: 'Bench' }, 'token', handOff, env)
    await vi.advanceTimersByTimeAsync(HOP_MS)
    expect(await pending).toBe('handed-off')
    expect(handOff).toHaveBeenCalledOnce()
  })
})
