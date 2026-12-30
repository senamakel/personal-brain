import { expect, test } from 'vitest'
import type { GraphPerson } from './api.ts'
import { armColor, layOut, orbit, type Star } from './galaxy.ts'
import { SIGNALS } from './signals'

const NOW = Date.parse('2026-12-30T00:00:00Z')
const person = (id: string, lastMessageAt: string | null, talkedTo = true): GraphPerson => ({
  id, name: id, company: null, role: null, source: 't', isMe: id === 'me', messageCount: 1, lastMessageAt, lastContactAt: lastMessageAt, meetingCount: 0, callCount: 0, talkedTo: talkedTo && lastMessageAt !== null,
})
const people = [
  person('old', '2020-01-01T00:00:00Z'), person('me', null), person('pitch', '2026-12-29T00:00:00Z', false), person('new', '2026-12-28T00:00:00Z'),
  person('quiet', null), person('mid', '2026-09-01T00:00:00Z'), person('older', '2019-01-01T00:00:00Z'),
]
const out = (s: Star) => Math.hypot(s.x, s.z)

test('the sooner you talked, the closer they are; unanswered and silent people are further out', () => {
  const { stars, rings } = layOut(people, [], NOW)
  expect([...stars].sort((a, b) => out(a) - out(b)).map((s) => s.id)).toEqual(['me', 'new', 'mid', 'old', 'older', 'pitch', 'quiet'])
  expect(stars.map((s) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6])
  // A ring is between the people it separates.
  const radius = (id: string) => out(stars.find((s) => s.id === id)!)
  const month = rings.find((r) => r.label === '1 month ago')!.radius
  expect(month).toBeGreaterThan(radius('new'))
  expect(month).toBeLessThan(radius('mid'))
})

test('a constellation joins its people with one line fewer than it has stars, and ignores anyone not shown', () => {
  const many = Array.from({ length: 40 }, (_, i) => person(`p${i}`, `2026-0${1 + (i % 9)}-01T00:00:00Z`))
  const ids = many.map((p) => p.id)
  const { constellations, stars } = layOut(many, [{ name: 'AI', people: [...ids.slice(0, 20), 'gone'] }, { name: 'Crypto', people: ids.slice(20) }, { name: 'Empty', people: ['gone'] }], NOW)
  expect(constellations.map((c) => c.name)).toEqual(['AI', 'Crypto'])
  for (const c of constellations) {
    const joined = new Set(c.lines.flat().map((s) => s.id))
    expect(joined.size).toBe(c.lines.length + 1)
    expect(joined.size).toBeGreaterThan(3)
    for (const id of joined) expect(c.people).toContain(id)
  }
  expect(stars.every((s) => [s.x, s.y, s.z].every(Number.isFinite))).toBe(true)
})

test('nobody at all, or only you, is fine', () => {
  expect(layOut([], [], NOW)).toMatchObject({ stars: [], constellations: [], rings: [] })
  expect(layOut([person('me', null)], [], NOW).stars).toHaveLength(1)
})

test('constellations next to each other differ in colour, and none looks like a need, an offer or a plan', () => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const apart = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i]))
  for (let i = 0; i < 12; i++) {
    expect(apart(armColor(i), armColor(i + 1))).toBeGreaterThan(50)
    for (const { color } of Object.values(SIGNALS)) expect(apart(armColor(i), color)).toBeGreaterThan(90)
  }
})

test('the sources go around you, evenly and all at the same distance', () => {
  const planets = orbit([{ source: 'linkedin', count: 9, notes: false }, { source: 'whatsapp', count: 5, notes: false }, { source: 'notion', count: 7, notes: true }])
  expect(planets.map((p) => p.source)).toEqual(['linkedin', 'whatsapp', 'notion'])
  const gaps = planets.map((p, i) => Math.hypot(p.at.x - planets[(i + 1) % 3].at.x, p.at.z - planets[(i + 1) % 3].at.z))
  for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0])
  for (const { at } of planets) expect(Math.hypot(at.x, at.z)).toBeCloseTo(50)
  expect(orbit([])).toEqual([])
})
