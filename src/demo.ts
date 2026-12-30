import { createSeedData } from './data'
import { createSampleHistory } from './sampleHistory'
import type { AppData } from './types'

/** Made-up workouts for /demo. They live in memory and are never saved or synced. */
export function createDemoData(): AppData {
  const seed = createSeedData()
  return {
    ...seed,
    sessions: createSampleHistory(seed.routines).map(session => ({ ...session, comment: undefined })),
    nextRoutineId: 'push',
  }
}
