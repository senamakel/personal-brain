import { expect, test } from 'vitest'
import { describe as say, type LangfuseDay } from './langfuse-status'

const ready = (groups: { calls: number; errors: number; cost: number }[], last: string | null = new Date(Date.now() - 300_000).toISOString()): LangfuseDay => ({
  status: 'ready', problem: null, traced: { last: last ? { at: last } : null, groups },
})

test('failed calls are what you see first', () => {
  expect(say(ready([{ calls: 10, errors: 0, cost: 1 }, { calls: 5, errors: 2, cost: 0.5 }]))).toEqual({
    level: 'warn', title: '2 calls failed', lines: ['24 h: 15 calls, $1.50', 'Last call 5 minutes ago'],
  })
  expect(say(ready([{ calls: 1, errors: 0, cost: 1 }]))).toMatchObject({ level: 'good', title: 'Langfuse is running' })
})

test('a quiet day and a new Langfuse are not problems', () => {
  expect(say(ready([]))).toMatchObject({ level: 'good', lines: ['Last call 5 minutes ago'] })
  expect(say(ready([], null))).toMatchObject({ level: 'good', lines: ['No model calls yet'] })
})

test('nobody is told that nothing is counted, because the page counts by itself', () => {
  for (const status of ['off', 'down'] as const) expect(say({ status, problem: null, traced: null }).lines.join()).not.toMatch(/aren't recorded/)
})

test('calls that are not being recorded are never shown as fine', () => {
  expect(say({ status: 'down', problem: null, traced: null }).level).toBe('bad')
  expect(say({ status: 'refused', problem: 'wrong keys', traced: null })).toMatchObject({ level: 'bad', lines: ['wrong keys'] })
  expect(say({ status: 'off', problem: null, traced: null }).level).toBe('off')
})
