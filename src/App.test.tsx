import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from './App'
import { createSeedData } from './data'
import type { AppData } from './types'

const auth = vi.hoisted(() => ({ email: 'test@example.com' as string | undefined, signInWithPassword: vi.fn(async () => {}), signUpWithPassword: vi.fn(async () => true), signOut: vi.fn(async () => {}), retry: vi.fn(), recovering: false, sendPasswordReset: vi.fn(async () => {}), updatePassword: vi.fn(async () => {}) }))
vi.mock('./cloud', () => ({ getCloudAccessToken: vi.fn(), useCloudSync: () => ({ configured: true, authReady: true, hydrated: Boolean(auth.email), status: auth.email ? 'synced' : 'signed-out', googleEnabled: false, ...auth }) }))
const restTimer = vi.hoisted(() => ({ setTimer: vi.fn() }))
vi.mock('./useRestTimer', () => ({ useRestTimer: () => ({ timer: null, setTimer: restTimer.setTimer, restAlertsEnabled: false, enableRestAlerts: vi.fn(), disableRestAlerts: vi.fn(), testRestAlert: vi.fn() }) }))
const stored = (): AppData => JSON.parse(localStorage.getItem('optimal-lifts:data')!)
const navigate = (name: string) => fireEvent.click(screen.getAllByRole('button', { name })[0])

beforeEach(() => {
  auth.email = 'test@example.com'
  auth.recovering = false
  window.history.replaceState(null, '', '#dashboard')
  localStorage.clear()
  localStorage.setItem('optimal-lifts:data', JSON.stringify(createSeedData()))
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  window.scrollTo = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('workout app flows', () => {
  it('opens the website home and enters the tracker without losing in-page navigation', async () => {
    window.history.replaceState(null, '', '/')
    render(<App />)
    expect(screen.getByRole('heading', { name: /Built for/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Get started' }))
    await screen.findByRole('heading', { name: 'Dashboard.' })
    window.history.replaceState(null, '', '#main-content')
    fireEvent(window, new HashChangeEvent('hashchange'))
    expect(screen.getByRole('heading', { name: 'Dashboard.' })).toBeTruthy()
    navigate('Settings')
    await screen.findByRole('heading', { name: 'Account' })
    expect(screen.getByText('test@example.com')).toBeTruthy()
    expect(screen.queryByText('Cloud backup')).toBeNull()
    expect(window.location.hash).toBe('#settings')
  })

  it('logs a set from the note, saves once, finishes, and advances the rotation', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Start workout' }))
    const note = await screen.findByLabelText('Write it how you trained')
    fireEvent.change(note, { target: { value: (note as HTMLTextAreaElement).value + '\nIncline Chest Press 70x8' } })
    await waitFor(() => expect(stored().sessions).toHaveLength(1), { timeout: 3000 })
    expect(stored().sessions[0].exercises[0].sets[0]).toMatchObject({ weight: 70, reps: 8 })
    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    await screen.findByRole('heading', { name: 'Progress' })
    expect(stored().sessions).toHaveLength(1)
    expect(stored().draft).toBeUndefined()
    expect(stored().nextRoutineId).toBe('pull')
  })

  it('does not rewrite a saved session just by opening it, but saves a change', async () => {
    const saved = { id: 'saved', date: '2026-10-30', savedAt: '2026-10-30T12:00:00.000Z', routineId: 'push', routineName: 'Push', orderKind: 'one-off' as const, actualExerciseOrder: ['pec-deck'], exercises: [{ exerciseId: 'pec-deck', exerciseName: 'Pec Deck', position: 1, sets: [{ id: 'a', weight: 0, reps: 8, bodyweight: false }] }], rawNote: 'Pec Deck 135 lbs x 8' }
    const draft = { routineId: 'push', date: saved.date, note: saved.rawNote, order: ['pec-deck'], editingSessionId: 'saved', updatedAt: saved.savedAt }
    localStorage.setItem('optimal-lifts:data', JSON.stringify({ ...createSeedData(), sessions: [saved], draft }))
    window.history.replaceState(null, '', '#log')
    render(<App />)
    const note = await screen.findByLabelText('Write it how you trained')
    await new Promise(resolve => setTimeout(resolve, 1400))
    expect(stored().sessions).toEqual([saved])
    fireEvent.change(note, { target: { value: 'Pec Deck 135 lbs x 9' } })
    await waitFor(() => expect(stored().sessions[0].exercises[0].sets[0]).toMatchObject({ weight: 135, reps: 9 }), { timeout: 3000 })
    expect(stored().sessions).toHaveLength(1)
  })

  it.each(['renamed', 'archived', 'flagged'])('changes only the date of an old session when an exercise is %s', async kind => {
    const data = createSeedData()
    const raise = data.routines[0].exercises.find(exercise => exercise.id === 'lateral-raise')!
    if (kind === 'renamed') Object.assign(raise, { name: 'Cable Side Fly', aliases: [] })
    if (kind === 'archived') raise.archived = true
    const weight = kind === 'flagged' ? 10 : 20
    const saved = { id: 'saved', durationSeconds: 3600, date: '2026-10-30', savedAt: '2026-10-30T12:00:00.000Z', routineId: 'push', routineName: 'Push', orderKind: 'one-off' as const, actualExerciseOrder: ['pec-deck', 'lateral-raise'], exercises: [{ exerciseId: 'pec-deck', exerciseName: 'Pec Deck', position: 1, sets: [{ id: 'a', weight: 135, reps: 8, bodyweight: false }] }, { exerciseId: 'lateral-raise', exerciseName: 'Lateral Raise', position: 2, sets: [{ id: 'b', weight, reps: 12, bodyweight: false }] }], rawNote: `Pec Deck\n135x8\n\nLateral Raise\n${weight}x12` }
    localStorage.setItem('optimal-lifts:data', JSON.stringify({ ...data, sessions: [saved], draft: { routineId: 'push', isHistorical: true, date: saved.date, note: saved.rawNote, order: saved.actualExerciseOrder, editingSessionId: 'saved', updatedAt: saved.savedAt } }))
    window.history.replaceState(null, '', '#log')
    render(<App />)
    fireEvent.change(await screen.findByLabelText('Workout date'), { target: { value: '2026-10-29' } })
    await waitFor(() => expect(stored().sessions[0].date).toBe('2026-10-29'), { timeout: 3000 })
    const moved = { ...saved, date: '2026-10-29', savedAt: expect.any(String) }
    expect(stored().sessions).toEqual([moved])
    if (kind !== 'flagged') {
      fireEvent.change(screen.getByLabelText('Write it how you trained'), { target: { value: saved.rawNote.replace('135x8', '135x9') } })
      await waitFor(() => expect(stored().sessions[0].exercises[0].sets[0].reps).toBe(9), { timeout: 3000 })
      expect(stored().sessions[0]).toMatchObject({ durationSeconds: 3600, exercises: [{ exerciseId: 'pec-deck' }, { exerciseId: 'lateral-raise', exerciseName: 'Lateral Raise', sets: [{ weight: 20, reps: 12 }] }] })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Finish workout' }))
    await screen.findByRole('heading', { name: 'Progress' })
    expect(stored().sessions).toHaveLength(1)
    if (kind === 'flagged') expect(stored().sessions).toEqual([moved])
  }, 15000)

  it('starts the rest timer immediately for every logged set, including a retyped one', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Start workout' }))
    const note = await screen.findByLabelText('Write it how you trained')
    const base = (note as HTMLTextAreaElement).value
    fireEvent.change(note, { target: { value: base + '\nIncline Chest Press 70x8' } })
    expect(restTimer.setTimer).toHaveBeenCalledTimes(1)
    expect(restTimer.setTimer.mock.calls[0][0]).toMatchObject({ name: 'Incline Chest Press', running: true })
    fireEvent.change(note, { target: { value: base + '\nIncline Chest Press 70x' } })
    fireEvent.change(note, { target: { value: base + '\nIncline Chest Press 70x9' } })
    expect(restTimer.setTimer).toHaveBeenCalledTimes(2)
  })

  it('preserves a draft when navigating immediately after typing', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Start workout' }))
    const note = await screen.findByLabelText('Write it how you trained')
    fireEvent.change(note, { target: { value: 'Incline Chest Press 75x' } })
    navigate('Home')
    await screen.findByRole('heading', { name: 'Dashboard.' })
    expect(stored().draft?.note).toBe('Incline Chest Press 75x')
    fireEvent.click(screen.getByRole('button', { name: 'Continue workout' }))
    expect((await screen.findByLabelText('Write it how you trained') as HTMLTextAreaElement).value).toBe('Incline Chest Press 75x')
  })

  it('requires sign-in before showing the tracker', async () => {
    auth.email = undefined
    render(<App />)
    expect(await screen.findByLabelText('Email')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Dashboard.' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Start workout' })).toBeNull()
  })

  it('exposes working password sign-in and account creation', async () => {
    auth.email = undefined
    render(<App />)
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'test@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'example-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(auth.signInWithPassword).toHaveBeenCalledWith('test@example.com', 'example-password'))
    fireEvent.click(screen.getByRole('button', { name: 'New here? Create an account' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    await screen.findByText('Check your email to confirm your account, then sign in.')
    expect(auth.signUpWithPassword).toHaveBeenCalledOnce()
  })

  it('sends a password reset link from the sign-in screen', async () => {
    auth.email = undefined
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot password?' }))
    expect(screen.queryByLabelText('Password')).toBeNull()
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'lifter@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }))
    await screen.findByText(/a reset link is on its way/)
    expect(auth.sendPasswordReset).toHaveBeenCalledWith('lifter@example.com')
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }))
    expect(screen.getByLabelText('Password')).toBeTruthy()
  })

  it('asks for a new password after opening a reset link, even when signed in', async () => {
    auth.recovering = true
    render(<App />)
    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'new-password-1' } })
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'different-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }))
    await screen.findByText(/don’t match/)
    expect(auth.updatePassword).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'new-password-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }))
    await waitFor(() => expect(auth.updatePassword).toHaveBeenCalledWith('new-password-1'))
  })

  it('shows the push, pull, legs split and starts a day from it', async () => {
    render(<App />)
    navigate('Workouts')
    await screen.findByRole('heading', { name: 'Push · Pull · Legs' })
    for (const day of ['Push', 'Pull', 'Legs']) screen.getByRole('button', { name: `Start ${day}` })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Pull' }))
    expect((await screen.findByLabelText('Workout name') as HTMLInputElement).value).toBe('Pull')
  })
})
