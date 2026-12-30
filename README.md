# Optimal Lifts

A workout log you write in plain words. Type "two sets of shoulder press at 105 for 10" and it becomes sets you can check, edit and track. It runs on the web and as an iPhone app.

**[Live site](https://optimal-lifts.vercel.app)**

<img src="docs/log.png" width="300" alt="A sentence typed into the app, turned into two sets of shoulder press, waiting to be added"> <img src="docs/progress.png" width="300" alt="Progress chart for leg press">

## How a sentence becomes sets

AI reads the words. Code decides what is safe to log.

1. **Tidy** (`src/read-workout.ts`). Number words become digits. Sets that were skipped, planned or done another day are left out, and the app says so.
2. **Skip the AI when possible** (`src/parser.ts`). Notes already written like `105x10` are read in code.
3. **Read** the rest. On an iPhone with Apple Intelligence, Apple's on-device model does it and the note stays on the phone. If that fails, the app asks before sending anything to Gemini. Without Apple Intelligence, a signed-in user's note goes to Gemini through `/api/parse`.
4. **Check** (`src/gemini-parser.ts`). Each number has to appear in the note in the right role: a set count can't become reps, and reps can't move to another weight or lift. Each exercise has to match one in the workout, so "decline press" isn't logged as incline. Kilograms are converted in code.
5. **Review**. Anything doubtful becomes a question. Nothing is logged until you add it.

The coach works the same way: code works out bests, last sets and next targets (`src/coach-facts.ts`), the model explains them, and a number, set or date in the answer that your log doesn't back up is flagged. A sentence about one lift is checked against that lift. Wording such as "getting stronger" isn't checked.

## Testing the AI

`npm run eval` scores the reader against labeled notes. The number that matters most is **silently wrong**: a wrong set with no question asked. A question costs you a second; a silent mistake corrupts your history.

Results on the 46 practice notes with Apple's on-device model:

| | Fully right | Silently wrong |
|---|---|---|
| Local parser, no AI | 16 | 11 |
| Apple's model, no checks | 20 | 26 |
| Apple's model, first version of the checks | 23 | 21 |
| Whole app now | 38 | 0 |

**Read these as a debugging tool, not as accuracy.** The practice notes were written and labeled by AI, and the checks were tuned against them, so real notes will do worse. In an outside review of an earlier version, 24% of deliberately wrong model answers got past the checks. With 46 notes, zero silent errors still allows a true rate of up to about 8% (95% Wilson interval). Real notes go in `evals/my-notes.txt`, scored with `npm run eval -- mine`. 

What the table doesn't show:

- The app asked an unnecessary question on 7 of the 34 clear notes.
- 6 of the 46 notes were plain enough to read without AI.
- "No checks" has no way to ask a question, so the 12 notes that need one count against it by design.
- Gemini and the coach's answers haven't been scored yet.

`src/read-workout.test.ts` adds 51 notes with made-up model answers, right and wrong, from a separate review that set out to break the checks. A second review added 52 more notes (`src/test/review-notes.txt`). Both sets found real mistakes, and every case is now a test, so they guard against repeats rather than measure accuracy.

```bash
npm run eval              # practice notes (Apple's model needs macOS 26 with Apple Intelligence)
npm run eval -- mine      # your own notes
npm run eval -- replay    # rescore saved answers without calling a model; CI fails if the score drops
```

## How it's built

- **App:** React, TypeScript, Vite. The same code runs on the web and, through Capacitor, on the iPhone.
- **iPhone:** Swift plugin for Apple's Foundation Models (`native/WorkoutAI.swift`), haptics, and rest alerts that arrive when the phone is locked.
- **Accounts and sync:** Supabase, with row-level security. Two devices can log the same workout; changes are merged set by set (`src/merge.ts`). Without a connection the app opens from the device and syncs later.
- **Server:** two Vercel functions that check the user, limit usage and call Gemini.

## Run it

Needs Node 22 or later.

```bash
npm ci
npm run dev
```

`/demo` works with no setup. For accounts, copy `.env.example` to `.env.local` and follow [SUPABASE_SETUP.md](SUPABASE_SETUP.md). Gemini needs a server-only `GEMINI_API_KEY`.

```bash
npm test
npm run build
```

### On your iPhone

Needs a Mac with Xcode, signed in to an Apple ID, and an iPhone on iOS 26 or later.

```bash
npm run phone
```

Plug in the phone and unlock it. The script builds, signs, installs and opens the app. With a free Apple ID the app stops opening after 7 days; run it again to renew. The iPhone build reads its Supabase address and publishable key from `.env.production.local`.

## Known limits

- Weights are in pounds. Kilograms are converted.
- The web version can only alert you at the end of a rest while the page is open.
- The demo replays saved answers from Apple's model instead of calling one.
