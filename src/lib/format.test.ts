import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { ago, dateOf, dayName, daysAgo, dollars, isoOf, short, timeOf } from './format.ts'

// Without a zone, so these are times where the test runs.
beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-12-31T09:00:00') }))
afterEach(() => void vi.useRealTimers())

describe('days are those of the calendar, not blocks of 24 hours', () => {
  test.each([
    ['2026-12-31T00:01:00', 'today'],
    ['2026-12-31T23:00:00', 'today'],
    ['2026-12-30T23:00:00', 'yesterday'],
    ['2026-12-30T00:00:00', 'yesterday'],
    ['2026-12-29T10:00:00', '2 days ago'],
    ['2026-12-29T23:59:00', '2 days ago'],
    ['2026-12-31', 'today'],
    ['2026-12-30', 'yesterday'],
    ['2026-10-01T12:00:00', '91 days ago'],
    ['2026-09-01T12:00:00', '3 months ago'],
  ])('%s is %s', (at, expected) => expect(daysAgo(at)).toBe(expected))
})

test('ago counts hours first, then days of the calendar', () => {
  expect(ago('2026-12-31T08:59:30')).toBe('just now')
  expect(ago('2026-12-30T23:00:00')).toBe('10 hours ago')
  expect(ago('2026-12-30T08:00:00')).toBe('yesterday')
  expect(ago('2026-12-29T10:00:00')).toBe('2 days ago')
  expect(ago('2026-12-16T09:00:00')).toBe('2 weeks ago')
  expect(ago('2027-01-01T10:00:00')).toBe('tomorrow')
})

test('something that is no date never throws, and is never shown as one', () => {
  for (const at of ['yesterday', '', '2026-99-99', 'null']) {
    expect(isoOf(at)).toBeUndefined()
    for (const show of [ago, daysAgo, dateOf, dayName, timeOf]) expect(show(at)).toBe('no date')
  }
  expect(isoOf('2026-12-30 10:00:00')).toBe('2026-12-30T10:00:00.000Z')
})

test('small amounts keep digits that mean something', () => {
  expect([0, 0.00042, 0.5, 12.345].map(dollars)).toEqual(['$0.00', '$0.00042', '$0.5000', '$12.35'])
  expect([1284, 12_900].map(short)).toEqual(['1,284', '12.9K'])
})
