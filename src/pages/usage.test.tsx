// @vitest-environment jsdom
import { api, go, pause, show } from '@/test/dom'
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import type { CountedCall, Group, UsageData } from '@/lib/usage'
import { useBrain } from '@/store'
import { Usage } from './usage'

const NOW = new Date().toISOString()
const group = (change: Partial<Group>): Group => ({ stage: 'agents', agent: 'matchmaker', model: 'online/model', place: 'openrouter', source: 'telegram', calls: 4, failed: 0, inputTokens: 900, outputTokens: 100, cost: 0.5, unpriced: 0, ms: 8000, lastAt: NOW, ...change })
const LOCAL = group({ stage: 'extract', agent: 'fact-extractor', model: 'gemma3:12b', place: 'local', calls: 6, inputTokens: 5000, outputTokens: 0, cost: 0 })
const CALL: CountedCall = { id: '1', at: NOW, stage: 'agents', agent: 'matchmaker', model: 'online/model', place: 'openrouter', source: 'telegram', person: { id: '7', name: 'Ada Byron' } as never, items: 0, inputTokens: 900, outputTokens: 100, cost: 0.125, ms: 2000, status: 'done', reason: null }

/** The totals follow from the groups, as on the server. */
function data(groups: Group[], more: Partial<UsageData> = {}): UsageData {
  const sum = (key: 'calls' | 'failed' | 'inputTokens' | 'outputTokens' | 'cost' | 'unpriced') => groups.reduce((n, g) => n + g[key], 0)
  return {
    since: '2026-01-01T00:00:00.000Z', groups, previous: null, work: [], medianMs: 1500, p95Ms: 9000, people: [], reasons: [], insights: 0, before: null,
    total: { calls: sum('calls'), failed: sum('failed'), stopped: 0, inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cost: sum('cost'), unpriced: sum('unpriced') },
    series: [{ at: NOW, calls: sum('calls'), inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cost: sum('cost') }], ...more,
  }
}
let usage: UsageData | Error
let calls: { total: number; calls: CountedCall[] }
beforeEach(() => {
  useBrain.setState((s) => ({ version: s.version + 1, scope: null, error: null }))
  usage = data([group({}), LOCAL])
  calls = { total: 1, calls: [CALL] }
  api.reply = ({ query }) => (query.includes('modelUsage') ? (usage instanceof Error ? usage : { modelUsage: usage }) : query.includes('modelCalls') ? { modelCalls: calls } : { usage: { status: 'off', problem: null, traced: null } })
})
const panel = (title: string | RegExp) => within(screen.getByRole('heading', { name: title }).closest('section')!)
const text = () => document.body.textContent!

test('begins with what it cost, and says what ran for free', async () => {
  await show(<Usage />)
  expect(screen.getByText('$0.5000', { selector: 'p.text-3xl' })).toBeTruthy()
  expect(text()).toContain('Spent in the last 30 days, for 10 requests to your AI. 6 requests ran on this computer, for free.')
})

test('says what was used the most', async () => {
  await show(<Usage />)
  const most = within(screen.getByRole('region', { name: 'Used the most' }))
  for (const [title, name] of [['Busiest helper', 'Reader'], ['Most used model', 'gemma3:12b'], ['Most used on this computer', 'gemma3:12b'], ['Cost the most', 'online/model']])
    expect(most.getByText(title).parentElement!.textContent).toContain(name)
})

test('shows every model and helper with how much, where and what it cost', async () => {
  await show(<Usage />)
  const row = (title: string, name: RegExp) => panel(title).getByRole('row', { name }).textContent!
  expect(row('Models', /gemma3/)).toMatch(/On this computer.*6.*5,000.*83%.*Free/)
  expect(row('Models', /online\/model/)).toMatch(/Internet.*4.*1,000.*17%.*\$0\.5000/)
  expect(row('Helpers', /Matchmaker/)).toContain('Looks for people who should meet')
  expect(row('Kind of work', /Reading messages/)).toContain('6')
  expect(row('Where it ran', /On this computer/)).toContain('Free')
  expect(row('Apps', /Telegram/)).toContain('10')
})

test('with only an AI on this computer it is free, and the chart shows requests', async () => {
  usage = data([LOCAL])
  await show(<Usage />)
  expect(screen.getByText('Nothing spent in the last 30 days, for 6 requests to your AI.')).toBeTruthy()
  expect(screen.queryByText('Cost the most')).toBeNull()
  expect(screen.getByRole('button', { name: 'Requests' }).getAttribute('aria-pressed')).toBe('true')
})

test('a service that gives no price is never shown as free', async () => {
  usage = data([group({ place: 'remote', cost: 0, unpriced: 4 })])
  await show(<Usage />)
  expect(text()).toContain('4 requests came back without a price, so the real cost is higher')
  expect(panel('Models').getByRole('row', { name: /online/ }).textContent).toContain('No price')
  expect(screen.queryByText('Free')).toBeNull()
})

test('choosing a model shows only that one, with its place, and can be undone', async () => {
  await show(<Usage />)
  fireEvent.click(panel('Models').getByRole('button', { name: 'gemma3:12b' }))
  await pause()
  for (const part of ['modelUsage', 'modelCalls']) expect(api.sent(part).at(-1)!.filter, part).toEqual({ model: 'gemma3:12b', place: 'local' })
  const only = within(screen.getByRole('group', { name: 'Only shown' }))
  fireEvent.click(only.getByRole('button', { name: /gemma3/ }))
  fireEvent.click(within(screen.getByRole('group', { name: 'Only shown' })).getByRole('button', { name: /On this computer/ }))
  await pause()
  expect(api.sent('modelUsage').at(-1)!.filter).toEqual({})
  expect(screen.queryByRole('group', { name: 'Only shown' })).toBeNull()
})

test('the time and the app chosen for the whole dashboard are asked for', async () => {
  useBrain.setState({ scope: 'telegram' })
  await go('#/usage?range=WEEK&source=linkedin')
  await show(<Usage />)
  expect(api.sent('modelUsage').at(-1)).toEqual({ range: 'WEEK', filter: { source: 'telegram' } })
  // That one is changed at the top of the app, not here.
  expect(screen.queryByRole('group', { name: 'Only shown' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'All time' }))
  await pause()
  expect(api.sent('modelUsage').at(-1)!.range).toBe('ALL')
})

test('an address with a made-up range shows the usual one', async () => {
  await go('#/usage?range=toString')
  await show(<Usage />)
  expect(api.sent('modelUsage')[0].range).toBe('MONTH')
})

test('says in words what went wrong and what to do', async () => {
  usage = data([group({ failed: 3 })], { reasons: [{ name: 'money', count: 2 }, { name: 'new-kind', count: 1 }] })
  calls = { total: 1, calls: [{ ...CALL, status: 'failed', reason: 'money', cost: null }] }
  await show(<Usage />)
  expect(panel('3 requests went wrong').getByText(/Add some, or raise the limit of your key/)).toBeTruthy()
  expect(panel('Every request').getByText('No credit left')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Only failed' }))
  await pause()
  expect(api.sent('modelCalls').at(-1)!.failed).toBe(true)
})

test('lists every request, sorted as you like, and more of them', async () => {
  calls = { total: 40, calls: Array.from({ length: 15 }, (_, i) => ({ ...CALL, id: String(i), cost: i ? null : 0.125, place: i ? 'local' : 'openrouter' })) }
  await show(<Usage />)
  const list = panel('Every request')
  expect(list.getAllByRole('listitem')[0].textContent).toMatch(/Matchmaker on Ada Byron.*\$0\.1250.*1,000 tokens, 2\.0 s/)
  expect(list.getAllByRole('listitem')[1].textContent).toContain('Free')
  expect(list.getByText('15 of 40')).toBeTruthy()
  fireEvent.click(list.getByRole('button', { name: 'Slowest' }))
  fireEvent.click(list.getByRole('button', { name: 'Show more' }))
  await pause()
  expect(api.sent('modelCalls').at(-1)).toMatchObject({ sort: 'SLOWEST', limit: 40 })
})

test('says what came out of it', async () => {
  usage = data([group({})], { insights: 1, work: [{ stage: 'extract', runs: 2, items: 1234 }, { stage: 'chat', runs: 3, items: 0 }] })
  await show(<Usage />)
  const did = within(screen.getByRole('list', { name: 'What it did' })).getAllByRole('listitem').map((li) => li.textContent)
  expect(did).toEqual(['1,234messages read', '1opportunity found', '3questions answered'])
})

test('nothing counted yet leads to a first question, and is no error', async () => {
  usage = data([], { since: null, series: [], medianMs: null, p95Ms: null })
  await show(<Usage />)
  expect(screen.getByRole('heading', { name: "Your AI hasn't done anything yet" })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Ask a question' }).getAttribute('href')).toBe('#/chat')
  expect(api.sent('modelCalls')).toHaveLength(0)
})

test('a quiet time leads to all time', async () => {
  usage = data([])
  await show(<Usage />)
  fireEvent.click(screen.getByRole('button', { name: 'Show all time' }))
  await pause()
  expect(api.sent('modelUsage').at(-1)!.range).toBe('ALL')
})

test('what came before counting is told apart, with what nobody knows', async () => {
  usage = data([group({})], { before: { tokens: 1200, cost: 0.75, jobs: 2, answers: 1, messages: 30 } })
  await show(<Usage />)
  const { textContent } = screen.getByRole('heading', { name: /^Before / }).closest('section')!
  expect(textContent).toContain('$0.7500 and 1,200 tokens for 2 chats checked and 1 answer')
  expect(textContent).toContain('30 messages were read, too')
  // Not in the total.
  expect(screen.getAllByText('$0.5000').length).toBeGreaterThan(0)
})

test('it is compared with the time before', async () => {
  usage = data([group({})], { previous: { calls: 1, failed: 0, stopped: 0, inputTokens: 1, outputTokens: 1, cost: 1, unpriced: 0 } })
  await show(<Usage />)
  expect(text()).toContain('50% less than the 30 days before.')
})

test('if it cannot be loaded it says so, and can try again', async () => {
  usage = new Error('The database is busy')
  await show(<Usage />)
  expect(screen.getByRole('alert').textContent).toContain('The database is busy')
  usage = data([group({})])
  fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
  await pause()
  expect(screen.getByRole('heading', { name: 'Models' })).toBeTruthy()
})
