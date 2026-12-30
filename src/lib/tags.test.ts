import { describe, expect, test } from 'vitest'
import type { Person } from './api.ts'
import { fromSource, matchPeople } from './filter.ts'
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

const person = (id: string, source: string, isMe = false): Person => ({ id, name: id, company: null, role: null, source, isMe })
const people = [person('me', 'manual', true), person('ada', 'linkedin'), person('bo', 'telegram')]

test('a source keeps its own people, their links and me', () => {
  const link = (source: string, target: string) => ({ id: source + target, source, target, strength: 1 })
  const both = { id: '1', title: '', body: '', score: 1, people: [people[2], people[1]] }
  const lead = (p: Person) => ({ id: p.id, kind: 'need' as const, value: '', person: p })
  const shown = fromSource(
    {
      people,
      connections: [link('me', 'ada'), link('me', 'bo'), link('ada', 'bo')],
      insights: [both],
      leads: [lead(people[1]), lead(people[2])],
    },
    'linkedin',
  )
  expect(shown.people.map((p) => p.id)).toEqual(['me', 'ada'])
  expect(shown.connections.map((c) => c.id)).toEqual(['meada'])
  expect(shown.insights[0].people.map((p) => p.id)).toEqual(['ada', 'bo'])
  expect(shown.leads.map((l) => l.person.id)).toEqual(['ada'])
})

test('#tag finds people whatever the case, and only by the whole tag', () => {
  const tags = new Map([['ada', ['investor', 'seed-round']], ['bo', []]])
  const found = (search: string) => matchPeople(people, search, tags).map((p) => p.id)
  expect(found('#INVESTOR')).toEqual(['ada'])
  expect(found('#Seed Round')).toEqual(['ada'])
  expect(found('#invest')).toEqual([])
  expect(found('#')).toEqual(['ada'])
  expect(found('bo')).toEqual(['bo'])
})
