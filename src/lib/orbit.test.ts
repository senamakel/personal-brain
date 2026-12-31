// @vitest-environment node
import { expect, test } from 'vitest'
import type { GraphPerson } from '@/lib/api'
import { distanceOf, drifting, OUTERMOST, ringOf } from '@/lib/orbit'

const NOW = Date.parse('2026-12-31T12:00:00Z')
const before = (days: number) => new Date(NOW - days * 86_400_000).toISOString()
const person = (more: Partial<GraphPerson> = {}): GraphPerson => ({
  id: '1', name: 'Ada', company: null, role: null, source: 'telegram', isMe: false, messageCount: 20, talkedTo: true, meetingCount: 0, callCount: 0, lastMessageAt: null, lastContactAt: before(100), ...more,
})
const ring = (days: number, more: Partial<GraphPerson> = {}) => ringOf(person({ lastContactAt: before(days), ...more }), NOW)

test('the ring is how long ago you were in contact', () => {
  expect([0, 30, 31, 182, 183, 3 * 365, 3 * 365 + 1].map((d) => ring(d))).toEqual([0, 0, 1, 1, 2, 2, OUTERMOST])
})
test('a meeting still to come counts as close', () => expect(ring(-5)).toBe(0))
test('whom you never answered is outermost, unless you met or spoke', () => {
  expect(ring(1, { talkedTo: false })).toBe(OUTERMOST)
  expect(ring(1, { talkedTo: false, meetingCount: 1 })).toBe(0)
  expect(ring(1, { talkedTo: false, callCount: 1 })).toBe(0)
})
test('no contact and a broken date are outermost too', () => {
  expect(ringOf(person({ lastContactAt: null }), NOW)).toBe(OUTERMOST)
  expect(ringOf(person({ lastContactAt: 'yesterday' }), NOW)).toBe(OUTERMOST)
})
test('the words say the same as the ring', () => {
  expect(distanceOf(person({ lastContactAt: null }))).toBe('No contact yet')
  expect(distanceOf(person())).toMatch(/^Last contact /)
  expect(distanceOf(person({ talkedTo: false }))).toContain('you never wrote back')
})

test('drifting: talked a lot, then quiet, the closest first', () => {
  const people = [
    person({ id: '1', messageCount: 9 }), person({ id: '2', messageCount: 50 }),
    person({ id: '3', messageCount: 7 }), // hardly knew them
    person({ id: '4', lastContactAt: before(59) }), person({ id: '5', lastContactAt: before(731) }),
    person({ id: '6', talkedTo: false }), person({ id: '7', isMe: true }), person({ id: '8', lastContactAt: null }), person({ id: '9', lastContactAt: 'never' }),
  ]
  expect(drifting(people, 5, NOW).map((p) => p.id)).toEqual(['2', '1'])
  expect(drifting(people, 1, NOW)).toHaveLength(1)
  expect(drifting([], 5, NOW)).toEqual([])
})
