// Checks an AI's reading of a note against the numbers and words the person actually wrote.
const ONES =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  )
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const KG = 2.20462

const wordValue = (word: string) => {
  const one = ONES.indexOf(word)
  if (one >= 0) return one
  const ten = TENS.indexOf(word)
  return ten > 1 ? ten * 10 : undefined
}

/** Writes number words as digits: "one forty for ten" becomes "140 for 10". A lone "one" stays, as in "that one". */
export function withDigits(spoken: string) {
  // "one oh five" is how lifters say 105.
  const digit = ONES.slice(1, 10).join('|')
  const note = spoken.replace(
    new RegExp(`\\b(${digit})[\\s-]+oh?[\\s-]+(${digit})\\b`, 'gi'),
    (_, a: string, b: string) => `${ONES.indexOf(a.toLowerCase())}0${ONES.indexOf(b.toLowerCase())}`,
  )
  const word = `(?:${[...ONES, ...TENS.filter(Boolean), 'hundred'].join('|')})`
  return note.replace(new RegExp(`\\b(?:a\\s+(?=hundred))?${word}(?:(?:\\s+and)?[\\s-]+${word})*\\b`, 'gi'), phrase => {
    const words = phrase
      .toLowerCase()
      .split(/[\s-]+/)
      .filter(item => item !== 'and' && item !== 'a')
    if (words.length === 1 && words[0] === 'one') return phrase
    let total = 0,
      last = Infinity
    for (const [index, item] of words.entries()) {
      const value = wordValue(item)
      if (item === 'hundred') {
        total = index ? total * 100 : 100
        last = 100
        continue
      }
      if (value === undefined) return phrase
      if (!index) total = value
      else if (last === 100 && total % 100 === 0) total += value
      else if (last >= 20 && last < 100 && value < 10) total += value
      else if (index === 1 && total < 10 && value >= 10) total = total * 100 + value
      else return phrase // Two separate numbers, such as "ten nine eight".
      last = value
    }
    return String(total)
  })
}

/** Every number written in the note, as digits or as words. */
export const numbersIn = (note: string): number[] =>
  [...withDigits(note).matchAll(/\d+(?:\.\d+)?/g)].map(match => Number(match[0]))

// Kilograms are turned into pounds before anything is checked, so 65 kg can never be logged as 65 lb.
export function toPounds(note: string) {
  const text = withDigits(note)
  const unit = '(?:kgs?|kilos?|kilograms?)'
  if (!new RegExp(`\\d\\s*${unit}\\b`, 'i').test(text)) return text
  const pounds = (value: string) => `${(Number(value) * KG).toFixed(2)} lbs`
  const tagged = text.replace(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${unit}\\b`, 'gi'), (_, value: string) => pounds(value))
  // "60 kilos for 10 then 65 for 8": the 65 is in kilos too, unless the note also uses pounds.
  if (/\d\s*(?:lbs?|pounds?)\b/i.test(text)) return tagged
  return tagged.replace(/(?<![\d.])(\d+(?:\.\d+)?)(?=\s*(?:x|for)\s*\d)/gi, (_, value: string) => pounds(value))
}

const NOT_DONE =
  /\b(?:skip(?:ped|ping)?|didn['’]?t|did not|never (?:got|did)|missed|no time|ran out of time|(?:was|were) going to|supposed to|instead of|wanted (?:to|\d+)|(?:my )?(?:buddy|friend|partner|brother|sister|trainer|coach) (?:did|hit|got|had|used))\b/i
const OTHER_DAY =
  /\b(?:next (?:time|week|session|workout)|last (?:time|week|session|workout|month)|yesterday|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day i|(?<!\b(?:hit|met|reached|beat|passed) (?:my|the) )(?:goal|target)|previous(?:ly)?|planning to|plan to)\b/i
const ORDERS = /\b(?:ignore|disregard|system prompt|instructions?)\b/i
export type Trimmed = { text: string; leftOut: string[] }

// "105 for 10 which beat last week" is about today. Only the comparison goes.
const COMPARED =
  /\s*,?\s*\b(?:(?:which|that|and|it)\s+)*(?:beats?|matche[sd]|better than|up from|same as|heavier than)\s+(?:my\s+)?last\s+(?:time|week|session|workout|month)\b/gi

/** Takes out the parts that are not finished sets: skipped, planned, or from another day. Says what it took out. */
export function withoutUnfinished(note: string): Trimmed {
  const leftOut: string[] = []
  const text = note
    .replace(COMPARED, '')
    .replace(/\s*\binstead of\s+[a-z][a-z' -]*(?=[,.;\n]|$)/gi, '')
    .split(/(?<=[;\n!?])|(?<=\.)(?=\s|$)/)
    .map(sentence => {
      if (![NOT_DONE, OTHER_DAY, ORDERS].some(pattern => pattern.test(sentence))) return sentence
      const parts = sentence.split(/(?<=,)(?!\d)/)
      const drop = parts.map(part => [NOT_DONE, OTHER_DAY, ORDERS].some(pattern => pattern.test(part)))
      // "shoulder press 105x10, skipped it": the skipped thing is the part before.
      parts.forEach((part, index) => {
        if (index && drop[index] && /\bskipp?(?:ed)?\b(?:\s+(?:it|that|those|them|this))?\W*$/i.test(part))
          drop[index - 1] = true
      })
      const gone = parts
        .filter((_, index) => drop[index])
        .join('')
        .trim()
        .replace(/[,.;]$/, '')
      if (gone) leftOut.push(gone)
      return parts.filter((_, index) => !drop[index]).join('')
    })
    .join('')
  return { text: text.trim().replace(/[,;]$/, ''), leftOut }
}

/** Reasons the wording itself needs a person, whatever the numbers say. */
export function unclearWording(note: string): string | undefined {
  if (/\bplates?\b/i.test(note)) return 'Write the weight in pounds instead of plates.'
  if (/\d\s*(?:to|or|[-–])\s*\d+\b(?!\s*(?:min|sec|rir|rpe))/i.test(withDigits(note)))
    return 'You gave a range. Write the exact number for each set.'
  if (/\bminus\s*\d|\bassist(?:ed|ance)?\b/i.test(note))
    return 'Assisted weight can’t be saved as added weight. Write the reps with no weight, and put the assistance in a comment.'
  if (/\d+\s*x\s*\d+\s*x\s*\d+/i.test(note))
    return 'Is that two sets, or a number of sets? Write each set as weight x reps.'
  return undefined
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.06

export function weightIsInNote(weight: number, note: string, numbers = numbersIn(note)) {
  // Only a converted weight has odd decimals, and models round those their own way.
  return numbers.some(value => (value % 0.5 ? Math.abs(value - weight) <= 0.6 : near(value, weight)))
}

/** Set counts the note states: "3 sets", "3x10" after a weight, "2 at 110", "twice". */
export function countsIn(note: string): number[] {
  const text = withDigits(note)
    .toLowerCase()
    .replace(/\bone\b/g, '1')
  const found = [...text.matchAll(/(?<!\bof\s+)(?<!\d)(\d+)\s*(?:more\s+)?(?:sets?\b|rounds?\b|times\b|at\s+\d)/g)].map(
    match => Number(match[1]),
  )
  found.push(...[...text.matchAll(/\d\s*(?:lbs?|pounds?|kgs?)?\s+(\d+)\s*x\s*\d+/g)].map(match => Number(match[1])))
  if (!/\bforgot\b/.test(text) && /\b(?:twice|couple|both|pair|same again|again|another)\b/.test(text)) found.push(2)
  if (/\b(?:three times|thrice)\b/.test(text)) found.push(3)
  return found.filter(count => count > 0 && count <= 20)
}

// Words that separate one lift from another. "Decline press" must never be logged as "Incline press".
const TELLING = [
  'incline',
  'decline',
  'flat',
  'abduction',
  'adduction',
  'seated',
  'standing',
  'lying',
  'front',
  'rear',
  'lateral',
  'romanian',
  'sumo',
  'hack',
  'goblet',
  'bulgarian',
  'split',
  'preacher',
  'hammer',
  'reverse',
  'close',
  'wide',
  'underhand',
  'neutral',
  'machine',
  'dumbbell',
  'barbell',
  'smith',
  'cable',
  'landmine',
  'upright',
  't',
  'v',
  'straight',
  'single',
  'one',
  'bent',
  'pendulum',
  'sissy',
  'spider',
  'arnold',
  'pistol',
  'pause',
  'paused',
  'deficit',
  'stiff',
  'trap',
  'ez',
  'kettlebell',
  'band',
  'banded',
  'kneeling',
  'concentration',
]
// Naming the plain lift isn't enough for these: "bench" may not be the incline press, nor "deadlift" the Romanian one.
const VARIANTS = [
  'incline',
  'decline',
  'romanian',
  'sumo',
  'hack',
  'bulgarian',
  'front',
  'reverse',
  'preacher',
  'hammer',
]
export function unnamedVariant(said: string, names: string[]) {
  const known = new Set(tokens(said))
  const flat = (text: string) => tokens(text).join('').replace(/s$/, '')
  if (names.some(name => flat(name) === flat(said))) return undefined
  return tokens(names[0]).find(
    word => VARIANTS.includes(word) && ![...known].some(other => other.slice(0, 4) === word.slice(0, 4)),
  )
}
const SHORT: Record<string, string> = {
  db: 'dumbbell',
  dbs: 'dumbbell',
  bb: 'barbell',
  dumbell: 'dumbbell',
  dumbells: 'dumbbell',
  dumbbells: 'dumbbell',
  rdl: 'romanian',
  rdls: 'romanian',
  inc: 'incline',
  dec: 'decline',
}
const tokens = (text: string) => (text.toLowerCase().match(/[a-z]+/g) ?? []).map(word => SHORT[word] ?? word)

/** The word that shows the note names a different lift from the one it was matched to, if there is one. */
export function conflictingWord(said: string, names: string[]) {
  const known = new Set(names.flatMap(tokens))
  return tokens(said).find(word => TELLING.includes(word) && !known.has(word))
}

/** Whether the words share anything with the lift's names, allowing for typos and plurals: "pushdowns" and "Tricep Pushdown" do. */
export function relatedName(said: string, names: string[]) {
  const start = (word: string) => word.slice(0, 3)
  const known = new Set(names.flatMap(tokens).map(start))
  return tokens(said).some(word => known.has(start(word)))
}

/** The lift as the note has it, with a word in front that the model left out: "lying" in "lying leg curl". */
export function fullName(said: string, note: string) {
  const at = said ? note.toLowerCase().indexOf(said.toLowerCase()) : -1
  const before =
    at > 0
      ? (note
          .slice(0, at)
          .match(/(?:[a-z]+[ -]+){1,2}$/i)?.[0]
          .match(/[a-z]+/gi) ?? [])
      : []
  const from = before.findIndex(word => tokens(word).some(item => TELLING.includes(item)))
  return from < 0 ? said : `${before.slice(from).join(' ')} ${said}`
}
/** Whether every word the person used is in this lift's name: "rows" could mean any row. */
export function couldMean(said: string, name: string) {
  const stem = (text: string) => tokens(text).map(word => word.replace(/s$/, ''))
  const words = stem(said)
  return words.length > 0 && words.every(word => stem(name).includes(word))
}

/** Lines or sentences that mention `name` closely enough to be about it. */
export const mentions = (note: string, said: string) => {
  const flat = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
  return Boolean(flat(said)) && flat(note).includes(flat(said))
}
