import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core'
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics'
import { LocalNotifications } from '@capacitor/local-notifications'

/** True inside the iPhone app, false on the website. */
export const isNative = Capacitor.isNativePlatform()
/** The iPhone app has no server of its own, so it uses the website's. */
export const SITE = 'https://optimal-lifts.vercel.app'

export type AppleStatus = 'ready' | 'off' | 'downloading' | 'unsupported'
type WorkoutAIPlugin = {
  status(): Promise<{ status: AppleStatus }>
  read(options: {
    note: string
    exercises: { name: string; aliases: string[]; bodyweight: boolean }[]
  }): Promise<{ json: string }>
  coach(options: { question: string; facts: string }): Promise<{ answer: string }>
}
export const WorkoutAI = registerPlugin<WorkoutAIPlugin>('WorkoutAI')

export async function appleStatus(): Promise<AppleStatus> {
  if (!isNative) return 'unsupported'
  try {
    return (await WorkoutAI.status()).status
  } catch {
    return 'unsupported'
  }
}

export type ApiReply = { ok: boolean; body: Record<string, unknown> }
/** Calls the app's own server. In the iPhone app the request goes through iOS, not the web view. */
export async function callApi(path: string, token: string, data: unknown): Promise<ApiReply> {
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` }
  const unreachable = new Error('Can’t reach the server. Check your connection and try again.')
  try {
    if (isNative) {
      const reply = await CapacitorHttp.post({
        url: SITE + path,
        headers,
        data,
        connectTimeout: 10_000,
        readTimeout: 35_000,
      })
      const body = typeof reply.data === 'string' ? JSON.parse(reply.data) : reply.data
      return { ok: reply.status >= 200 && reply.status < 300, body }
    }
    const reply = await fetch(path, {
      method: 'POST',
      signal: AbortSignal.timeout(35_000),
      headers,
      body: JSON.stringify(data),
    })
    return { ok: reply.ok, body: await reply.json() }
  } catch {
    // Covers no connection, a timeout, and an error page where JSON was expected.
    throw unreachable
  }
}

export function tap(kind: 'light' | 'success' = 'light') {
  if (!isNative) return
  void (
    kind === 'success'
      ? Haptics.notification({ type: NotificationType.Success })
      : Haptics.impact({ style: ImpactStyle.Light })
  ).catch(() => undefined)
}

const REST_ALERT = 1
/** iOS shows this even when the app is closed or the phone is locked, which a web page can't do. */
export async function scheduleRestAlert(name: string, endAt: number) {
  if (!isNative) return
  try {
    if ((await LocalNotifications.requestPermissions()).display !== 'granted') return
    await LocalNotifications.schedule({
      notifications: [
        {
          id: REST_ALERT,
          title: 'Rest is over',
          body: `Next set: ${name}`,
          schedule: { at: new Date(endAt), allowWhileIdle: true },
        },
      ],
    })
  } catch {
    /* The countdown on screen still works. */
  }
}
export async function clearRestAlert() {
  if (isNative) await LocalNotifications.cancel({ notifications: [{ id: REST_ALERT }] }).catch(() => undefined)
}
