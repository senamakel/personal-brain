// @vitest-environment jsdom
import { api, go, pause, show } from '@/test/dom'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { useBrain } from '@/store'
import App from './App'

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
    : query.includes('stats(') ? { stats: { ...stats, people: people.length }, insights: [insight], leads: [], matches: [], events: [], importedNotes: { sources: [] } }
    : query.includes('importedNotes') ? { importedNotes: { sources: [] } }
    : query.includes('settings') ? { settings: { appearance: {} } }
    : query.includes('scopes') ? { scopes: [], notes: [] }
    : new Error('Not in this test')
})

test('text in place of a date does not take the page down', async () => {
  await show(<App />)
  expect(screen.getByText('Call Ada')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Overview' })).toBeTruthy()
})

test('a page that breaks leaves the menu, and the other pages, usable', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  const usual = api.reply
  api.reply = (asked) => (asked.query.includes('stats(') ? { stats: null, insights: null } : usual(asked))
  await show(<App />)
  expect(screen.getByRole('alert').textContent).toMatch(/This page ran into a problem/)
  expect(screen.getByRole('navigation', { name: 'Pages' })).toBeTruthy()
  await go('#/world')
  expect(screen.getByRole('heading', { name: 'My world' })).toBeTruthy()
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
  await pause()
  expect(api.sent('graph')).toHaveLength(1)
  await go('#/world')
  await go('#/')
  expect(api.sent('graph')).toHaveLength(1)
  people = ['1', '2']
  await go('#/world')
  await go('#/')
  await pause()
  expect(useBrain.getState().people).toHaveLength(2)
  expect(api.sent('graph')).toHaveLength(2)
})
