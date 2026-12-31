// @vitest-environment jsdom
import { api, pause, show } from '@/test/dom'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import type { Insight } from '@/lib/api'
import { useBrain } from '@/store'
import { Today } from './today'

const app = (id: string, name: string, url: string | null) => ({ id, name, source: 'telegram', openIn: url ? { url, label: 'Open in Telegram' } : null })
const insight = (id: string, title: string, people = [app('2', 'Ada Byron', 'https://t.me/ada'), app('3', 'Ben', null)]) =>
  ({ id, title, body: 'She needs a designer.', score: 0.8, createdBy: 'matchmaker', createdAt: '2026-01-01', evidenceAt: null, messageIds: ['9'], props: {}, people }) as unknown as Insight
const fact = (id: string, kind: string, value: string) => ({ id, kind, value, saidAt: '2026-01-01', person: { id: '2', name: 'Ada' } })
const long = new Date(Date.now() - 200 * 86_400_000).toISOString()
const friend = (id: string, more = {}) => ({ id, name: `Friend ${id}`, source: 'telegram', tags: [], isMe: false, talkedTo: true, messageCount: 30, lastContactAt: long, lastMessageAt: long, ...more })

let day: Record<string, unknown>
let setup: Record<string, unknown>
let people: unknown[]
beforeEach(() => {
  day = { stats: { people: 5 }, insights: [insight('1', 'Introduce Ada to Ben')], insightTotals: [{ id: '1' }], needs: [], offers: [], plans: [], events: [] }
  setup = { settings: { ready: true }, aiSources: [{ source: 'telegram', on: true, people: 5, notes: 0, messages: 9 }] }
  people = []
  useBrain.setState((s) => ({ version: s.version + 1, scope: null, notes: [], people: [], graphLoaded: false, error: null }))
  api.reply = ({ query }) =>
    query.includes('graph') ? { graph: { people, connections: [], topics: [] } } : query.includes('stats(') ? day : query.includes('aiSources') ? setup : query.includes('setProps') ? { setProps: { status: 'done' } } : query.includes('updateNote') ? { updateNote: { id: '7' } } : {}
})

test('says how much is waiting, and lets you write to people straight away', async () => {
  await show(<Today />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('1 thing worth your time')
  const link = screen.getByRole('link', { name: /Write to Ada/ })
  expect(link.getAttribute('href')).toBe('https://t.me/ada')
  // Nobody can be written to where there is no address.
  expect(screen.queryByRole('link', { name: /Write to Ben/ })).toBeNull()
})

test('“See why” opens that very insight', async () => {
  await show(<Today />)
  expect(screen.getByRole('link', { name: /See why/ }).getAttribute('href')).toBe('#/insights?open=1')
})

test('done can be undone, back to what it was', async () => {
  await show(<Today />)
  fireEvent.click(screen.getByRole('button', { name: /^Mark as done/ }))
  await pause()
  expect(api.sent('setProps').at(-1)).toMatchObject({ id: '1', props: { status: 'done' } })
  expect(screen.getByRole('status').textContent).toContain('Done: Introduce Ada to Ben')
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  await pause()
  expect(api.sent('setProps').at(-1)).toMatchObject({ id: '1', props: { status: null } })
  expect(screen.queryByRole('status')).toBeNull()
})

test('an empty brain shows only how to begin', async () => {
  day.stats = { people: 0 }
  setup = { settings: { ready: false }, aiSources: [] }
  await show(<Today />)
  expect(screen.getByRole('link', { name: 'Choose an app' })).toBeTruthy()
  expect(screen.queryByText('What people told you')).toBeNull()
})

test('a source without people is no empty brain', async () => {
  day.stats = { people: 0 }
  useBrain.setState({ scope: 'telegram' })
  await show(<Today />)
  expect(screen.getByText('What people told you')).toBeTruthy()
})

test('needs, offers and plans are told apart in words', async () => {
  Object.assign(day, { needs: [fact('1', 'need', 'A designer')], offers: [fact('2', 'offer', 'A desk')], plans: [fact('3', 'plan', 'Move to Rome')] })
  await show(<Today />)
  for (const [name, value] of [['Needs', 'A designer'], ['Offers', 'A desk'], ['Plans', 'Move to Rome']])
    expect(within(screen.getByRole('heading', { name }).closest('section')!).getByText(value)).toBeTruthy()
})

test('shows who went quiet, but not somebody you never wrote to', async () => {
  people = [friend('1'), friend('2', { talkedTo: false }), friend('3', { lastContactAt: new Date().toISOString() })]
  await show(<Today />)
  await pause()
  const drifting = screen.getByRole('heading', { name: 'Drifting away' }).closest('section')!
  expect(within(drifting).getAllByRole('link').map((l) => l.textContent)).toEqual([expect.stringMatching(/^Friend 1Quiet since \w+ \d{4}, after 30 messages$/)])
})

test('open goals and tasks can be ticked, done ones are gone', async () => {
  const note = (id: string, title: string, kind: string, done = false) => ({ id, title, kind, done, body: '', props: {}, tags: [] })
  useBrain.setState({ notes: [note('7', 'Raise a round', 'goal'), note('8', 'Old', 'task', true), note('9', 'About me', 'job')] as never })
  await show(<Today />)
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  fireEvent.click(screen.getByRole('checkbox', { name: /Raise a round/ }))
  await pause()
  expect(api.sent('updateNote')).toHaveLength(1)
})
