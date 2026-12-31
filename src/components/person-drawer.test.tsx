// @vitest-environment jsdom
import { api, pause, show } from '@/test/dom'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { useBrain } from '@/store'
import { PersonDrawer } from './person-drawer'

const message = (i: number) => ({ id: String(i), channel: 'telegram', fromMe: false, body: `Message ${i}`, sentAt: '2026-01-01T10:00:00Z', account: null, openIn: null, person: { id: '2', name: 'Ada', isMe: false }, group: null })
const ada = {
  id: '2', name: 'Ada', nameSource: 'set', source: 'telegram', role: 'Founder', company: 'Orbit', isMe: false, tags: [], props: {}, accounts: [], talkedTo: true, messageCount: 20, groupMessageCount: 0, meetingCount: 0, callCount: 0,
  lastContactAt: new Date(Date.now() - 86_400_000 * 40).toISOString(), lastMessageAt: null, aiPrivate: false, aiReads: true, modelFacts: 0, sameElsewhere: [], notes: null, groups: [], groupMessages: [], mentionedIn: [], events: [],
  openIn: { url: 'https://t.me/ada', label: 'Open in Telegram' },
  facts: [{ id: '1', kind: 'need', value: 'A designer', saidAt: '2026-01-01', stale: false, confidence: 1, messageId: null }, { id: '2', kind: 'skill', value: 'Rust', saidAt: '2026-01-01', stale: false, confidence: 1, messageId: null }],
  insights: [{ id: '1', title: 'Introduce Ada', body: '', score: 0.9, props: {}, people: [] }], messages: Array.from({ length: 20 }, (_, i) => message(i)),
}
let person: Record<string, unknown>
beforeEach(() => {
  person = { ...ada }
  useBrain.setState((s) => ({ version: s.version + 1 }))
  api.reply = ({ query }) => (query.includes('person(id') ? { person } : {})
})
const text = () => screen.getByRole('dialog').textContent!

test('what you need before you talk comes first, what you set up comes last', async () => {
  await show(<PersonDrawer id="2" />)
  const order = ['Last contact', 'Open in Telegram', 'Needs, offers and plans', 'Introduce Ada', 'Message 0', 'Rust', 'Tags and AI', 'Keep away from AI'].map((t) => [t, text().indexOf(t)] as const)
  expect(order.filter(([, at]) => at < 0)).toEqual([])
  expect(order.map(([t]) => t)).toEqual([...order].sort((a, b) => a[1] - b[1]).map(([t]) => t))
})

test('a long conversation is short at first', async () => {
  await show(<PersonDrawer id="2" />)
  expect(text()).toContain('Message 5')
  expect(text()).not.toContain('Message 6')
  fireEvent.click(screen.getByRole('button', { name: 'Show more of 20 messages' }))
  await pause()
  expect(text()).toContain('Message 19')
  expect(screen.queryByRole('button', { name: /Show/ })).toBeNull()
})

test.each([
  ['AI may read this', {}],
  ['Kept away from AI', { aiPrivate: true }],
  ['AI doesn’t read this app', { aiReads: false }],
])('says at the top: %s', async (words, more) => {
  Object.assign(person, more)
  await show(<PersonDrawer id="2" />)
  expect(text().indexOf(words)).toBeGreaterThan(-1)
  expect(text().indexOf(words)).toBeLessThan(text().indexOf('Last contact'))
})

test('you have no distance to yourself, and no switch', async () => {
  person.isMe = true
  await show(<PersonDrawer id="2" />)
  expect(text()).not.toMatch(/Last contact|Keep away|AI may read/)
})
