import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { ChartLineUp, NotePencil } from '@phosphor-icons/react'
import { bestSet, byDate } from './coach-facts'
import { estimatedOneRepMax } from './parser'
import { sessionMetric, type ChartMetric } from './progress'
import { RoutineTabs } from './RoutineTabs'
import { createSampleHistory } from './sampleHistory'
import { ChoiceMenu, PageHeader, plural, Pressable, round, shortDate } from './ui'
import type { AppData, Session } from './types'

const METRICS: Record<ChartMetric, { tab: string; label: string; unit: string; help: string }> = {
  weight: { tab: 'Weight', label: 'heaviest set', unit: 'lb', help: 'The heaviest set in each workout.' },
  reps: { tab: 'Reps', label: 'most reps', unit: 'reps', help: 'The most reps in one set.' },
  volume: { tab: 'Volume', label: 'total volume', unit: 'lb', help: 'Weight times reps, added up over every set.' },
  performance: {
    tab: 'Adjusted',
    label: 'adjusted weight',
    unit: 'lb',
    help: 'Average set weight, raised 2.5% for each rep after the first. It lets you compare 100×10 with 110×6.',
  },
}
const RANGES = { recent: ['6 weeks', 45], '3m': ['3 months', 92], all: ['All time', Infinity] } as const

type Props = { data: AppData; routineId?: string; onEdit: (session: Session) => void; onStart: () => void }
export function Progress({ data, routineId: opened, onEdit, onStart }: Props) {
  // Archived workouts stay here as long as they have history.
  const routines = data.routines.filter(
    routine => !routine.archived || data.sessions.some(session => session.routineId === routine.id),
  )
  const newest = useMemo(() => [...data.sessions].sort(byDate)[0], [data.sessions])
  const [routineId, setRoutineId] = useState(opened ?? newest?.routineId ?? routines[0]?.id ?? '')
  const routine = routines.find(item => item.id === routineId) ?? routines[0]
  const [sample, setSample] = useState(!data.sessions.length)
  const all = useMemo(
    () => (sample ? createSampleHistory(data.routines) : data.sessions),
    [sample, data.routines, data.sessions],
  )
  const sessions = all.filter(session => session.routineId === routine?.id).sort(byDate)
  const used = new Set(sessions.flatMap(session => session.exercises.map(item => item.exerciseId)))
  const options = (routine?.exercises ?? [])
    .filter(item => !item.archived || used.has(item.id))
    .map(item => ({ value: item.id, label: item.name }))
  const [picked, setPicked] = useState('')
  const exerciseId = options.some(item => item.value === picked)
    ? picked
    : ((options.find(item => used.has(item.value)) ?? options[0])?.value ?? '')
  const bodyweight = Boolean(routine?.exercises.find(item => item.id === exerciseId)?.bodyweight)
  const [chosen, setMetric] = useState<ChartMetric>('weight')
  const metric = bodyweight && (chosen === 'weight' || chosen === 'performance') ? 'reps' : chosen
  const [range, setRange] = useState<keyof typeof RANGES>('all')
  const [order, setOrder] = useState('all')
  const orders = routine?.variations.filter(item => !item.archived) ?? []
  const orderId = orders.some(item => item.id === order) ? order : 'all'

  const records = sessions
    .filter(
      session =>
        (Date.now() - new Date(`${session.date}T12:00:00`).getTime()) / 86_400_000 <= RANGES[range][1] &&
        (orderId === 'all' || session.variationId === orderId),
    )
    .flatMap(session =>
      session.exercises
        .filter(item => item.exerciseId === exerciseId && item.sets.length)
        .map(exercise => ({ session, exercise })),
    )
    .reverse()
  const points = records.map(item => ({
    date: item.session.date,
    value: sessionMetric(item.exercise.sets, metric),
    session: item.session,
  }))
  const latest = points.at(-1),
    best = points.reduce<typeof latest>((top, point) => (!top || point.value > top.value ? point : top), undefined)
  const change = latest && points.length > 1 ? round(latest.value - points[0].value) : 0
  const sets = records.flatMap(item => item.exercise.sets),
    top = sets.length ? bestSet(sets) : undefined
  const meta = METRICS[metric]
  return (
    <div className="page progress-page">
      <PageHeader title="Progress" />
      {sample && (
        <p className="sample-note">
          {data.sessions.length ? 'Sample data.' : 'This is sample data, to show what your charts will look like.'}{' '}
          {data.sessions.length ? (
            <button className="text-link" onClick={() => setSample(false)}>
              Show mine
            </button>
          ) : (
            <button className="text-link" onClick={onStart}>
              Start a workout
            </button>
          )}
        </p>
      )}
      <RoutineTabs routines={routines} value={routine?.id} onChange={setRoutineId} label="Workout" />
      <div className="progress-toolbar">
        <ChoiceMenu label="Exercise" value={exerciseId} options={options} onChange={setPicked} />
        <select
          aria-label="Time range"
          value={range}
          onChange={event => setRange(event.target.value as keyof typeof RANGES)}
        >
          {Object.entries(RANGES).map(([value, [label]]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {orders.length > 1 && (
          <select aria-label="Exercise order" value={orderId} onChange={event => setOrder(event.target.value)}>
            <option value="all">Any order</option>
            {orders.map(item => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <section className="chart-card" aria-label="Chart">
        {latest && best ? (
          <>
            <div className="chart-title">
              <div>
                <p>
                  {meta.label[0].toUpperCase() + meta.label.slice(1)}, {shortDate(latest.date)}
                </p>
                <strong>
                  {round(latest.value).toLocaleString('en-US')}
                  <small>{meta.unit}</small>
                </strong>
              </div>
              <div className="chart-context">
                {points.length > 1 && (
                  <b>
                    {change > 0 ? '+' : change < 0 ? '−' : ''}
                    {change ? `${Math.abs(change).toLocaleString('en-US')} ${meta.unit}` : 'No change'} since{' '}
                    {shortDate(points[0].date)}
                  </b>
                )}
                <span>
                  Best: {round(best.value).toLocaleString('en-US')} {meta.unit}, {shortDate(best.date)}
                </span>
              </div>
            </div>
            {points.length > 1 ? (
              <LineChart points={points} label={`${meta.label}, ${meta.unit}`} onOpen={sample ? undefined : onEdit} />
            ) : (
              <p className="chart-wait">One workout so far. The line starts after your next one.</p>
            )}
          </>
        ) : (
          <div className="chart-empty">
            <ChartLineUp />
            <p>
              {sessions.length ? 'No sets for this exercise in this range.' : `No ${routine?.name ?? ''} workouts yet.`}
            </p>
            <button onClick={onStart}>Start a workout</button>
          </div>
        )}
        <div className="metric-switch" role="group" aria-label="Measure">
          {(Object.keys(METRICS) as ChartMetric[]).map(item => (
            <Pressable
              key={item}
              className={metric === item ? 'active' : ''}
              pressed={metric === item}
              disabled={bodyweight && (item === 'performance' || item === 'weight')}
              onClick={() => setMetric(item)}
            >
              {METRICS[item].tab}
            </Pressable>
          ))}
        </div>
        <p className="metric-help">{meta.help}</p>
      </section>
      {top && (
        <p className="progress-facts">
          Best set <b>{top.bodyweight && !top.weight ? `${top.reps} reps` : `${top.weight} lb × ${top.reps}`}</b>
          {!bodyweight && (
            <>
              , an estimated one-rep max of <b>{Math.round(estimatedOneRepMax(top.weight, top.reps))} lb</b>
            </>
          )}
          , over {plural(records.length, 'workout')}.
        </p>
      )}
      {!sample && sessions.length > 0 && (
        <section className="section-block">
          <div className="section-heading">
            <h2>{routine?.name} history</h2>
            <span>{plural(sessions.length, 'workout')}</span>
          </div>
          <div className="timeline">
            {sessions.map(session => (
              <Pressable
                className="session-card"
                key={session.id}
                onClick={() => onEdit(session)}
                ariaLabel={`Edit ${session.routineName} from ${shortDate(session.date)}`}
              >
                <div className="timeline-date">
                  <strong>{Number(session.date.slice(8))}</strong>
                  <span>{shortDate(session.date).split(' ')[0]}</span>
                </div>
                <div className="session-copy">
                  <h3>
                    {plural(session.exercises.length, 'exercise')},{' '}
                    {plural(
                      session.exercises.reduce((sum, item) => sum + item.sets.length, 0),
                      'set',
                    )}
                  </h3>
                  <span>
                    {session.exercises
                      .slice(0, 3)
                      .map(item => item.exerciseName)
                      .join(', ')}
                    {session.exercises.length > 3 ? '…' : ''}
                  </span>
                </div>
                <div className="session-arrow">
                  <NotePencil />
                  <span>Edit</span>
                </div>
              </Pressable>
            ))}
          </div>
        </section>
      )}
      {!sample && !sessions.length && data.sessions.length === 0 && (
        <button className="text-link" onClick={() => setSample(true)}>
          See sample data
        </button>
      )}
    </div>
  )
}

type Point = { date: string; value: number; session: Session }
function LineChart({ points, label, onOpen }: { points: Point[]; label: string; onOpen?: (session: Session) => void }) {
  // Drawn at the size it is shown, so labels and points keep a readable size on a phone.
  const phone = window.matchMedia?.('(max-width: 700px)').matches
  const [width, height, left, right, topPad, bottom] = phone ? [340, 250, 44, 16, 18, 38] : [760, 300, 70, 26, 24, 56]
  const values = points.map(point => point.value),
    max = Math.max(...values),
    min = Math.min(...values),
    spread = max - min || 1
  const coords = points.map((point, i) => ({
    ...point,
    x: left + (i * (width - left - right)) / (points.length - 1),
    y:
      max === min
        ? (height - bottom + topPad) / 2
        : height - bottom - ((point.value - min) / spread) * (height - topPad - bottom),
  }))
  const path = coords.map((point, i) => `${i ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')
  const lines =
    max === min
      ? [[max, coords[0].y]]
      : [0, 0.5, 1].map(ratio => [max - ratio * spread, topPad + ratio * (height - topPad - bottom)])
  const named = new Set([0, Math.floor((coords.length - 1) / 2), coords.length - 1])
  return (
    <svg
      className="line-chart"
      viewBox={`0 0 ${width} ${height}`}
      role={onOpen ? 'group' : 'img'}
      aria-label={`${label}: ${points.map(point => `${shortDate(point.date)} ${round(point.value)}`).join(', ')}`}
    >
      {lines.map(([value, y]) => (
        <g key={y}>
          <line x1={left} x2={width - right} y1={y} y2={y} className="chart-gridline" />
          <text x={left - 12} y={y + 5} textAnchor="end">
            {Math.round(value).toLocaleString('en-US')}
          </text>
        </g>
      ))}
      <motion.path
        key={path}
        d={path}
        fill="none"
        stroke="var(--mint)"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.65 }}
      />
      {coords.map((point, index) => (
        <g
          key={index}
          className={onOpen ? 'chart-point' : 'chart-sample-point'}
          {...(onOpen
            ? {
                role: 'button',
                tabIndex: 0,
                'aria-label': `Open ${shortDate(point.date)}, ${round(point.value)}`,
                onClick: () => onOpen(point.session),
                onKeyDown: (event: React.KeyboardEvent) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onOpen(point.session)
                  }
                },
              }
            : {})}
        >
          <circle cx={point.x} cy={point.y} r={phone ? 22 : 26} fill="transparent" />
          <circle cx={point.x} cy={point.y} r="7" fill="var(--surface)" stroke="var(--mint)" strokeWidth="4" />
          {named.has(index) && (
            <text
              x={point.x}
              y={height - 10}
              textAnchor={index === 0 ? 'start' : index === coords.length - 1 ? 'end' : 'middle'}
            >
              {shortDate(point.date)}
            </text>
          )}
        </g>
      ))}
    </svg>
  )
}
