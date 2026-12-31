// @vitest-environment jsdom
import { api, later, pause, show } from '@/test/dom'
import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import { useBrain } from '@/store'
import { GlobalSearch } from './global-search'

const found = (...names: string[]) => ({
  peoplePage: { total: names.length, people: names.map((name) => ({ id: name.toLowerCase(), name, role: null, company: null, source: 'telegram' })) },
  searchMessages: [], groups: { groups: [] }, events: [],
})
const hit = (more: object) => ({ id: '1', kind: 'NOTE', scope: 'world', noteId: '5', title: 'My task', snippet: 'About it', byMeaning: true, lastAt: null, messageIds: [], person: null, group: null, ...more })
beforeEach(() => {
  useBrain.setState((s) => ({ search: '', hits: [], scope: null, error: null, version: s.version + 1 }))
  api.reply = ({ variables: { search } }) => found(...['Anna', 'Annika', 'Bob'].filter((n) => search && n.toLowerCase().includes(search.toLowerCase())))
})
const field = () => screen.getByRole<HTMLInputElement>('combobox')
const options = () => screen.queryAllByRole('option').map((o) => o.textContent!.trim())

test('Enter waits for the answer to what is typed, and never opens an earlier result', async () => {
  const user = userEvent.setup()
  await show(<GlobalSearch />)
  await user.type(field(), 'ann')
  await pause()
  expect(options()).toEqual(['Anna', 'Annika'])
  const slow = later()
  api.reply = () => slow.promise
  fireEvent.change(field(), { target: { value: 'bob' } })
  await user.keyboard('{Enter}')
  expect(location.hash).toBe('#/')
  expect(screen.getByRole('listbox', { hidden: true }).getAttribute('aria-busy')).toBe('true')
  slow.resolve(found('Bob'))
  await pause()
  expect(location.hash).toBe('#/?person=bob')
  expect(field().value).toBe('')
})

test('an Enter that waits is forgotten when you type on, go away, or nothing is found', async () => {
  const user = userEvent.setup()
  await show(<GlobalSearch />)
  for (const change of [() => user.type(field(), 'x'), () => fireEvent.blur(field()), () => user.keyboard('{Escape}')]) {
    const slow = later()
    api.reply = () => slow.promise
    await user.click(field())
    fireEvent.change(field(), { target: { value: `ann ${api.asked.length}` } })
    await user.keyboard('{Enter}')
    await change()
    slow.resolve(found('Anna'))
    await pause()
    expect(location.hash).toBe('#/')
  }
})

test('Enter that ends a word in Japanese or Chinese opens nothing', async () => {
  const user = userEvent.setup()
  await show(<GlobalSearch />)
  await user.type(field(), 'ann')
  await pause()
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
  expect(location.hash).toBe('#/')
  fireEvent.keyDown(field(), { key: 'Enter' })
  expect(location.hash).toBe('#/?person=anna')
})

test('the arrow keys go round, and a tag completes itself', async () => {
  const user = userEvent.setup()
  await show(<GlobalSearch />)
  await user.type(field(), 'ann')
  await pause()
  await user.keyboard('{ArrowUp}')
  expect(document.getElementById(field().getAttribute('aria-activedescendant')!)!.textContent).toContain('Annika')
  await user.clear(field())
  api.reply = () => ({ peoplePage: { total: 0, people: [] }, tags: [{ name: 'investor', count: 2 }, { name: 'berlin', count: 1 }] })
  await user.type(field(), '#inv')
  await pause()
  expect(options()).toEqual(['investor2 people'])
  await user.keyboard('{Enter}')
  expect(field().value).toBe('#investor')
})

test.each([
  ['a note of yours', hit({}), '#/world'],
  ['a note from another app', hit({ scope: 'notion' }), '#/notes?note=5'],
  ['an insight about nobody', hit({ kind: 'INSIGHT', scope: null, noteId: null }), '#/insights'],
])('%s opens where it is', async (_, document, hash) => {
  const user = userEvent.setup()
  api.reply = ({ query }) => (query.includes('search(query') ? { search: [document] } : found())
  await show(<GlobalSearch />)
  await user.type(field(), 'about')
  await pause(450)
  await user.click(screen.getByRole('option', { name: /My task/ }))
  expect(location.hash).toBe(hash)
})
