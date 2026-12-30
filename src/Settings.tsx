import { useState, type Dispatch, type SetStateAction } from 'react'
import { AnimatePresence } from 'framer-motion'
import { ArrowLeft, ArrowRight, Repeat, Sparkle, Trash, UserCircle } from '@phosphor-icons/react'
import { AccountSignIn } from './Account'
import type { CloudState } from './cloud'
import { createSeedData } from './data'
import { recordDeletions } from './merge'
import { isNative } from './native'
import { clearData } from './storage'
import { useAppleStatus } from './useAppleStatus'
import { ConfirmSheet, PageHeader, Pressable } from './ui'
import type { AppData } from './types'

const APPLE = {
  ready: ['Apple Intelligence is on', 'Your notes are read on this iPhone, even offline.'],
  off: [
    'Apple Intelligence is off',
    'Turn it on in the iPhone’s Settings to read notes on this phone. Until then, Gemini reads them if you’re signed in.',
  ],
  downloading: ['Apple Intelligence is downloading', 'Until it’s ready, Gemini reads your notes if you’re signed in.'],
  unsupported: ['Google Gemini reads your notes', 'This device doesn’t have Apple Intelligence.'],
} as const

type Props = {
  data: AppData
  setData: Dispatch<SetStateAction<AppData>>
  toast: (message: string) => void
  cloud: CloudState
  mode: 'account' | 'device' | 'demo'
}
export function Settings({ data, setData, toast, cloud, mode }: Props) {
  const [confirming, setConfirming] = useState<'routines' | 'all' | null>(null)
  const apple = useAppleStatus()
  const clear = () => {
    if (confirming === 'all') {
      if (mode !== 'demo') clearData()
      setData({
        ...createSeedData(),
        deleted: recordDeletions(
          data,
          data.sessions.map(session => session.id),
        ),
      })
    } else
      setData(current => {
        const starters = createSeedData().routines.map(starter => {
          const extra = current.routines
            .find(routine => routine.id === starter.id)
            ?.exercises.filter(item => !starter.exercises.some(own => own.id === item.id))
            .map(item => ({ ...item, archived: true }))
          return { ...starter, exercises: [...starter.exercises, ...(extra ?? [])] }
        })
        // Workouts with history are archived, not dropped, so that history can still be seen.
        const kept = current.routines
          .filter(
            routine =>
              !starters.some(item => item.id === routine.id) &&
              current.sessions.some(session => session.routineId === routine.id),
          )
          .map(routine => ({ ...routine, archived: true }))
        return { ...current, routines: [...starters, ...kept], draft: undefined, drafts: undefined }
      })
    toast(confirming === 'all' ? 'All data cleared' : 'Workouts reset')
    setConfirming(null)
  }
  return (
    <div className="page">
      <PageHeader title="Settings" />
      <section className="settings-group">
        <div className="settings-title">
          <h2>Account</h2>
        </div>
        {mode === 'demo' ? (
          <div className="cloud-account">
            <span className="settings-icon">
              <UserCircle weight="fill" />
            </span>
            <div>
              <strong>You’re in the demo</strong>
              <small>
                Nothing here is saved. <a href="/app">Create an account</a> to keep your workouts.
              </small>
            </div>
          </div>
        ) : mode === 'device' ? (
          <>
            <p className="settings-text">
              Your workouts are only on this device. Sign in to back them up; they’ll move to your account.
            </p>
            <AccountSignIn cloud={cloud} onDeviceOnly={undefined} />
          </>
        ) : (
          <>
            <div className="cloud-account">
              <span className="settings-icon">
                <UserCircle weight="fill" />
              </span>
              <div>
                <strong>{cloud.email ?? 'Offline'}</strong>
                <small>
                  {cloud.offline || cloud.status === 'error'
                    ? 'Saved on this device, not in your account yet'
                    : cloud.status === 'syncing'
                      ? 'Saving…'
                      : 'All changes saved'}
                </small>
              </div>
            </div>
            {cloud.status === 'error' && cloud.message && (
              <>
                <p role="alert" className="cloud-message error">
                  {cloud.message}
                </p>
                <Pressable className="settings-row" onClick={cloud.retry}>
                  <span className="settings-icon">
                    <Repeat />
                  </span>
                  <div>
                    <strong>Try again</strong>
                    <small>Reconnect to your account</small>
                  </div>
                  <ArrowRight />
                </Pressable>
              </>
            )}
            <Pressable className="settings-row" onClick={() => void cloud.signOut()}>
              <span className="settings-icon">
                <ArrowLeft />
              </span>
              <div>
                <strong>Sign out</strong>
                <small>
                  {cloud.offline || cloud.status === 'error'
                    ? 'Unsaved workouts stay here until you sign back in'
                    : 'Removes your workouts from this device'}
                </small>
              </div>
              <ArrowRight />
            </Pressable>
          </>
        )}
      </section>
      {isNative && (
        <section className="settings-group">
          <div className="settings-title">
            <h2>AI</h2>
          </div>
          <div className="cloud-account">
            <span className="settings-icon">
              <Sparkle weight="fill" />
            </span>
            <div>
              <strong>{APPLE[apple][0]}</strong>
              <small>{APPLE[apple][1]}</small>
            </div>
          </div>
        </section>
      )}
      <section className="settings-group danger-zone">
        <div className="settings-title">
          <h2>Reset</h2>
        </div>
        <button className="settings-row" onClick={() => setConfirming('routines')}>
          <span className="settings-icon">
            <Repeat />
          </span>
          <div>
            <strong>Reset workouts</strong>
            <small>Back to Push, Pull and Legs. Your history stays.</small>
          </div>
          <ArrowRight />
        </button>
        <button className="settings-row danger" onClick={() => setConfirming('all')}>
          <span className="settings-icon">
            <Trash />
          </span>
          <div>
            <strong>Clear everything</strong>
            <small>Workouts, history and drafts</small>
          </div>
          <ArrowRight />
        </button>
      </section>
      <AnimatePresence>
        {confirming && (
          <ConfirmSheet
            title={confirming === 'all' ? 'Clear everything?' : 'Reset your workouts?'}
            text={
              confirming === 'all'
                ? 'Every saved workout and draft will be removed from this device and your account. This can’t be undone.'
                : 'Your exercise lists go back to the starters. Every set you logged stays in your history, but any workout you haven’t finished is closed.'
            }
            action={confirming === 'all' ? 'Clear everything' : 'Reset workouts'}
            onConfirm={clear}
            onClose={() => setConfirming(null)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
