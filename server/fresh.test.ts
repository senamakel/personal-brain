// @vitest-environment node
import { expect, test } from 'vitest'
import { openDb } from './db.ts'
import { freshness, freshnessSql, isStale } from './fresh.ts'

const TODAY = new Date('2026-12-30T12:00:00Z')

test('the SQL and the function agree', () => {
  const db = openDb(':memory:')
  const query = db.prepare(`SELECT ${freshnessSql('?1', '?2', '?3')} AS f`)
  for (const kind of ['need', 'offer', 'plan', 'skill', 'constructor'])
    for (const at of ['2026-12-30T11:00:00.000Z', '2027-03-01T00:00:00Z', '2026-06-01T00:00:00Z', '2019-01-01T00:00:00Z', null])
      expect((query.get(kind, at, TODAY.toISOString()) as { f: number }).f).toBeCloseTo(freshness(kind, at, TODAY), 5)
})

test('a need is old after half a year, an offer after two', () => {
  expect(isStale('need', '2026-08-01T00:00:00Z', TODAY)).toBe(false)
  expect(isStale('need', '2026-06-01T00:00:00Z', TODAY)).toBe(true)
  expect(isStale('offer', '2025-06-01T00:00:00Z', TODAY)).toBe(false)
  expect(isStale('offer', '2024-06-01T00:00:00Z', TODAY)).toBe(true)
  expect(isStale('role', '2010-01-01T00:00:00Z', TODAY)).toBe(false)
})
