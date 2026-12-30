import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Barbell, ChartLineUp, ChatCircleText, Check, Gear, House, Play, UserCircle } from '@phosphor-icons/react'
import { useEffect, useRef, useState } from 'react'
import { AuthGate } from './Account'
import { useCloudSync } from './cloud'
import { Coach } from './Coach'
import { Dashboard } from './Dashboard'
import { createDemoData } from './demo'
import { allDrafts, hasEntries, isTouched, liveDraft, newDraft, openDraft, routineAfter } from './drafts'
import { Landing } from './Landing'
import { recordDeletions } from './merge'
import { isNative, tap } from './native'
import { Progress } from './ProgressPage'
import { Settings } from './Settings'
import { isDeviceOnly, loadData, saveData, setDeviceOnly } from './storage'
import { Summary } from './Summary'
import { ConfirmSheet, DumbbellMark, Pressable } from './ui'
import { useRestTimer, workoutKey } from './useRestTimer'
import { RestTimerBar, WorkoutLogger } from './WorkoutLogger'
import { Workouts } from './Workouts'
import type { AppData, Draft, Session } from './types'

const VIEWS = ['home', 'workouts', 'log', 'progress', 'coach', 'settings', 'summary'] as const
type View = (typeof VIEWS)[number]
const viewInUrl = (): View => VIEWS.find(view => window.location.hash === `#${view}`) ?? 'home'

const routeMotion = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0 },
  transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const },
}
const still = { initial: false as const, animate: { opacity: 1 }, exit: { opacity: 1 }, transition: { duration: 0 } }

function TrainingApp({ demo = false }: { demo?: boolean }) {
  const reduced = useReducedMotion()
  const [data, setData] = useState<AppData>(() => (demo ? createDemoData() : loadData()))
  const cloud = useCloudSync(data, setData, !demo)
  const [deviceOnly, setDevice] = useState(isDeviceOnly)
  const [view, setView] = useState<View>(viewInUrl)
  const [finishedId, setFinishedId] = useState<string>()
  const [notice, setNotice] = useState('')
  const [pendingId, setPendingId] = useState<string>()
  const loaded = useRef(false)
  const clock = useRestTimer(allDrafts(data).map(workoutKey))
  const mode = demo ? 'demo' : deviceOnly && !cloud.email ? 'device' : 'account'
  const live = liveDraft(data)
  const routineName = (id?: string) => data.routines.find(routine => routine.id === id)?.name ?? 'Your workout'

  useEffect(() => {
    if (!loaded.current) {
      loaded.current = true
      return
    }
    if (demo) return
    try {
      const saved = saveData(data)
      if (saved !== data) setData(current => (current === data ? saved : current))
    } catch {
      setNotice('This device is out of storage, so changes are only kept in your account')
    }
  }, [data, demo])
  // The browser's Back button and the iPhone's back swipe move between screens.
  useEffect(() => {
    const onBack = () => setView(viewInUrl())
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [])
  useEffect(() => {
    if (cloud.email) setDevice(isDeviceOnly())
  }, [cloud.email, cloud.hydrated])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])

  const navigate = (next: View) => {
    if (next !== viewInUrl()) window.history.pushState(null, '', `#${next}`)
    setView(next)
    window.scrollTo({ top: 0 })
  }
  const show = (draft: Draft) => {
    setData(current => openDraft(current, draft))
    setPendingId(undefined)
    navigate('log')
  }
  const openWorkout = (id: string) => {
    const routine = data.routines.find(item => item.id === id)
    if (!routine) return
    const stored = liveDraft(data, id)
    // Nothing entered yet, so start clean with the exercises as they are now.
    show(stored && isTouched(stored, data) ? stored : newDraft(routine))
  }
  const startWorkout = (
    id = live?.routineId ?? data.nextRoutineId ?? data.routines.find(item => !item.archived)?.id,
  ) => {
    if (!id) return
    if (live && live.routineId !== id && hasEntries(live) && !liveDraft(data, id)) setPendingId(id)
    else openWorkout(id)
  }
  const editSession = (session: Session) => {
    // A workout still being logged opens as itself. A second copy would undo the edit when logging continued.
    const open = allDrafts(data).find(draft => draft.editingSessionId === session.id)
    show(
      open ?? {
        startedAt: Date.now(),
        isHistorical: true,
        routineId: session.routineId,
        variationId: session.variationId,
        date: session.date,
        note: session.rawNote,
        order: session.actualExerciseOrder,
        editingSessionId: session.id,
        updatedAt: new Date().toISOString(),
      },
    )
  }
  const finishWorkout = (sessionId: string, historical: boolean) => {
    tap('success')
    if (historical) {
      setNotice('Changes saved')
      return navigate('progress')
    }
    setData(current => ({
      ...current,
      nextRoutineId: routineAfter(current, current.sessions.find(item => item.id === sessionId)?.routineId ?? ''),
    }))
    setFinishedId(sessionId)
    navigate('summary')
  }
  const nameOrder = (session: Session, name: string) => {
    const variation = { id: crypto.randomUUID(), name, exerciseIds: session.actualExerciseOrder }
    const named = { variationId: variation.id, variationName: name, orderKind: 'variation' as const }
    setData(current => ({
      ...current,
      routines: current.routines.map(routine =>
        routine.id === session.routineId ? { ...routine, variations: [...routine.variations, variation] } : routine,
      ),
      sessions: current.sessions.map(item =>
        item.id === session.id ? { ...item, ...named, savedAt: new Date().toISOString() } : item,
      ),
    }))
    setNotice('Order saved')
  }
  const discardWorkout = () => {
    const draft = data.draft
    if (!draft) return
    const id = draft.editingSessionId
    const saved = data.sessions.some(session => session.id === id)
    setData(current => ({
      ...current,
      draft: undefined,
      sessions: current.sessions.filter(session => session.id !== id),
      ...(saved ? { deleted: recordDeletions(current, [id!]) } : {}),
    }))
    setNotice(draft.isHistorical ? 'Workout deleted' : 'Workout discarded')
    navigate(draft.isHistorical ? 'progress' : 'home')
  }
  const useDevice = () => {
    setDeviceOnly(true)
    setDevice(true)
  }

  if (
    mode === 'account' &&
    !cloud.offline &&
    (!cloud.configured || !cloud.authReady || !cloud.email || !cloud.hydrated || cloud.recovering)
  )
    return <AuthGate cloud={cloud} onDeviceOnly={isNative ? useDevice : undefined} />

  const draftRoutine = data.routines.some(routine => routine.id === data.draft?.routineId)
  const shown: View =
    (view === 'log' && !(data.draft && draftRoutine)) || (view === 'summary' && !finishedId) ? 'home' : view
  const saveStatus =
    mode === 'demo'
      ? 'Demo, not saved'
      : mode === 'device'
        ? 'Saved on this device'
        : cloud.offline || cloud.status === 'error'
          ? 'Saved on this device only'
          : cloud.status === 'syncing'
            ? 'Saving…'
            : 'Saved'
  const brand = (
    <>
      <DumbbellMark size={28} />
      <span>OptimalLifts</span>
    </>
  )
  const Brand = () =>
    isNative ? (
      <button className="brand-lockup" onClick={() => navigate('home')} aria-label="Optimal Lifts, home">
        {brand}
      </button>
    ) : (
      <a className="brand-lockup" href="/" aria-label="Optimal Lifts, homepage">
        {brand}
      </a>
    )
  return (
    <div className={shown === 'log' ? 'app-shell is-logging' : 'app-shell'}>
      <aside className="desktop-rail">
        <Brand />
        <Navigation view={shown} navigate={navigate} vertical />
        <button className="rail-footer" onClick={() => navigate('settings')}>
          <UserCircle size={32} weight="duotone" />
          <span>
            <strong>{demo ? 'Demo' : (cloud.displayName ?? 'Your profile')}</strong>
            <small>{demo ? 'Nothing is saved' : (cloud.email ?? 'On this device')}</small>
          </span>
        </button>
      </aside>
      <main id="main-content" className="main-stage">
        {demo && (
          <p className="demo-bar">
            <span>You’re trying the demo.</span> <a href="/app">Create an account</a>
          </p>
        )}
        {shown !== 'log' && (
          <div className="mobile-topbar">
            <Brand />
          </div>
        )}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={shown} {...(reduced ? still : routeMotion)} className="route">
            {shown === 'home' && (
              <Dashboard
                data={data}
                startWorkout={startWorkout}
                navigate={navigate}
                openSession={editSession}
                displayName={cloud.displayName?.split(' ')[0]}
              />
            )}
            {shown === 'workouts' && (
              <Workouts data={data} setData={setData} startWorkout={startWorkout} toast={setNotice} />
            )}
            {shown === 'log' && data.draft && (
              <WorkoutLogger
                key={`${workoutKey(data.draft)} ${data.draft.mergedAt ?? ''}`}
                data={data}
                setData={setData}
                clock={clock}
                demo={demo}
                saveStatus={saveStatus}
                onBack={() => navigate(data.draft?.isHistorical ? 'progress' : 'home')}
                onFinish={finishWorkout}
                onDiscard={discardWorkout}
                toast={setNotice}
              />
            )}
            {shown === 'summary' && finishedId && (
              <Summary
                data={data}
                sessionId={finishedId}
                onDone={() => navigate('home')}
                onProgress={() => navigate('progress')}
                onEdit={editSession}
                onNameOrder={nameOrder}
              />
            )}
            {shown === 'coach' && <Coach sessions={data.sessions} demo={demo} />}
            {shown === 'progress' && <Progress data={data} onEdit={editSession} onStart={() => startWorkout()} />}
            {shown === 'settings' && (
              <Settings data={data} setData={setData} toast={setNotice} cloud={cloud} mode={mode} />
            )}
          </motion.div>
        </AnimatePresence>
      </main>
      {live && !clock.timer && shown !== 'log' && shown !== 'home' && (
        <button
          className="workout-dock"
          onClick={() => openWorkout(live.routineId)}
          aria-label={`Continue ${routineName(live.routineId)}`}
        >
          <span>
            <strong>{routineName(live.routineId)}</strong>
            <small>Workout in progress</small>
          </span>
          <span className="dock-play">
            <Play size={17} weight="fill" />
          </span>
        </button>
      )}
      <RestTimerBar
        clock={clock}
        onOpen={() => {
          const target = allDrafts(data).find(draft => workoutKey(draft) === clock.timer?.workoutKey)
          if (target) show(target)
        }}
      />
      <Navigation view={shown} navigate={navigate} />
      <div role="status" className="toast-slot">
        <AnimatePresence>
          {notice && (
            <motion.div
              className="toast"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
            >
              <span>
                <Check weight="bold" />
              </span>
              {notice}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {pendingId && live && (
          <ConfirmSheet
            title={`Start ${routineName(pendingId)} instead?`}
            text={`Your ${routineName(live.routineId)} workout isn’t finished. It will wait for you in Workouts.`}
            cancel={`Back to ${routineName(live.routineId)}`}
            action={`Start ${routineName(pendingId)}`}
            danger={false}
            onConfirm={() => openWorkout(pendingId)}
            onClose={() => setPendingId(undefined)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

const NAV = [
  { view: 'home', label: 'Home', icon: House },
  { view: 'workouts', label: 'Workouts', icon: Barbell },
  { view: 'progress', label: 'Progress', icon: ChartLineUp },
  { view: 'coach', label: 'Coach', icon: ChatCircleText },
  { view: 'settings', label: 'Settings', icon: Gear },
] as const
function Navigation({
  view,
  navigate,
  vertical = false,
}: {
  view: View
  navigate: (view: View) => void
  vertical?: boolean
}) {
  return (
    <nav className={vertical ? 'rail-nav' : 'bottom-nav'} aria-label="Main">
      {NAV.map(({ view: target, label, icon: Icon }) => {
        const active = view === target || (target === 'workouts' && view === 'log')
        return (
          <Pressable key={target} onClick={() => navigate(target)} className={active ? 'nav-item active' : 'nav-item'}>
            <span className="nav-icon">
              <Icon size={22} weight={active ? 'fill' : 'regular'} />
            </span>
            <span aria-current={active ? 'page' : undefined}>{label}</span>
          </Pressable>
        )
      })}
    </nav>
  )
}

export function showsLanding(location: Pick<Location, 'pathname' | 'hash' | 'search'>) {
  const callback =
    /(?:access_token|refresh_token|error|type)=/.test(location.hash) || new URLSearchParams(location.search).has('code')
  return location.pathname === '/' && !callback
}

export default function App() {
  if (!isNative && showsLanding(window.location)) return <Landing />
  return <TrainingApp demo={!isNative && window.location.pathname === '/demo'} />
}
