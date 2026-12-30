import { describe, expect, test } from 'vitest'
import type { GraphPerson } from './api.ts'
import { fromSource, matchPeople } from './filter.ts'
import { groupActivity } from './activity.ts'
import { toDate } from './format.ts'
import { findTags, parseEntry, showValue, splitTags } from './tags.ts'

describe('tags in a title', () => {
  test('are taken out of it', () => {
    expect(splitTags('Hire a designer #Team #seed')).toEqual({ title: 'Hire a designer', tags: ['team', 'seed'] })
  })
  test('are found next to punctuation, so a private note is never missed', () => {
    expect(findTags('Quit my job (#private), then #Private.')).toEqual(['private', 'private'])
  })
  test('do not include C#, issue numbers or link fragments', () => {
    const title = 'Learn C# for #12 at https://a.test/page#top'
    expect(splitTags(title)).toEqual({ title, tags: [] })
  })
  test('leave a title behind when there is nothing else', () => {
    expect(splitTags('#private')).toEqual({ title: '#private', tags: ['private'] })
  })
})

describe('parseEntry', () => {
  test.each([
    ['#Investor', { tags: ['investor'] }],
    ['#seed round #vip', { tags: ['seed-round', 'vip'] }],
    ['tags: a, #B', { tags: ['a', 'b'] }],
    ['met at: Lisbon: the dinner', { key: 'met at', value: 'Lisbon: the dinner' }],
    ['site:https://a.test', { key: 'site', value: 'https://a.test' }],
    ['https://a.test', null],
    ['just text', null],
    ['key:', null],
    [': value', null],
    ['#', null],
  ])('%s', (text, expected) => expect(parseEntry(text)).toEqual(expected))
})

test('values that are not strings are readable', () => {
  expect([true, 3, ['a', false], { a: 1 }, 'x'].map(showValue)).toEqual(['Yes', '3', 'a, No', '{"a":1}', 'x'])
})

const person = (id: string, source: string, isMe = false): GraphPerson => ({
  id, name: id, company: null, role: null, source, isMe, messageCount: 0, lastMessageAt: null, lastContactAt: null, meetingCount: 0, callCount: 0, talkedTo: false,
})
const people = [person('me', 'manual', true), person('ada', 'linkedin'), person('bo', 'telegram')]

test('a source keeps its own people, their links and me', () => {
  const link = (source: string, target: string) => ({ id: source + target, source, target, strength: 1 })
  const shown = fromSource({ people, connections: [link('me', 'ada'), link('me', 'bo'), link('ada', 'bo')] }, 'linkedin')
  expect(shown.people.map((p) => p.id)).toEqual(['me', 'ada'])
  expect(shown.connections.map((c) => c.id)).toEqual(['meada'])
})

test('#tag finds people whatever the case, and only by the whole tag', () => {
  const tags = new Map([['ada', ['investor', 'seed-round']], ['bo', []]])
  const found = (search: string) => matchPeople(people, search, tags).map((p) => p.id)
  expect(found('#INVESTOR')).toEqual(['ada'])
  expect(found('#Seed Round')).toEqual(['ada'])
  expect(found('#invest')).toEqual([])
  expect(found('#')).toEqual([])
  expect(found('bo')).toEqual(['bo'])
})

test('dates from SQLite are read as UTC', () => {
  expect(toDate('2026-12-30 10:00:00').toISOString()).toBe('2026-12-30T10:00:00.000Z')
  expect(toDate('2026-12-30T10:00:00Z').toISOString()).toBe('2026-12-30T10:00:00.000Z')
})

test('months are grouped only when there are too many to draw', () => {
  const months = Array.from({ length: 30 }, (_, i) => ({
    month: `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
    sent: 1,
    received: 2,
  }))
  expect(groupActivity(months, 40)).toMatchObject({ unit: 'month', buckets: { length: 30 } })
  const quarters = groupActivity(months, 12)
  expect(quarters.unit).toBe('quarter')
  expect(quarters.buckets[1]).toEqual({ label: 'Q2 2024', sent: 3, received: 6 })
  expect(groupActivity(months, 5).buckets.map((b) => [b.label, b.sent])).toEqual([['2024', 12], ['2025', 12], ['2026', 6]])
})
