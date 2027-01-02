// @vitest-environment node
import { expect, test } from 'vitest'
import { chosen, DAILY, daily, plist, timeOf, type Run } from './plan.ts'
import { deviceSources } from '../device/sources/index.ts'

function record(fails: (program: string, args: string[]) => boolean = () => false) {
  const calls: string[] = []
  const run: Run = (program, args) => (calls.push([program, ...args].join(' ')), !fails(program, args))
  return { calls, run, forget: (source: string) => void calls.push(`forget ${source}`) }
}

test('only apps that are in the brain already are imported, and meetings and calls last', () => {
  expect(chosen(['calls', 'calendar', 'linkedin', 'whatsapp', 'contacts'])).toEqual(['contacts', 'whatsapp', 'calendar', 'calls'])
})
test('every app on this Mac that can be read is known', () => {
  expect(deviceSources.map((s) => s.name).filter((name) => name !== 'telegram' && !DAILY.includes(name))).toEqual([])
})
test('nothing goes to a model unless asked', () => {
  const { calls, run, forget } = record()
  expect(daily(['whatsapp', 'apple-mail'], { wide: true }, run, forget)).toEqual([])
  expect(calls).toEqual([
    'export whatsapp', 'import data/device/whatsapp.jsonl --no-llm', 'forget whatsapp',
    'export apple-mail --wide', 'import data/device/apple-mail.jsonl --no-llm', 'forget apple-mail',
  ])
})
test('with --ai the new texts are read once, after everything came in', () => {
  const { calls, run, forget } = record()
  daily(['contacts'], { ai: true }, run, forget)
  expect(calls.slice(-2)).toEqual(['import', 'embed'])
})
test('an app that can\'t be read is not imported from an old file, and the others still come in', () => {
  const { calls, run, forget } = record((program, [source]) => program === 'export' && source === 'whatsapp')
  expect(daily(['whatsapp', 'calls'], {}, run, forget)).toEqual(['whatsapp'])
  expect(calls).toEqual(['export whatsapp', 'forget whatsapp', 'export calls', 'import data/device/calls.jsonl --no-llm', 'forget calls'])
})
test('a failed import also leaves no exported file behind', () => {
  const { calls, run, forget } = record((program) => program === 'import')
  expect(daily(['calls'], {}, run, forget)).toEqual(['calls'])
  expect(calls.at(-1)).toBe('forget calls')
})

test('times', () => {
  expect(timeOf('09:30')).toEqual({ hour: 9, minute: 30 })
  for (const wrong of ['24:00', '9', '12:60', '']) expect(timeOf(wrong), wrong).toBeUndefined()
})
test('the file for macOS has the time, the options and escaped paths', () => {
  const text = plist({ node: '/n/node', root: '/a & b', args: ['--wide'], path: '/bin', log: '/a & b/log', hour: 7, minute: 5 })
  expect(text).toContain('<string>/a &amp; b</string>')
  expect(text).toContain('<string>--wide</string>')
  expect(text).toContain('<key>Hour</key><integer>7</integer><key>Minute</key><integer>5</integer>')
})
