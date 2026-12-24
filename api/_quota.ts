// Durable per-user limits, counted in Supabase by supabase/migrations/002_api_usage_limits.sql.
// The leading underscore keeps Vercel from deploying this file as its own function.
export type QuotaKind = 'coach' | 'parse' | 'rest_alert'
export type QuotaResult = 'ok' | 'minute' | 'day' | 'unavailable'

/** Counts one request against the signed-in user's own allowance, using their own token. */
export async function consumeQuota(authorization: string, kind: QuotaKind, env: Record<string, string | undefined> = process.env): Promise<QuotaResult> {
  const url = env.VITE_SUPABASE_URL, key = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) return 'unavailable'
  try {
    const response = await fetch(`${url}/rest/v1/rpc/consume_api_quota`, {
      method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', authorization, apikey: key }, body: JSON.stringify({ p_kind: kind }),
    })
    // 404 means the migration has not been run yet: carry on with only the in-memory limit.
    if (response.status === 404) return 'ok'
    if (!response.ok) return 'unavailable'
    const result = await response.json()
    return result === 'ok' || result === 'minute' || result === 'day' ? result : 'unavailable'
  } catch { return 'unavailable' }
}
