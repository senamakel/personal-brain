// @vitest-environment node
import { expect, test } from 'vitest'
import { progressOf, WORK } from '@/lib/progress'

const app = (status: string, stages: Record<string, [done: number, pending: number, failed?: number]>) => ({ status, stages: Object.entries(stages).map(([key, [done, pending, failed = 0]]) => ({ key, done, pending, failed })) })

test('adds up every app, and the first step with something left comes next', () => {
  const { steps, next, empty } = progressOf([
    app('active', { import: [9, 0], clean: [5, 0], extract: [3, 2], embed: [0, 5], agents: [0, 0] }),
    app('active', { clean: [4, 0], extract: [1, 1, 2], embed: [1, 0], agents: [0, 0] }),
  ])
  expect(empty).toBe(false)
  expect(steps.map((s) => s.state)).toEqual(['done', 'waiting', 'waiting', 'nothing'])
  expect(next).toMatchObject({ key: 'extract', pending: 3, failed: 2 })
})
test('nothing waits when all is done, and an app that is only possible does not count', () => {
  expect(progressOf([app('active', { clean: [5, 0], extract: [5, 0] })]).next).toBeNull()
  expect(progressOf([app('ready', { clean: [0, 7] })])).toMatchObject({ next: null, empty: true })
})
test('whatever costs money asks first, and the free step never uses an AI', () => {
  for (const w of WORK.filter((w) => w.key !== 'clean')) expect(w.say, w.key).toContain('wait for my yes')
  expect(WORK[0].command).toContain('--no-llm')
})
test('one and many are said right', () => {
  for (const w of WORK) expect(w.what(1), w.key).toMatch(/^1 (message|text|look) /)
  expect(WORK[3].what(2)).toBe('2 looks at people you know are waiting.')
})
