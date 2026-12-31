// @vitest-environment jsdom
import { api, later, pause, resize, show } from '@/test/dom'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import type { Note } from '@/lib/api'
import { useBrain } from '@/store'
import { World } from './world'

let stored: Note[]
beforeEach(() => {
  stored = [['1', 'job'], ['2', 'goal'], ['3', 'task']].map(([id, kind]) => ({ id, kind, title: `Note ${id}`, body: `Body ${id}`, done: false, props: {} }))
  useBrain.setState({ notes: stored, error: null })
  api.reply = ({ query, variables: { id, input, props } }) => {
    const change = (more: object) => (stored = stored.map((n) => (n.id === id ? { ...n, ...more } : n))).find((n) => n.id === id)
    if (query.includes('updateNote')) return { updateNote: change(input) }
    if (query.includes('setProps')) return { setProps: change({ props: { ...stored.find((n) => n.id === id)!.props, ...props } })!.props }
    if (query.includes('addNote')) return { addNote: { id: '9', body: '', done: false, props, ...input } }
    if (query.includes('deleteNote')) return { deleteNote: true }
    if (query.includes('importedNotes')) return { importedNotes: { sources: [] } }
    return { scopes: [], notes: stored }
  }
})
const sent = () => api.sent('updateNote')
const open = async (user: ReturnType<typeof userEvent.setup>, id: number) => {
  await user.click(screen.getByRole('button', { name: new RegExp(`^Note ${id}`) }))
  return { title: screen.getByLabelText<HTMLInputElement>('Title'), details: screen.getByLabelText<HTMLTextAreaElement>('Details') }
}

test('turning the phone while you type loses neither the text nor your place', async () => {
  const user = userEvent.setup()
  await resize(390)
  await show(<World />)
  const { details } = await open(user, 2)
  await user.type(details, ' and more')
  for (const width of [844, 1400, 390]) {
    await resize(width)
    const now = screen.getByLabelText<HTMLTextAreaElement>('Details')
    expect(now.value).toBe('Body 2 and more')
    expect(document.activeElement).toBe(now)
  }
  expect(sent()).toEqual([])
  await user.type(screen.getByLabelText('Details'), '!')
  await user.click(screen.getByRole('button', { name: 'Save and close' }))
  await pause()
  expect(stored[1].body).toBe('Body 2 and more!')
  expect(screen.queryByLabelText('Details')).toBeNull()
})

test('leaving the page saves what is typed, such as with the Back button', async () => {
  const user = userEvent.setup()
  const { unmount } = await show(<World />)
  const { title } = await open(user, 2)
  await user.type(title, ' now #Seed')
  unmount()
  await pause(20)
  expect(stored[1]).toMatchObject({ title: 'Note 2 now', body: 'Body 2', props: { tags: ['seed'] } })
})

test('leaving without having typed anything saves nothing', async () => {
  const user = userEvent.setup()
  const { unmount } = await show(<World />)
  await open(user, 2)
  unmount()
  await pause()
  expect(sent()).toEqual([])
})

test('only what you changed is sent, so a newer text from elsewhere stays', async () => {
  const user = userEvent.setup()
  await show(<World />)
  const { title } = await open(user, 2)
  stored[1] = { ...stored[1], body: 'Written by an agent' }
  await user.clear(title)
  await user.type(title, 'New title{Enter}')
  await pause()
  expect(sent()).toEqual([{ id: '2', input: { title: 'New title' } }])
  expect(stored[1]).toMatchObject({ title: 'New title', body: 'Written by an agent' })
  expect(screen.getByText('Written by an agent')).toBeTruthy()
})

test('a change that arrives while the editor is open shows up in a field you did not touch', async () => {
  const user = userEvent.setup()
  await show(<World />)
  const { title } = await open(user, 2)
  await user.type(title, '!')
  stored[1] = { ...stored[1], title: 'Theirs', body: 'Newer' }
  await useBrain.getState().load()
  await pause()
  expect(title.value).toBe('Note 2!')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Details').value).toBe('Newer')
})

test('details are saved when you leave the field, and Escape saves and gives the keyboard back to the note', async () => {
  const user = userEvent.setup()
  await show(<World />)
  const { title, details } = await open(user, 3)
  await user.type(details, '.')
  await user.click(title)
  await pause()
  expect(sent()).toEqual([{ id: '3', input: { body: 'Body 3.' } }])
  await user.keyboard('{Escape}')
  await pause(40)
  expect(sent()).toHaveLength(1)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Note 3/ }))
})

test('if saving fails the text stays in the field', async () => {
  const user = userEvent.setup()
  await show(<World />)
  const { title } = await open(user, 2)
  const usual = api.reply
  api.reply = () => new Error('Not now')
  await user.type(title, ' #tag{Enter}')
  await pause()
  expect(title.value).toBe('Note 2 #tag')
  expect(useBrain.getState().error).toBe('Not now')
  api.reply = usual
  await user.type(title, '{Enter}')
  await pause()
  expect(stored[1].props).toEqual({ tags: ['tag'] })
})

test('what you type while it saves is kept', async () => {
  const user = userEvent.setup()
  await show(<World />)
  const { title, details } = await open(user, 2)
  const slow = later()
  const usual = api.reply
  api.reply = async (asked) => (asked.query.includes('updateNote') && (await slow.promise), usual(asked))
  await user.type(details, ' one')
  await user.click(title)
  await user.click(details)
  await user.type(details, ' two')
  slow.resolve(null)
  await pause(20)
  expect(details.value).toBe('Body 2 one two')
  await user.click(title)
  await pause(20)
  expect(stored[1].body).toBe('Body 2 one two')
})

test('an empty title is not saved', async () => {
  const user = userEvent.setup()
  await show(<World />)
  const { title } = await open(user, 2)
  await user.clear(title)
  await user.type(title, '{Enter}')
  await pause()
  expect(sent()).toEqual([])
  expect(screen.getByRole('button', { name: /^Note 2/ })).toBeTruthy()
})

test('a note is added with its tags, and deleting one asks first', async () => {
  const user = userEvent.setup()
  await show(<World />)
  await user.click(screen.getByRole('button', { name: 'Add a goal' }))
  await user.keyboard('Raise a round #seed{Enter}')
  await pause()
  expect(api.sent('addNote')).toEqual([{ input: { kind: 'goal', title: 'Raise a round' }, props: { tags: ['seed'] } }])
  await open(user, 2)
  const editor = within(screen.getByRole('group', { name: 'Edit Note 2' }))
  await user.click(editor.getByRole('button', { name: 'Delete' }))
  expect(api.sent('deleteNote')).toEqual([])
  await user.click(editor.getByRole('button', { name: 'Delete for good?' }))
  await pause()
  expect(api.sent('deleteNote')).toEqual([{ id: '2' }])
  expect(useBrain.getState().notes.some((n) => n.id === '2')).toBe(false)
})
