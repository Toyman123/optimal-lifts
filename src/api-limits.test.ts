import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import coach, { generateCoachReply, type CoachSession } from '../api/coach'
import parse, { extractWorkout } from '../api/parse'
import { consumeQuota } from '../api/_quota'

const exercises = [{ id: 'press', name: 'Incline DB Press', aliases: [], bodyweight: false }]
const extracted = { exercises: [{ name: 'Incline DB Press', sets: [{ weight: 70, reps: 7 }] }], issues: [] }
const session = (comment: string): CoachSession => ({
  date: '2026-01-01',
  routine: 'Push',
  orderKind: 'unknown',
  exercises: [],
  comment,
})
let user = 0

/** Fakes sign-in, the quota function and Gemini, and records which were called. */
function mockServices(quota: () => Response | Promise<Response>) {
  const id = `user-${++user}`
  const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
    if (input.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ id }))
    if (input.endsWith('/rpc/consume_api_quota')) return quota()
    return new Response(
      JSON.stringify({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(extracted) }] } }],
      }),
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  return {
    fetchMock,
    geminiCalls: () => fetchMock.mock.calls.filter(([url]) => url.includes('generativelanguage')).length,
  }
}
async function call(handler: typeof coach, body: unknown) {
  const response = { status: vi.fn(), json: vi.fn() }
  response.status.mockReturnValue(response)
  await handler({ method: 'POST', headers: { authorization: 'Bearer token' }, body }, response)
  return { status: response.status.mock.calls[0][0], body: response.json.mock.calls[0][0] }
}

beforeEach(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.example.com')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'pk')
  vi.stubEnv('GEMINI_API_KEY', 'test-key')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe.each([
  ['coach', coach, { question: 'How am I doing?', sessions: [] }],
  ['parse', parse, { note: 'seventy for seven', exercises }],
] as const)('%s per-user limit', (kind, handler, body) => {
  it('counts the request with the user’s own token, then calls Gemini', async () => {
    const { fetchMock, geminiCalls } = mockServices(() => new Response('"ok"'))
    expect((await call(handler, body)).status).toBe(200)
    expect(geminiCalls()).toBe(1)
    const [, init] = fetchMock.mock.calls.find(([url]) => url.includes('/rpc/'))!
    expect(JSON.parse(String(init?.body))).toEqual({ p_kind: kind })
    expect(init?.headers).toMatchObject({ authorization: 'Bearer token', apikey: 'pk' })
  })
  it('keeps working when the migration has not been run', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { geminiCalls } = mockServices(() => new Response(JSON.stringify({ code: 'PGRST202' }), { status: 404 }))
    expect((await call(handler, body)).status).toBe(200)
    expect(geminiCalls()).toBe(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('002_api_usage_limits.sql'))
  })
  it.each([
    ['the minute limit', () => new Response('"minute"'), 429, 'RATE_LIMITED'],
    ['the daily limit', () => new Response('"day"'), 429, 'DAILY_LIMIT'],
    [
      'a 404 for another reason',
      () => new Response(JSON.stringify({ code: '42883' }), { status: 404 }),
      503,
      'LIMIT_UNAVAILABLE',
    ],
    ['a 404 that is not JSON', () => new Response('<h1>Not found</h1>', { status: 404 }), 503, 'LIMIT_UNAVAILABLE'],
    ['a database error', () => new Response('{}', { status: 500 }), 503, 'LIMIT_UNAVAILABLE'],
    ['a network failure', () => Promise.reject(new Error('offline')), 503, 'LIMIT_UNAVAILABLE'],
    ['an unexpected answer', () => new Response('null'), 503, 'LIMIT_UNAVAILABLE'],
  ])('does not call Gemini after %s', async (_name, quota, status, code) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { geminiCalls } = mockServices(quota)
    expect(await call(handler, body)).toMatchObject({ status, body: { code } })
    expect(geminiCalls()).toBe(0)
  })
})

it('reports missing configuration instead of allowing the request', async () => {
  expect(await consumeQuota('Bearer token', 'coach', {})).toBe('unavailable')
})

it('counts days in UTC, because a caller can choose the session time zone', () => {
  const sql = readFileSync('supabase/migrations/002_api_usage_limits.sql', 'utf8').replace(/--.*$/gm, '')
  expect(sql).not.toMatch(
    /\b(current_date|current_time|localtime|localtimestamp|date_trunc)\b|current_timestamp|now\(\)::/i,
  )
  expect(sql.match(/\(now\(\) at time zone 'utc'\)::date/g)).toHaveLength(2)
})

describe('Gemini input size', () => {
  const sentPrompt = (fetchMock: ReturnType<typeof mockServices>['fetchMock']) =>
    JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).contents[0].parts[0].text as string

  it('sends a full 30-session history unchanged', async () => {
    const { fetchMock } = mockServices(() => new Response('"ok"'))
    const sets = Array.from({ length: 4 }, () => ({ weight: 100, reps: 10, bodyweight: false }))
    const sessions = Array.from({ length: 30 }, () => ({
      ...session('felt strong'),
      exercises: Array.from({ length: 10 }, (_, position) => ({ name: 'Incline Dumbbell Press', position, sets })),
    }))
    await generateCoachReply({ question: 'Progress?', sessions }, 'test-key')
    expect(sentPrompt(fetchMock)).toContain(JSON.stringify(sessions))
  })
  it('drops the oldest sessions once the history is too large', async () => {
    const { fetchMock } = mockServices(() => new Response('"ok"'))
    await generateCoachReply(
      { question: 'Progress?', sessions: [session('newest'), session('x'.repeat(4_000_000)), session('oldest')] },
      'test-key',
    )
    const prompt = sentPrompt(fetchMock)
    expect(prompt.length).toBeLessThan(125_000)
    expect(prompt).toContain('newest')
    expect(prompt).not.toContain('oldest')
  })
  it.each([
    ['a huge exercise name', [{ ...exercises[0], name: 'x'.repeat(301) }]],
    ['a huge alias', [{ ...exercises[0], aliases: ['x'.repeat(301)] }]],
    ['too many aliases', [{ ...exercises[0], aliases: Array(10_000).fill('press') }]],
  ])('rejects %s before contacting Gemini', async (_name, routine) => {
    const { geminiCalls } = mockServices(() => new Response('"ok"'))
    await expect(extractWorkout({ note: 'press', exercises: routine }, 'test-key')).rejects.toMatchObject({
      status: 400,
      code: 'ROUTINE_TOO_LARGE',
    })
    expect(geminiCalls()).toBe(0)
  })
})
