import { createECDH, randomBytes } from 'node:crypto'
import https from 'node:https'
import webpush from 'web-push'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOP_MS, PushError, parseRestAlert, pushEndpoint, runRestAlert, sendRestPush } from './_push'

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
    'https://.push.apple.com/', 'https://a..push.apple.com/', 'https://-a.push.apple.com/', 'https://a_b.push.apple.com/',
    'https://', '', undefined, { href: 'https://fcm.googleapis.com/' }, `https://fcm.googleapis.com/${'x'.repeat(2048)}`,
  ])('rejects %s', endpoint => expect(() => pushEndpoint(endpoint)).toThrow(PushError))

  it('normalizes a URL that other parsers could read as a different host', () => {
    expect(pushEndpoint('https://fcm.googleapis.com\\@example.com/')).toBe('https://fcm.googleapis.com/@example.com/')
  })
})

describe('where web-push really connects', () => {
  const device = createECDH('prime256v1'); device.generateKeys()
  const keys = { p256dh: device.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') }
  const vapid = webpush.generateVAPIDKeys()
  const pushEnv = { VITE_VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey }
  /** Sends through the real library with the network replaced, and returns the host it tried to reach. */
  async function connectedHost(endpoint: string, validate: boolean) {
    const request = vi.spyOn(https, 'request').mockImplementation((() => { throw new Error('no network') }) as never)
    const body = { subscription: { endpoint, keys }, alertId: 'x', dueAt: Date.now(), name: '' }
    try {
      const alert = validate ? parseRestAlert(body) : body
      await sendRestPush(alert, pushEnv).catch(() => undefined)
      return (request.mock.calls[0]?.[0] as unknown as { hostname?: string })?.hostname
    } finally { request.mockRestore() }
  }
  // The six characters url.parse treats as the end of a host, plus the full-width forms that normalize to them.
  const separators = [';', "'", '`', '{', '}', '"', '；', '＇', '｀', '｛', '｝', '＂']
  it.each(separators)('refuses a host hidden before %s', async separator => {
    for (const suffix of ['.push.apple.com', '.notify.windows.com']) {
      await expect(connectedHost(`https://internal.example.com${separator}${suffix}/admin`, true)).rejects.toThrow(PushError)
    }
  })
  it('would reach the hidden host without the check', async () => {
    expect(await connectedHost('https://internal.example.com;.push.apple.com/admin', false)).toBe('internal.example.com')
  })
  it.each(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'wns2-by3p.notify.windows.com'])('reaches %s', async host => {
    expect(await connectedHost(`https://${host}/abc?token=a%2bb`, true)).toBe(host)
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
