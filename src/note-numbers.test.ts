import { expect, it } from 'vitest'
import { withDigits } from './note-numbers'

it.each([
  ['three sets at one oh five for ten', '3 sets at 105 for 10'],
  ['two-oh-five for 5', '205 for 5'],
  ['one forty for ten, twice', '140 for 10, twice'],
  ['a hundred and five for eight', '105 for 8'],
  ['oh man, five reps', 'oh man, 5 reps'],
  ['that one was hard', 'that one was hard'],
])('reads "%s" as "%s"', (spoken, digits) => expect(withDigits(spoken)).toBe(digits))
