// npm run eval            scores the practice notes
// npm run eval -- mine    scores evals/my-notes.txt
// npm run eval -- replay  rescores saved AI answers without calling any AI (used by GitHub Actions)
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createSeedData } from '../src/data'
import { validateExtractedWorkout, type ExtractedWorkout } from '../src/gemini-parser'
import { parseWorkoutNote } from '../src/parser'
import { prepareNote, readLocally, readWorkout } from '../src/read-workout'
import type { Exercise } from '../src/types'
import { askGemini } from '../api/parse'
import { validateExtractedWorkout as oldChecks } from './baseline/gemini-parser'

const args = process.argv.slice(2),
  replay = args.includes('replay'),
  mine = args.includes('mine')
const name = mine ? 'my-notes' : 'practice-notes',
  root = new URL('.', import.meta.url).pathname
const routines = createSeedData().routines
type Sets = string[]
type Case = { id: string; exercises: Exercise[]; kind: string; note: string; sets: Sets; ask: boolean }
type Answer = { sets: Sets; asked: boolean; failed?: boolean }

const key = (exercise: string, weight: number, reps: number) => `${exercise} ${Math.round(weight * 10) / 10}x${reps}`
const cases: Case[] = readFileSync(`${root}${name}.txt`, 'utf8')
  .split('\n')
  .filter(line => line.trim() && !line.startsWith('#'))
  .reduce<Case[]>((all, line) => {
    if (!line.startsWith('answer:')) {
      const [routine, ...rest] = line.split('|').map(part => part.trim())
      const found = routines.find(item => item.id === routine.toLowerCase())
      if (!found) throw new Error(`Start with push, pull or legs: ${line}`)
      const kind = rest.length > 1 ? rest.shift()! : 'real'
      all.push({
        id: String(all.length + 1),
        exercises: found.exercises,
        kind,
        note: rest.join(' | '),
        sets: [],
        ask: false,
      })
      return all
    }
    const item = all.at(-1)!,
      text = line.slice(7).trim()
    item.ask = /^ask\b/i.test(text)
    for (const part of text
      .replace(/^(ask|none)\b\s*\+?/i, '')
      .split('|')
      .map(value => value.trim())
      .filter(Boolean)) {
      const sets = [...part.matchAll(/(\d+(?:\.\d+)?)x(\d+)/g)],
        lift = part.slice(0, sets[0]?.index).trim()
      if (!sets.length || !item.exercises.some(exercise => exercise.name === lift))
        throw new Error(`Can't read this answer: ${line}`)
      item.sets.push(...sets.map(set => key(lift, Number(set[1]), Number(set[2]))))
    }
    return all
  }, [])
if (!cases.length) {
  console.log(`Add notes to evals/${name}.txt first.`)
  process.exit(0)
}

const fromNote = (note: string, issues: string[], exercises: Exercise[]): Answer => {
  const parsed = parseWorkoutNote(note, exercises)
  return {
    sets: parsed.exercises.flatMap(item => item.sets.map(set => key(item.exercise.name, set.weight, set.reps))),
    asked: issues.length + parsed.issues.length > 0,
  }
}
const failed: Answer = { sets: [], asked: true, failed: true }

type Saved = Record<string, { note: string; output?: ExtractedWorkout | null; error?: string | null; ms: number }>
const file = (model: string) => `${root}results/${name}-${model}.json`
const stored = (model: string): Saved | undefined =>
  existsSync(file(model)) ? JSON.parse(readFileSync(file(model), 'utf8')) : undefined

/** The prompt the saved answers came from. Answers to an older prompt say nothing about the current one. */
const promptFile = (model: string) => `${root}results/${name}-${model}.prompt.txt`
const promptNow = (model: string) =>
  createHash('sha256')
    .update(readFileSync(`${root}../${model === 'apple' ? 'native/WorkoutAI.swift' : 'api/parse.ts'}`))
    .digest('hex')

async function apple(): Promise<Saved | undefined> {
  const source = [`${root}../native/WorkoutAI.swift`, `${root}apple/main.swift`],
    binary = `${root}.build/apple`
  if (process.platform !== 'darwin') return undefined
  const env = {
    ...process.env,
    DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? '/Applications/Xcode.app/Contents/Developer',
  }
  mkdirSync(`${root}.build`, { recursive: true })
  execFileSync('xcrun', ['swiftc', '-O', ...source, '-o', binary], { env, stdio: ['ignore', 'ignore', 'inherit'] })
  const saved: Saved = {}
  // Three at a time: the model runs on this Mac, and more only makes each answer slower.
  await Promise.all(
    [0, 1, 2].map(async part => {
      const child = spawn(binary, { stdio: ['pipe', 'pipe', 'inherit'] })
      for (const item of cases.filter((_, index) => index % 3 === part))
        child.stdin.write(
          JSON.stringify({ id: item.id, note: prepareNote(item.note).text, exercises: item.exercises }) + '\n',
        )
      child.stdin.end()
      for await (const line of createInterface({ input: child.stdout })) {
        const { id, ...rest } = JSON.parse(line)
        saved[id] = { note: cases[Number(id) - 1].note, ...rest }
      }
    }),
  )
  return Object.keys(saved).length ? saved : undefined
}
async function gemini(): Promise<Saved | undefined> {
  const env = existsSync(`${root}../.env.local`) ? readFileSync(`${root}../.env.local`, 'utf8') : ''
  const apiKey = process.env.GEMINI_API_KEY || env.match(/^GEMINI_API_KEY=(\S+)/m)?.[1]
  if (!apiKey) return undefined
  const saved: Saved = {}
  for (const item of cases) {
    const start = Date.now()
    try {
      saved[item.id] = {
        note: item.note,
        output: (await askGemini(
          { note: prepareNote(item.note).text || item.note, exercises: item.exercises },
          apiKey,
        )) as ExtractedWorkout,
        ms: Date.now() - start,
      }
    } catch (error) {
      saved[item.id] = { note: item.note, error: String(error), ms: Date.now() - start }
    }
  }
  return saved
}

const wilson = (hits: number, total: number) => {
  const z = 1.96,
    p = hits / total,
    base = 1 + (z * z) / total,
    mid = p + (z * z) / (2 * total),
    spread = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))
  return [(mid - spread) / base, (mid + spread) / base].map(value => Math.round(Math.max(0, Math.min(1, value)) * 100))
}
const same = (a: Sets, b: Sets) => {
  if (a.length !== b.length) return false
  const left = [...b]
  // Half a pound of slack covers rounding after converting kilograms.
  return a.every(set => {
    const [, lift, weight, reps] = set.match(/^(.*) ([\d.]+)x(\d+)$/)!
    const at = left.findIndex(other => {
      const [, l, w, r] = other.match(/^(.*) ([\d.]+)x(\d+)$/)!
      return l === lift && r === reps && Math.abs(Number(w) - Number(weight)) <= 0.5
    })
    return at >= 0 && Boolean(left.splice(at, 1))
  })
}
const pct = (value: number) => `${Math.round(value * 100)}%`
const summary: Record<string, unknown>[] = []
function score(system: string, answers: Answer[]) {
  const right = answers.map((answer, i) => same(answer.sets, cases[i].sets) && answer.asked === cases[i].ask)
  const silent = answers.map((answer, i) => !answer.asked && (cases[i].ask || !same(answer.sets, cases[i].sets)))
  const clear = cases.filter(item => !item.ask).length
  const needless = answers.filter((answer, i) => answer.asked && !cases[i].ask).length
  const count = (list: boolean[]) => list.filter(Boolean).length
  const [low, high] = wilson(count(right), cases.length),
    [silentLow, silentHigh] = wilson(count(silent), cases.length)
  // CI replays saved answers. A change to the checks that lets a mistake through, or loses right answers, must fail.
  if (replay && !mine && system.endsWith('whole app') && (count(silent) > 0 || count(right) < 38)) {
    console.error(`${system}: ${count(right)} right and ${count(silent)} silently wrong. Expected at least 38 and 0.`)
    process.exitCode = 1
  }
  summary.push({
    system,
    'fully right': `${count(right)}/${cases.length} (${pct(count(right) / cases.length)}, ${low}-${high}%)`,
    'silently wrong': `${count(silent)} (${pct(count(silent) / cases.length)}, ${silentLow}-${silentHigh}%)`,
    'asked without need': `${needless}/${clear}`,
  })
  if (args.includes('show'))
    answers.forEach((answer, i) => {
      if (!right[i])
        console.log(
          `${silent[i] ? 'SILENT' : 'asked '} [${system}] ${cases[i].kind}: ${cases[i].note}\n        got ${answer.sets.join(', ') || 'nothing'}${answer.asked ? ' + asked' : ''}\n        want ${cases[i].sets.join(', ') || 'nothing'}${cases[i].ask ? ' + ask' : ''}`,
        )
    })
}

score(
  'Local parser, no AI',
  cases.map(item => fromNote(item.note, [], item.exercises)),
)
for (const [model, run] of [
  ['apple', apple],
  ['gemini', gemini],
] as const) {
  if (!replay && args.includes('only-gemini') && model === 'apple') continue
  let saved = replay ? stored(model) : await run()
  if (!replay && saved) {
    mkdirSync(`${root}results`, { recursive: true })
    writeFileSync(file(model), JSON.stringify(saved, null, 1) + '\n')
    writeFileSync(promptFile(model), `${promptNow(model)}\n`)
  }
  if (!saved) {
    console.log(
      model === 'gemini'
        ? 'Gemini skipped: add GEMINI_API_KEY to .env.local.'
        : 'Apple AI skipped: not available here.',
    )
    continue
  }
  if (cases.some(item => saved![item.id]?.note !== item.note)) {
    console.log(`Saved ${model} answers are for older notes. Run npm run eval again.`)
    if (replay) process.exitCode = 1
    continue
  }
  if (!existsSync(promptFile(model)) || readFileSync(promptFile(model), 'utf8').trim() !== promptNow(model)) {
    console.log(`The ${model} prompt has changed since these answers were saved. Run npm run eval again.`)
    process.exitCode = 1
    continue
  }
  const label = model === 'apple' ? 'Apple on-device' : 'Gemini'
  const outputs = cases.map(item => saved[item.id].output ?? undefined)
  score(
    `${label}, no checks`,
    outputs.map((output, i) =>
      output
        ? {
            sets: output.exercises.flatMap(entry =>
              entry.sets.map(set =>
                key(
                  cases[i].exercises.find(exercise =>
                    [exercise.name, ...exercise.aliases].some(
                      value => value.toLowerCase() === entry.name.toLowerCase(),
                    ),
                  )?.name ?? entry.name,
                  set.weight,
                  set.reps,
                ),
              ),
            ),
            asked: output.issues.length > 0,
          }
        : failed,
    ),
  )
  score(
    `${label} + old checks`,
    outputs.map((output, i) => {
      try {
        const checked = oldChecks(output, cases[i].exercises)
        return fromNote(checked.note, checked.issues, cases[i].exercises)
      } catch {
        return failed
      }
    }),
  )
  score(
    `${label} + new checks`,
    outputs.map((output, i) => {
      try {
        const checked = validateExtractedWorkout(output, cases[i].exercises, prepareNote(cases[i].note).text)
        return fromNote(checked.note, checked.issues, cases[i].exercises)
      } catch {
        return failed
      }
    }),
  )
  score(
    `${label}, whole app`,
    await Promise.all(
      outputs.map(async (output, i) => {
        try {
          const checked = await readWorkout(cases[i].note, cases[i].exercises, async () => {
            if (!output) throw new Error('No answer')
            return output
          })
          return fromNote(checked.note, checked.issues, cases[i].exercises)
        } catch {
          return failed
        }
      }),
    ),
  )
  const times = cases.map(item => saved![item.id].ms).sort((a, b) => a - b)
  console.log(
    `${label}: median ${times[Math.floor(times.length / 2)]} ms, slowest ${times.at(-1)} ms, ${cases.filter(item => saved![item.id].error).length} errors`,
  )
}
const local = cases.filter(item => readLocally(prepareNote(item.note).text, item.exercises)).length
console.log(`${local} of ${cases.length} notes were plain enough to read without AI.`)
console.table(summary)
if (!mine)
  console.log('Practice notes were written and labeled by AI. Use them to fix problems, not as proof of accuracy.')
