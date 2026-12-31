// @vitest-environment jsdom
import { api, later, pause } from '@/test/dom'
import { beforeEach, describe, expect, test } from 'vitest'
import { useBrain } from '@/store'
import { textOf, type Message } from './stream'
import { useChat } from './store'

const chat = () => useChat.getState()
const said = (id: number, role: Message['role'], text = `text ${id}`, more: Partial<Message> = {}): Message => ({ key: String(id), id, role, parts: [{ type: 'text', text }], status: 'done', note: null, cost: null, ...more })
const stored = (...messages: Message[]) => ({ chat: { messages: messages.map(({ key, ...m }) => ({ ...m, id: key })) } })
const shown = (id: string) => chat().messages[id].map((m) => [m.id, m.role, textOf(m.parts), m.status])

/** An answer as the server streams it. Without `end` it goes on. */
function stream(events: object[], signal?: AbortSignal, end = true) {
  return new Response(new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(new TextEncoder().encode(`${JSON.stringify(e)}\n`))
      signal?.addEventListener('abort', () => c.error(signal.reason))
      if (end) c.close()
    },
  }))
}
const startOf = (chatId: number, questionId: number) => ({ type: 'start', chatId, title: 'A title', questionId, answerId: questionId + 1 })
const endOf = (text: string) => ({ type: 'end', parts: [{ type: 'text', text }], status: 'done', note: null, cost: 0.01 })
const answers = (chatId: number, questionId: number) => stream([startOf(chatId, questionId), { type: 'text', text: 'yes' }, endOf('Yes.')])
const refused = (status: number, error: string) => Response.json({ error }, { status })

let bodies: any[]
const replies = (...all: (() => Response)[]) => {
  api.chat = async (body) => {
    bodies.push(body)
    return all[Math.min(bodies.length, all.length) - 1]()
  }
}
beforeEach(() => {
  bodies = []
  useBrain.setState({ error: null, scope: null })
  useChat.setState({ messages: {}, running: {}, chats: [], current: 'new', ready: true, model: 'm', broken: null })
})

describe('asking', () => {
  test('a new conversation gets its id and title while it is answered', async () => {
    replies(() => answers(5, 10))
    await chat().ask('Who?')
    expect(bodies).toEqual([{ chatId: null, text: 'Who?', replaceFrom: null, source: null }])
    expect(chat()).toMatchObject({ current: '5', chats: [{ id: '5', title: 'A title' }], running: {} })
    expect(shown('5')).toEqual([[10, 'user', 'Who?', 'done'], [11, 'assistant', 'Yes.', 'done']])
  })

  test('stopping ends the answer with what there is', async () => {
    api.chat = async (_, signal) => stream([startOf(5, 10), { type: 'text', text: 'Half' }], signal, false)
    const asking = chat().ask('Who?')
    await pause(5)
    expect(shown('5')[1]).toEqual([11, 'assistant', 'Half', 'running'])
    chat().stop()
    await asking
    expect(shown('5')[1]).toEqual([11, 'assistant', 'Half', 'stopped'])
    expect(chat().running).toEqual({})
  })

  test('a connection that breaks is a failed answer, not one that runs forever', async () => {
    replies(() => stream([startOf(5, 10), { type: 'text', text: 'Half' }]))
    await chat().ask('Who?')
    expect(chat().messages['5'][1]).toMatchObject({ status: 'failed', note: 'The connection was lost.' })
  })

  test('deleting a conversation stops its answer', async () => {
    api.chat = async (_, signal) => stream([startOf(5, 10)], signal, false)
    const asking = chat().ask('Who?')
    await pause(5)
    api.reply = () => ({ deleteChat: true })
    await chat().remove('5')
    await asking
    expect(chat().messages).toEqual({})
    expect(chat().current).toMatch(/^new/)
  })
})

describe('asking again', () => {
  beforeEach(() => useChat.setState({ current: '5', messages: { 5: [said(10, 'user'), said(11, 'assistant'), said(12, 'user'), said(13, 'assistant')] } }))
  const failed = () => chat().messages['5'].findLast((m) => m.role === 'user')!.key

  test('an edited question replaces the old one and all after it', async () => {
    replies(() => answers(5, 20))
    await chat().ask('Edited', '10')
    expect(bodies[0].replaceFrom).toBe(10)
    expect(shown('5').map(([id]) => id)).toEqual([20, 21])
  })

  test('one that was refused still replaces the old one when it is tried again', async () => {
    replies(() => refused(429, 'Wait for one of them'), () => { throw new TypeError('Failed to fetch') }, () => answers(5, 20), () => answers(5, 30))
    await chat().ask('Edited', '12')
    expect(chat().messages['5'].at(-1)).toMatchObject({ status: 'failed', note: 'Wait for one of them' })
    await chat().ask('Edited', failed())
    await chat().ask('Edited', failed())
    expect(bodies.map((b) => b.replaceFrom)).toEqual([12, 12, 12])
    // Once it is stored, there is nothing left to replace.
    await chat().ask('Next')
    expect(bodies[3].replaceFrom).toBeNull()
  })

  test('another question after a refused one also takes the place of what is no longer on screen', async () => {
    replies(() => refused(429, 'Wait'), () => answers(5, 20))
    await chat().ask('Edited', '10')
    await chat().ask('Something else')
    expect(bodies[1].replaceFrom).toBe(10)
  })

  test('trying a question again that was never stored removes the later ones that were', async () => {
    useChat.setState({ messages: { 5: [said(0, 'user', 'lost', { key: 'q', id: null }), said(0, 'assistant', '', { key: 'a', id: null, status: 'failed' }), said(12, 'user'), said(13, 'assistant')] } })
    replies(() => answers(5, 20))
    await chat().ask('lost', 'q')
    expect(bodies[0].replaceFrom).toBe(12)
  })

  test('if the old question is gone already, the next try no longer asks for it', async () => {
    // The answer got lost on its way, after the server had stored the question.
    replies(() => { throw new TypeError('Failed to fetch') }, () => refused(404, 'This question no longer exists'), () => answers(5, 20))
    await chat().ask('Edited', '10')
    await chat().ask('Edited', failed())
    await chat().ask('Edited', failed())
    expect(bodies.map((b) => b.replaceFrom)).toEqual([10, 10, null])
  })
})

describe('opening', () => {
  test('nothing can be asked until the conversation is there, so its answer is never lost', async () => {
    const slow = later()
    api.reply = () => slow.promise
    const opening = chat().open('5')
    await chat().ask('Too early')
    expect(bodies).toEqual([])
    slow.resolve(stored(said(10, 'user'), said(11, 'assistant')))
    await opening
    expect(shown('5')).toHaveLength(2)
  })

  test('one that does not load says so and can be tried again', async () => {
    api.down = true
    await chat().open('5')
    expect(chat()).toMatchObject({ broken: '5', current: '5' })
    api.down = false
    api.reply = () => stored(said(10, 'user'))
    await chat().open('5')
    expect(chat().broken).toBeNull()
    expect(shown('5')).toHaveLength(1)
  })

  test('one that is being answered elsewhere is read again until it is done', async () => {
    let status: Message['status'] = 'running'
    api.reply = () => stored(said(10, 'user'), said(11, 'assistant', 'x', { status }))
    await chat().open('5')
    expect(shown('5')[1][3]).toBe('running')
    status = 'stopped'
    await pause(2_100)
    expect(shown('5')[1][3]).toBe('stopped')
    const asked = api.asked.length
    await pause(2_100)
    expect(api.asked).toHaveLength(asked)
  })
})

test('a question asked meanwhile is not thrown away by looking again', async () => {
  api.reply = () => stored(said(10, 'user'), said(11, 'assistant', 'x', { status: 'running' }))
  await chat().open('5')
  replies(() => refused(409, 'This conversation is still being answered'))
  await chat().ask('And?')
  await pause(2_100)
  expect(shown('5').map((m) => m[2])).toEqual(['text 10', 'x', 'And?', ''])
})

describe('what the chat knows about the app', () => {
  const list = (...ids: string[]) => ({ chats: ids.map((id) => ({ id, title: id, updatedAt: 1 })), chatModel: { ready: true, name: 'new model' } })

  test('it can be asked again without moving the open conversation', async () => {
    useChat.setState({ current: '5', messages: { 5: [said(10, 'user')] }, ready: false, model: null })
    const { opened } = chat()
    api.reply = () => list('5')
    await chat().load()
    expect(chat()).toMatchObject({ ready: true, model: 'new model', opened })
  })

  test('a list from before the conversation began does not close it', async () => {
    const slow = later()
    api.reply = () => slow.promise
    const loading = chat().load()
    api.chat = async (_, signal) => stream([startOf(5, 10)], signal, false)
    void chat().ask('Who?')
    await pause(5)
    slow.resolve(list('3'))
    await loading
    expect(chat().current).toBe('5')
    expect(chat().chats.map((c) => c.id)).toEqual(['5', '3'])
    chat().stop()
    await pause(5)
  })

  test('one that was deleted elsewhere is no longer open', async () => {
    useChat.setState({ current: '9' })
    api.reply = () => list('5')
    await chat().load()
    expect(chat().current).toMatch(/^new/)
  })
})
