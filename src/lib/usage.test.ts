import { expect, test } from 'vitest'
import { dollars, duration } from './format'
import { agentName, compared, groupBy, groupPoints, highlights, noApp, price, reasonOf, stageName, tokensOf, type Group } from './usage'

const group = (change: Partial<Group>): Group => ({ stage: 'agents', agent: 'critic', model: 'm', place: 'openrouter', source: 's', calls: 1, failed: 0, inputTokens: 10, outputTokens: 1, cost: 1, unpriced: 0, ms: 100, lastAt: '2026-01-01', ...change })

test('groups add up by any column, the most used first', () => {
  const groups = [group({}), group({ agent: 'matchmaker', inputTokens: 50, cost: 0 }), group({ source: 't', failed: 1, unpriced: 1, lastAt: '2026-02-01' })]
  expect(groupBy(groups, 'agent')).toEqual([
    { name: 'matchmaker', place: null, calls: 1, failed: 0, inputTokens: 50, outputTokens: 1, cost: 0, unpriced: 0, ms: 100, lastAt: '2026-01-01' },
    { name: 'critic', place: null, calls: 2, failed: 1, inputTokens: 20, outputTokens: 2, cost: 2, unpriced: 1, ms: 200, lastAt: '2026-02-01' },
  ])
  // Nothing is lost, whatever they are grouped by.
  for (const column of ['stage', 'agent', 'model', 'place', 'source'] as const) expect(groupBy(groups, column).reduce((n, r) => n + tokensOf(r), 0), column).toBe(73)
  expect(groupBy([], 'agent')).toEqual([])
})

test('a model on this computer is not mixed up with the same one on the internet', () => {
  expect(groupBy([group({}), group({ place: 'local', cost: 0, calls: 3 })], 'model').map((r) => [r.name, r.place, r.calls])).toEqual([['m', 'local', 3], ['m', 'openrouter', 1]])
})

test('it says what was used the most, and leaves out what there is none of', () => {
  const groups = [group({ calls: 9, inputTokens: 5 }), group({ agent: 'chat', model: 'big', inputTokens: 90, cost: 5 }), group({ agent: 'fact-extractor', model: 'small', place: 'local', cost: 0, calls: 2 })]
  expect(highlights(groups)).toEqual([
    { title: 'Busiest helper', name: 'Critic', text: '9 requests' },
    { title: 'Most used model', name: 'big', text: '91 tokens' },
    { title: 'Most used on this computer', name: 'small', text: '2 requests, free' },
    { title: 'Cost the most', name: 'big', text: '$5.00' },
  ])
  expect(highlights([group({ place: 'local', cost: 0 })]).map((f) => f.title)).toEqual(['Busiest helper', 'Most used model', 'Most used on this computer'])
  expect(highlights([group({})]).map((f) => f.title)).toEqual(['Busiest helper', 'Most used model', 'Cost the most'])
  // Some local programs never say how many tokens they used.
  expect(highlights([group({ inputTokens: 0, outputTokens: 0, cost: 0 })]).map((f) => f.title)).toEqual(['Busiest helper'])
  expect(highlights([])).toEqual([])
})

test('a change is said in words', () => {
  const say = (now: number, before: number) => compared(now, before, 'WEEK')
  expect(say(1, 1)).toBe('About the same as the 7 days before')
  expect(say(1.3, 1)).toBe('30% more than the 7 days before')
  expect(say(0.25, 1)).toBe('75% less than the 7 days before')
  expect(say(0, 1)).toBe('100% less than the 7 days before')
  expect(say(2, 1)).toBe('2 times as much as the 7 days before')
  expect(say(2.5, 1)).toBe('2.5 times as much as the 7 days before')
  expect(say(30.4, 1)).toBe('30 times as much as the 7 days before')
  expect(say(5, 0)).toBeNull()
  expect(compared(5, 1, 'ALL')).toBeNull()
})

test('every helper and problem of the server has a name, and new ones show as they are', () => {
  for (const agent of ['fact-extractor', 'embedder', 'search', 'matchmaker', 'follow-up', 'second-look', 'critic', 'chat']) expect(agentName(agent), agent).not.toBe(agent)
  for (const stage of ['extract', 'embed', 'search', 'agents', 'chat']) expect(stageName(stage), stage).not.toBe(stage)
  for (const reason of ['key', 'money', 'model', 'refused', 'busy', 'slow', 'service', 'unreachable']) expect(reasonOf(reason), reason).not.toBe(reasonOf('unusable'))
  expect([agentName('new-one'), stageName('new'), reasonOf(null), reasonOf('new')]).toEqual(['new-one', 'new', reasonOf('unusable'), reasonOf('unusable')])
  expect([noApp('chat'), noApp('telegram'), noApp('toString')]).toEqual(['Your questions', undefined, undefined])
})

test('hours add up to days, and days to months when there is no room', () => {
  const hours = Array.from({ length: 72 }, (_, i) => ({ at: new Date(2026, 1, 1, i).toISOString(), calls: 1, inputTokens: 1, outputTokens: 2, cost: 0.5 }))
  const week = groupPoints(hours, 'WEEK', 50)
  expect(week.unit).toBe('day')
  expect(week.buckets).toEqual(['1 Feb', '2 Feb', '3 Feb'].map((label) => ({ label, calls: 24, inputTokens: 24, outputTokens: 48, cost: 12 })))
  expect(groupPoints(hours.slice(0, 24), 'DAY', 50).buckets).toHaveLength(24)

  const days = Array.from({ length: 60 }, (_, i) => ({ at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), calls: 1, inputTokens: 1, outputTokens: 0, cost: 0 }))
  expect(groupPoints(days, 'ALL', 60)).toMatchObject({ unit: 'day', buckets: { length: 60 } })
  expect(groupPoints(days, 'ALL', 59).buckets.map((b) => [b.label, b.inputTokens])).toEqual([['Jan 2026', 31], ['Feb 2026', 28], ['Mar 2026', 1]])
  // The points themselves stay as they were, for the next chart.
  expect(hours[0].cost).toBe(0.5)
  expect(groupPoints([], 'ALL', 10).buckets).toEqual([])
})

test('small amounts stay readable', () => {
  expect([0, 0.00000036, 0.0001, 2].map(price)).toEqual(['$0.00', 'under $0.0001', '$0.0001', '$2.00'])
  expect([0, 0.000089, 0.0031, 0.048, 1.5, 1234].map(dollars)).toEqual(['$0.00', '$0.000089', '$0.0031', '$0.0480', '$1.50', '$1,234.00'])
  expect([90, 2345, 90_000].map(duration)).toEqual(['90 ms', '2.3 s', '2 min'])
})
