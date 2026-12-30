import { useState } from 'react'
import { ArrowRight } from '@phosphor-icons/react'
import type { CloudState } from './cloud'
import { isNative } from './native'
import { DumbbellMark, Pressable } from './ui'

export function AccountSignIn({ cloud, onDeviceOnly }: { cloud: CloudState; onDeviceOnly?: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    try {
      await action()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign-in failed. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const signUp = () => {
    if (!/\S@\S/.test(email) || password.length < 6)
      return setMessage('Enter your email and a password of at least 6 characters, then tap Create account.')
    return run(async () => {
      if (await cloud.signUpWithPassword(email, password))
        setMessage('Check your email to confirm your account, then sign in.')
    })
  }
  const forgot = () => {
    if (!/\S@\S/.test(email)) return setMessage('Enter your email first, then tap Forgot password.')
    return run(async () => {
      await cloud.sendPasswordReset(email)
      setMessage('If that email has an account, a reset link is on its way.')
    })
  }
  return (
    <form
      className="account-form"
      onSubmit={event => {
        event.preventDefault()
        void run(() => cloud.signInWithPassword(email, password))
      }}
    >
      <p>Your workouts save to your account and follow you to every device.</p>
      <label>
        Email
        <input
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          required
          value={email}
          onChange={event => setEmail(event.target.value)}
        />
      </label>
      <label>
        Password
        <input
          type="password"
          minLength={6}
          autoComplete="current-password"
          required
          value={password}
          onChange={event => setPassword(event.target.value)}
        />
      </label>
      {message && <p role="status">{message}</p>}
      <div>
        <button className="primary-button" disabled={busy}>
          {busy ? 'Connecting…' : 'Sign in'}
        </button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void signUp()}>
          Create account
        </button>
        {cloud.googleEnabled && !isNative && (
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => void run(cloud.signInWithGoogle)}
          >
            Continue with Google
          </button>
        )}
      </div>
      <button type="button" className="text-link account-skip" disabled={busy} onClick={() => void forgot()}>
        Forgot password?
      </button>
      {onDeviceOnly && (
        <button type="button" className="text-link account-skip" onClick={onDeviceOnly}>
          Use without an account
        </button>
      )}
      {!isNative && !onDeviceOnly && (
        <a className="text-link account-skip" href="/demo">
          Try the demo first <ArrowRight />
        </a>
      )}
    </form>
  )
}

function NewPassword({ cloud }: { cloud: CloudState }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  return (
    <form
      className="account-form"
      onSubmit={event => {
        event.preventDefault()
        setBusy(true)
        cloud
          .setNewPassword(password)
          .catch(error => setMessage(error instanceof Error ? error.message : 'Could not save the new password.'))
          .finally(() => setBusy(false))
      }}
    >
      <p>Choose a new password for {cloud.email}.</p>
      <label>
        New password
        <input
          type="password"
          minLength={6}
          autoComplete="new-password"
          required
          value={password}
          onChange={event => setPassword(event.target.value)}
        />
      </label>
      {message && <p role="alert">{message}</p>}
      <div>
        <button className="primary-button" disabled={busy}>
          Save password
        </button>
      </div>
    </form>
  )
}

export function AuthGate({ cloud, onDeviceOnly }: { cloud: CloudState; onDeviceOnly?: () => void }) {
  const loading = cloud.configured && (!cloud.authReady || (cloud.email && !cloud.hydrated && cloud.status !== 'error'))
  return (
    <div className="auth-gate">
      <div className="auth-card panel">
        {isNative ? (
          <span className="brand-lockup">
            <DumbbellMark size={28} />
            <span>OptimalLifts</span>
          </span>
        ) : (
          <a className="brand-lockup" href="/" aria-label="Optimal Lifts home">
            <DumbbellMark size={28} />
            <span>OptimalLifts</span>
          </a>
        )}
        {!cloud.configured ? (
          <>
            <p className="auth-loading">Accounts aren’t available right now.</p>
            {onDeviceOnly ? (
              <Pressable className="primary-button" onClick={onDeviceOnly}>
                Use without an account
              </Pressable>
            ) : (
              <a className="text-link" href="/demo">
                Try the demo
              </a>
            )}
          </>
        ) : cloud.recovering && cloud.email ? (
          <NewPassword cloud={cloud} />
        ) : loading ? (
          <p role="status" className="auth-loading">
            {cloud.email ? 'Loading your workouts…' : 'Connecting…'}
          </p>
        ) : cloud.email ? (
          <div className="auth-error">
            <p role="alert" className="cloud-message error">
              {cloud.message ?? 'Could not load your workouts.'}
            </p>
            <div className="sheet-footer">
              <Pressable className="secondary-button" onClick={() => void cloud.signOut()}>
                Sign out
              </Pressable>
              <Pressable className="primary-button" onClick={cloud.retry}>
                Try again
              </Pressable>
            </div>
          </div>
        ) : (
          <>
            {cloud.status === 'error' && cloud.message && (
              <p role="alert" className="cloud-message error">
                {cloud.message}
              </p>
            )}
            <AccountSignIn cloud={cloud} onDeviceOnly={onDeviceOnly} />
          </>
        )}
      </div>
    </div>
  )
}
