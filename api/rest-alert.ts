import { waitUntil } from '@vercel/functions'
import { consumeQuota } from './_quota.js'
import { PushError, bearerToken, checkAlertRate, fetchUser, handOffAlert, isHandOff, parseRestAlert, runRestAlert } from './_push.js'

/** Schedules a rest-complete push notification so it arrives even when the phone is locked. */
export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Use POST.' })
  try {
    const alert = parseRestAlert(req.body)
    const token = bearerToken(req)
    const user = await fetchUser(token)
    // A long rest continues in a second invocation, which was already counted by the first.
    if (!isHandOff(req.headers['x-rest-alert-hand-off'], alert, user.id)) {
      checkAlertRate(user.id)
      const quota = await consumeQuota(`Bearer ${token}`, 'rest_alert')
      // Alerts cost nothing to send, so if the durable limit cannot be checked ('unavailable') the in-memory one is enough.
      if (quota === 'minute' || quota === 'day') throw new PushError(429, 'Too many rest alerts. Try again later.')
    }
    const handOff = () => handOffAlert(alert, token, user.id)
    waitUntil(runRestAlert(alert, token, handOff).catch(error => console.error('rest alert failed', error instanceof Error ? error.message : error)))
    res.status(202).json({ scheduled: true })
  } catch (error) {
    const known = error instanceof PushError ? error : new PushError(400, 'Could not schedule the alert.')
    res.status(known.status).json({ message: known.message })
  }
}
