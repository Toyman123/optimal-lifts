// Node 25 and later ship their own localStorage, which is broken without a file and hides jsdom's.
// Use jsdom's in every Node version.
const { jsdom } = globalThis as unknown as { jsdom?: { window: Window } }
if (jsdom)
  for (const name of ['localStorage', 'sessionStorage'] as const)
    Object.defineProperty(globalThis, name, { configurable: true, value: jsdom.window[name] })
