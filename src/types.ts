export type SetEntry = {
  id: string
  weight: number
  reps: number
  bodyweight: boolean
  effort?: '1 RIR' | 'Failure'
}

export type Exercise = {
  id: string
  name: string
  aliases: string[]
  bodyweight: boolean
  archived?: boolean
}

export type Variation = {
  id: string
  name: string
  exerciseIds: string[]
  archived?: boolean
}

export type Routine = {
  id: string
  name: string
  exercises: Exercise[]
  variations: Variation[]
  archived?: boolean
}

export type SessionExercise = {
  exerciseId: string
  exerciseName: string
  position: number
  sets: SetEntry[]
  comment?: string
}

export type Session = {
  durationSeconds?: number
  id: string
  date: string
  savedAt: string
  routineId: string
  routineName: string
  variationId?: string
  variationName?: string
  orderKind: 'variation' | 'one-off' | 'unknown'
  actualExerciseOrder: string[]
  exercises: SessionExercise[]
  comment?: string
  rawNote: string
}

export type Draft = {
  entryMode?: 'notes' | 'sets'
  isHistorical?: boolean
  startedAt?: number
  rows?: Record<string, WorkoutRow[]>
  routineId: string
  variationId?: string
  date: string
  note: string
  order: string[]
  editingSessionId?: string
  /** Changes when another device's edits are merged in, so the open editor reloads them. */
  mergedAt?: string
  updatedAt: string
}

export type WorkoutRow = { id: string; weight: string; reps: string; completed: boolean; effort?: SetEntry['effort'] }

export type AppData = {
  schemaVersion: 3
  sampleDataVersion?: 1
  startingDataVersion?: 1
  routines: Routine[]
  sessions: Session[]
  draft?: Draft
  drafts?: Draft[]
  restSeconds?: Record<string, number>
  nextRoutineId?: string
  /** When sessions were deleted, by id, so sync does not restore them. */
  deleted?: Record<string, string>
}

export type ParsedExercise = {
  exercise: Exercise
  sets: SetEntry[]
  comment?: string
  sourceLines: number[]
}

export type ParseIssue = {
  line: number
  text: string
  message: string
  kind: 'incomplete' | 'ambiguous' | 'unrecognized'
}

export type ParseResult = {
  exercises: ParsedExercise[]
  issues: ParseIssue[]
  sessionComment?: string
}
