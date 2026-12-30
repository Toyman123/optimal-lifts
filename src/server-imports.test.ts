import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'

// Vercel runs api/ as plain Node modules, where an import without ".js" crashes the whole function.
test('every file the server loads imports others with .js', () => {
  const missing: string[] = [],
    seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const [, names, path] of readFileSync(file, 'utf8').matchAll(
      /^(?:import|export)\s+([^'"]*?)from\s+'(\.[^']+)'/gm,
    )) {
      if (names.startsWith('type ')) continue
      if (!path.endsWith('.js')) missing.push(`${file}: ${path}`)
      visit(join(dirname(file), path.replace(/\.js$/, '') + '.ts'))
    }
  }
  visit('api/parse.ts')
  visit('api/coach.ts')
  expect(seen).toContain('src/note-numbers.ts')
  expect(missing).toEqual([])
})
