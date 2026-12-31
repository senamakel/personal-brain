// @vitest-environment jsdom
import { api, go, pause, show } from '@/test/dom'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { PLACES, titleOf } from '@/lib/places'
import { useBrain } from '@/store'
import App, { VIEWS } from './App'

// Without WebGL in a test.
vi.mock('@/components/logo-galaxy', () => ({ default: () => null }))
vi.mock('@/components/galaxy', () => ({ default: () => <p>The galaxy</p> }))

const stats = { people: 1, talkedTo: 0, messages: 0, facts: 0, insights: 1, activity: [], factKinds: [] }
const insight = { id: '1', title: 'Call Ada', body: 'She asked.', score: 0.5, createdBy: 'agent', createdAt: '2026-01-01', evidenceAt: 'yesterday', messageIds: [], props: {}, people: [] }
const person = (id: string) => ({ id, name: id, tags: [], isMe: false, source: 'x', messageCount: 0 })
let people: string[]
beforeEach(() => {
  people = ['1']
  useBrain.setState((s) => ({ version: s.version + 1, error: null, graphLoaded: false, people: [] }))
  api.reply = ({ query }) =>
    query.includes('graph') ? { graph: { people: people.map(person), connections: [], topics: [] } }
    : query.includes('stats(') ? { stats: { ...stats, people: people.length }, insights: [insight], insightTotals: [insight], needs: [], offers: [], plans: [], leads: [], matches: [], events: [], importedNotes: { sources: [] } }
    : query.includes('importedNotes') ? { importedNotes: { sources: [] } }
    : query.includes('settings') ? { settings: { ready: true, appearance: {} }, aiSources: [{ source: 'x', on: true, people: 1, notes: 0, messages: 1 }] }
    : query.includes('scopes') ? { scopes: [], notes: [] }
    : new Error('Not in this test')
})

test('text in place of a date does not take the page down', async () => {
  await show(<App />)
  expect(screen.getByText('Call Ada')).toBeTruthy()
  expect(screen.getByRole('heading', { name: '1 thing worth your time' })).toBeTruthy()
})

test('a page that breaks leaves the menu, and the other pages, usable', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  const usual = api.reply
  api.reply = (asked) => (asked.query.includes('stats(') ? { stats: null, insights: null } : usual(asked))
  await show(<App />)
  expect(screen.getByRole('alert').textContent).toMatch(/This page ran into a problem/)
  expect(screen.getByRole('navigation', { name: 'Pages' })).toBeTruthy()
  await go('#/world')
  expect(screen.getByRole('heading', { name: 'Goals and tasks' })).toBeTruthy()
  await go('#/')
  api.reply = usual
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await pause()
  expect(screen.getByText('Call Ada')).toBeTruthy()
  quiet.mockRestore()
})

test('a drawer that breaks can be closed, and the page behind it stays', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  const usual = api.reply
  api.reply = (asked) => (asked.query.includes('person(id') ? { person: { id: '1', name: 'Ada', source: 'x' } } : usual(asked))
  await show(<App />)
  await go('#/?person=1')
  expect(screen.getByRole('dialog').textContent).toMatch(/ran into a problem/)
  expect(screen.getByText('Call Ada')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await pause()
  expect(screen.queryByRole('dialog')).toBeNull()
  quiet.mockRestore()
})

test('the galaxy is loaded again once there are more people than it shows', async () => {
  await show(<App />)
  await go('#/map')
  await pause()
  expect(api.sent('graph')).toHaveLength(1)
  await go('#/world')
  await go('#/map')
  expect(api.sent('graph')).toHaveLength(1)
  people = ['1', '2']
  await go('#/world')
  await go('#/map')
  await pause()
  expect(useBrain.getState().people).toHaveLength(2)
  expect(api.sent('graph')).toHaveLength(2)
})

test('every place in the menu opens, says where you are, and marks its tab', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  await show(<App />)
  const menu = () => within(screen.getByRole('navigation', { name: 'Pages' }))
  expect(menu().getAllByRole('link').map((l) => l.textContent)).toEqual(PLACES.map((p) => p.name))
  for (const place of PLACES)
    for (const tab of place.tabs) {
      await go(`#/${tab.path}`)
      expect(menu().getAllByRole('link').filter((l) => l.hasAttribute('aria-current')).map((l) => l.textContent)).toEqual([place.name])
      expect(document.title).toBe(titleOf(tab.path))
      const tabs = screen.queryByRole('navigation', { name: place.name })
      if (place.tabs.length === 1) expect(tabs).toBeNull()
      else expect(within(tabs!).getByRole('link', { current: 'page' }).textContent).toBe(tab.name)
    }
  quiet.mockRestore()
})

test('each tab has a view, and no view is without a tab', () => {
  expect(Object.keys(VIEWS).sort()).toEqual(PLACES.flatMap((p) => p.tabs.map((t) => t.path)).sort())
})

test('an address nobody knows opens Today', async () => {
  await show(<App />)
  await go('#/nowhere')
  expect(screen.getByRole('heading', { name: '1 thing worth your time' })).toBeTruthy()
})

test('a phone has the main places within reach, and the others in the menu', async () => {
  await show(<App />)
  expect(within(screen.getByRole('navigation', { name: 'Main pages' })).getAllByRole('link').map((l) => l.textContent)).toEqual(PLACES.filter((p) => !p.below && !p.menuOnly).map((p) => p.name))
})
