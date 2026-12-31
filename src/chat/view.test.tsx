// @vitest-environment jsdom
import { api, later, pause, show } from '@/test/dom'
import { act, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test } from 'vitest'
import { useBrain } from '@/store'
import { useChat } from './store'
import ChatView from './view'

let model: { ready: boolean; name: string | null }
let conversation: () => unknown
const chats = [{ id: '5', title: 'Earlier', updatedAt: 1 }]
beforeEach(() => {
  model = { ready: true, name: 'first/model' }
  conversation = () => ({ chat: { messages: [{ id: '10', role: 'user', parts: [{ type: 'text', text: 'Who is Ada?' }], status: 'done', note: null, cost: null }] } })
  useBrain.setState({ error: null, scope: null })
  useChat.setState({ messages: {}, running: {}, chats: [], current: 'new', ready: null, model: null, broken: null })
  api.reply = ({ query }) => (query.includes('chatModel') ? { chats, chatModel: model } : query.includes('chat(id') ? conversation() : {})
})
const question = () => screen.getByLabelText<HTMLTextAreaElement>('Your question')

test('says which model gets the question, also after it was changed in Settings beside it', async () => {
  await show(<ChatView panel />)
  expect(document.body.textContent).toContain('go to first/model')
  model = { ready: true, name: 'second/model' }
  await act(() => useBrain.getState().change('mutation { saveSettings(changes: {}) }', {}))
  await pause()
  expect(document.body.textContent).toContain('go to second/model')
})

test('without a model it leads to Settings, and works as soon as there is one', async () => {
  model = { ready: false, name: null }
  await show(<ChatView panel />)
  expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('#/settings')
  expect(question().disabled).toBe(true)
  model = { ready: true, name: 'm' }
  await act(() => useBrain.getState().change('mutation { saveSettings(changes: {}) }', {}))
  await pause()
  expect(question().disabled).toBe(false)
  expect(screen.getByRole('heading', { name: 'Ask your brain' })).toBeTruthy()
})

test('while a conversation loads, what you type stays in the field and is not sent', async () => {
  const user = userEvent.setup()
  const slow = later()
  conversation = () => slow.promise
  useChat.setState({ current: '5' })
  await show(<ChatView panel />)
  expect(screen.getByText('Loading the conversation')).toBeTruthy()
  await user.type(question(), 'And Ben?{Enter}')
  expect(question().value).toContain('And Ben?')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true)
  slow.resolve({ chat: { messages: [] } })
  await pause()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(false)
})

test('a conversation that does not load can be tried again', async () => {
  const usual = conversation
  conversation = () => new Error('Busy')
  useChat.setState({ current: '5' })
  await show(<ChatView panel />)
  expect(screen.getByRole('alert').textContent).toContain("This conversation didn't load.")
  conversation = usual
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await pause()
  expect(screen.getByText('Who is Ada?')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})
