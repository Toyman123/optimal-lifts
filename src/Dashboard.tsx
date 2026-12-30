import { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react'
import { liveDraft } from './drafts'
import { RoutineTabs } from './RoutineTabs'
import { bestSet, byDate } from './coach-facts'
import { plural, Pressable, shortDate } from './ui'
import type { AppData, Session } from './types'

const daysAgo = (date: string) => (Date.now() - new Date(`${date}T12:00:00`).getTime()) / 86_400_000

type Props = {
  data: AppData
  startWorkout: (id?: string) => void
  navigate: (view: 'workouts' | 'progress') => void
  openSession?: (session: Session) => void
  displayName?: string
}
export function Dashboard({ data, startWorkout, navigate, openSession, displayName }: Props) {
  const active = data.routines.filter(r => !r.archived || liveDraft(data, r.id))
  const next = active.find(r => r.id === data.nextRoutineId) ?? active[0]
  const live = liveDraft(data)
  const [selectedId, setSelectedId] = useState(live?.routineId ?? next?.id)
  const featured = active.find(routine => routine.id === selectedId) ?? next
  const continuing = Boolean(featured && live?.routineId === featured.id)
  const reduced = useReducedMotion()
  const sessions = [...data.sessions].sort(byDate)
  const last = sessions.find(session => session.routineId === featured?.id)
  const week = sessions.filter(session => Math.abs(daysAgo(session.date)) < 7)
  const sets = week.reduce((sum, session) => sum + session.exercises.reduce((n, entry) => n + entry.sets.length, 0), 0)
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  return (
    <div className="page dashboard-page">
      <header className="dashboard-heading">
        <h1>
          {greeting}
          {displayName ? `, ${displayName}` : ''}
        </h1>
        <span className="home-date">
          {new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date())}
        </span>
      </header>
      <section className="training-focus" aria-label="Your next workout">
        <RoutineTabs routines={active} value={featured?.id} onChange={setSelectedId} />
        <div className="training-focus-body">
          <div>
            <p className="focus-status">
              {continuing ? 'In progress' : featured?.id === next?.id ? 'Next workout' : 'Workout'}
            </p>
            <motion.h2
              key={featured?.id}
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
            >
              {featured?.name ?? 'Your workout'}
            </motion.h2>
            {last ? (
              <>
                <p className="focus-when">Last time, {shortDate(last.date)}</p>
                <ul className="focus-last">
                  {last.exercises
                    .filter(entry => entry.sets.length)
                    .slice(0, 3)
                    .map(entry => {
                      const top = bestSet(entry.sets)
                      return (
                        <li key={entry.exerciseId}>
                          <span>{entry.exerciseName}</span>
                          <b>{top.bodyweight && !top.weight ? `${top.reps} reps` : `${top.weight}×${top.reps}`}</b>
                        </li>
                      )
                    })}
                </ul>
              </>
            ) : (
              <p className="focus-when">
                {featured
                  ? plural(featured.exercises.filter(item => !item.archived).length, 'exercise') + ', ready to log'
                  : 'Create your first workout to begin.'}
              </p>
            )}
          </div>
          <motion.button
            className="session-launch"
            whileTap={reduced ? undefined : { scale: 0.97 }}
            onClick={() => (featured ? startWorkout(featured.id) : navigate('workouts'))}
            aria-label={featured ? (continuing ? 'Continue ' : 'Start ') + featured.name : 'Create a workout'}
          >
            <span>{continuing ? 'Continue' : featured ? 'Start workout' : 'Create workout'}</span>
            <span className="launch-circle">
              <ArrowUpRight size={27} weight="bold" />
            </span>
          </motion.button>
        </div>
      </section>
      {sessions.length > 0 && (
        <section className="recent" aria-label="Recent workouts">
          <h2>
            {week.length
              ? `${plural(week.length, 'workout')} and ${plural(sets, 'set')} in the last 7 days`
              : 'Recent workouts'}
          </h2>
          {sessions.slice(0, 3).map(session => (
            <Pressable
              key={session.id}
              className="recent-row"
              onClick={() => (openSession ? openSession(session) : navigate('progress'))}
            >
              <span>{shortDate(session.date)}</span>
              <strong>{session.routineName}</strong>
              <small>
                {plural(
                  session.exercises.reduce((n, entry) => n + entry.sets.length, 0),
                  'set',
                )}
              </small>
              <ArrowRight />
            </Pressable>
          ))}
        </section>
      )}
    </div>
  )
}
