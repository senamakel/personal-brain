import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { Steps } from './steps'
import type { Step } from './stream'

const steps = (n: number, running = false): Step[] => Array.from({ length: n }, (_, i) => ({ type: 'tool', id: String(i), summary: `Lookup ${i}`, running: running && i === n - 1 }))
const root = (s: Step[]) => renderToStaticMarkup(<Steps steps={s} />).match(/^<\w+/)![0]

// React throws away whether you opened the list as soon as another element takes its place.
test('the list stays the same element while lookups start and end', () => {
  const seen = [steps(1, true), steps(1), steps(4, true), steps(4), steps(5, true), steps(5)].map(root)
  expect(new Set(seen)).toEqual(new Set(['<details']))
})

test('a folded list shows what is being looked up now', () => {
  const summary = (s: Step[]) => renderToStaticMarkup(<Steps steps={s} />).match(/<summary[^]*<\/summary>/)![0]
  expect(summary(steps(5, true))).toContain('Lookup 4')
  expect(summary(steps(5))).not.toContain('Lookup 4')
  expect(summary(steps(5))).toContain('5 lookups')
})
