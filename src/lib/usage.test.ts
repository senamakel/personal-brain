import { expect, test } from 'vitest'
import { dollars, duration } from './format'
import { groupBy, groupPoints, totalOf, type Group } from './usage'

const group = (change: Partial<Group>): Group => ({ stage: 'agents', agent: 'critic', model: 'm', source: 's', calls: 1, errors: 0, inputTokens: 10, outputTokens: 1, cost: 1, ...change })

test('groups add up by any column, most expensive first', () => {
  const groups = [group({}), group({ agent: 'matchmaker', cost: 5 }), group({ source: 't', errors: 1 })]
  expect(groupBy(groups, 'agent').map((g) => [g.name, g.calls, g.cost])).toEqual([['matchmaker', 1, 5], ['critic', 2, 2]])
  expect(totalOf(groups)).toEqual({ calls: 3, errors: 1, inputTokens: 30, outputTokens: 3, cost: 7 })
  // Free models are compared by tokens.
  expect(groupBy([group({ cost: 0 }), group({ model: 'big', cost: 0, inputTokens: 99 })], 'model')[0].name).toBe('big')
})

test('hours add up to days, and days to months when there is no room', () => {
  const hours = Array.from({ length: 72 }, (_, i) => ({ at: new Date(2026, 1, 1, i).toISOString(), inputTokens: 1, outputTokens: 2, cost: 0.5 }))
  const week = groupPoints(hours, 'WEEK', 50)
  expect(week.unit).toBe('day')
  expect(week.buckets).toEqual(['1 Feb', '2 Feb', '3 Feb'].map((label) => ({ label, inputTokens: 24, outputTokens: 48, cost: 12 })))
  expect(groupPoints(hours.slice(0, 24), 'DAY', 50).buckets).toHaveLength(24)

  const days = Array.from({ length: 60 }, (_, i) => ({ at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), inputTokens: 1, outputTokens: 0, cost: 0 }))
  expect(groupPoints(days, 'ALL', 60)).toMatchObject({ unit: 'day', buckets: { length: 60 } })
  expect(groupPoints(days, 'ALL', 59).buckets.map((b) => [b.label, b.inputTokens])).toEqual([['Jan 2026', 31], ['Feb 2026', 28], ['Mar 2026', 1]])
})

test('small amounts stay readable', () => {
  expect([0, 0.000089, 0.0031, 0.048, 1.5, 1234].map(dollars)).toEqual(['$0.00', '$0.000089', '$0.0031', '$0.0480', '$1.50', '$1,234.00'])
  expect([90, 2345, 90_000].map(duration)).toEqual(['90 ms', '2.3 s', '2 min'])
})
