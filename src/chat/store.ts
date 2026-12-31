import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { gql } from '@/lib/api'
import { useBrain } from '@/store'
import { addTo, readEvents, textOf, type Change, type Message } from './stream'

export type Conversation = { id: string; title: string; updatedAt: number }
type ChatState = {
  /** Null until known, false without an API key */
  ready: boolean | null
  model: string | null
  chats: Conversation[]
  /** The open conversation: its id, or "new…" until the server gave it one */
  current: string
  /** Goes up with each conversation you open, but not when a new one gets its id */
  opened: number
  /** By conversation. One that isn't in here has not been loaded yet. */
  messages: Record<string, Message[]>
  /** What stops the answer being written, by conversation */
  running: Record<string, AbortController>
  /** A conversation that could not be loaded */
  broken: string | null
  /** The conversations and which model answers. Can be asked again at any time. */
  load: () => Promise<void>
  open: (chat: string) => Promise<void>
  startNew: () => void
  /** `replace` is the key of an earlier question that this one takes the place of. */
  ask: (text: string, replace?: string) => Promise<void>
  stop: () => void
  rename: (chat: string, title: string) => Promise<void>
  remove: (chat: string) => Promise<void>
  decide: (change: Change, confirm: boolean) => Promise<void>
}

const NEW = 'new'
let count = 0
const unique = (prefix: string) => `${prefix}-${++count}`
export const NO_MESSAGES: Message[] = []

const fail = (err: unknown) => useBrain.setState({ error: err instanceof Error ? err.message : String(err) })
const isNew = (chat: string) => chat.startsWith(NEW)
const isRunning = (messages: Message[] | undefined) => messages?.at(-1)?.status === 'running'
const LOOK_AGAIN_MS = 2_000
/** Its messages are still on their way, so there is nothing yet to ask on from. */
export const isLoading = (s: Pick<ChatState, 'current' | 'messages'>) => !isNew(s.current) && !s.messages[s.current]

/**
 * From which stored message on the server has to forget, so that it has what is on screen: the question that is asked again, or
 * the one that an earlier try wanted to replace and didn't get to.
 */
function replacedBy(before: Message[], at: number) {
  const later = at === -1 ? undefined : before.slice(at).find((m) => m.id !== null)?.id
  const waiting = before.find((m) => m.replaces)?.replaces
  const ids = [later, waiting].filter((id) => id != null)
  return ids.length ? Math.min(...ids) : null
}

export const useChat = create<ChatState>()(
  persist(
    (set, get) => {
      const setMessages = (chat: string, change: (messages: Message[]) => Message[]) =>
        set((s) => (s.messages[chat] ? { messages: { ...s.messages, [chat]: change(s.messages[chat]) } } : s))

      /** Loads the messages of the open conversation. If it is being answered elsewhere, such as in another tab, it looks again until that ends. */
      const read = async (chat: string) => {
        try {
          const { chat: found } = await gql<{ chat: { messages: (Omit<Message, 'key' | 'id'> & { id: string })[] } | null }>(
            'query ($id: ID!) { chat(id: $id) { messages { id role parts status note cost } } }',
            { id: chat },
          )
          // Asked something here meanwhile
          if (get().running[chat]) return
          if (!found) {
            if (get().current === chat) get().startNew()
            return
          }
          const messages = found.messages.map((m) => ({ ...m, key: m.id, id: Number(m.id) }))
          set((s) => ({ messages: { ...s.messages, [chat]: messages }, broken: s.broken === chat ? null : s.broken }))
        } catch (err) {
          // What is on screen stays. Without anything there, the page says so and offers to try again.
          if (!get().messages[chat]) {
            set({ broken: chat })
            return fail(err)
          }
        }
        if (isRunning(get().messages[chat])) setTimeout(() => get().current === chat && isRunning(get().messages[chat]) && void read(chat), LOOK_AGAIN_MS)
      }

      return {
        ready: null,
        model: null,
        chats: [],
        current: NEW,
        opened: 0,
        messages: {},
        running: {},
        broken: null,

        load: async () => {
          try {
            const { chats, chatModel } = await gql<{ chats: Conversation[]; chatModel: { ready: boolean; name: string | null } }>('{ chats { id title updatedAt } chatModel { ready name } }')
            // One that began while this was on its way is not in the list.
            set((s) => ({ chats: [...s.chats.filter((c) => s.running[c.id] && !chats.some((x) => x.id === c.id)), ...chats], ready: chatModel.ready, model: chatModel.name }))
            const { current, messages, running } = get()
            if (isNew(current) || running[current]) return
            if (!chats.some((c) => c.id === current)) get().startNew()
            else if (!messages[current]) await get().open(current)
          } catch (err) {
            fail(err)
          }
        },

        open: async (chat) => {
          set((s) => ({ current: chat, opened: s.opened + 1, broken: null }))
          if (get().running[chat] || (get().messages[chat] && !isRunning(get().messages[chat]))) return
          await read(chat)
        },

        startNew: () => set((s) => ({ current: unique(NEW), opened: s.opened + 1 })),

        ask: async (text, replace) => {
          let chat = get().current
          if (get().running[chat] || isLoading(get())) return
          const before = get().messages[chat] ?? NO_MESSAGES
          const at = replace === undefined ? -1 : before.findIndex((m) => m.key === replace)
          const kept = at === -1 ? before : before.slice(0, at)
          const replaceFrom = replacedBy(before, at)
          const question: Message = { key: unique('q'), id: null, replaces: replaceFrom, role: 'user', parts: [{ type: 'text', text }], status: 'done', note: null, cost: null }
          const answer: Message = { key: unique('a'), id: null, role: 'assistant', parts: [], status: 'running', note: null, cost: null }
          const stop = new AbortController()
          set((s) => ({ messages: { ...s.messages, [chat]: [...kept, question, answer] }, running: { ...s.running, [chat]: stop } }))
          const update = (key: string, change: (m: Message) => Partial<Message>) => setMessages(chat, (all) => all.map((m) => (m.key === key ? { ...m, ...change(m) } : m)))
          const forgetReplaced = () => setMessages(chat, (all) => all.map((m) => (m.replaces ? { ...m, replaces: null } : m)))
          const end = (status: Message['status'], note: string | null) =>
            update(answer.key, (m) => ({ status, note, parts: m.parts.map((p) => (p.type === 'tool' && p.running ? { ...p, running: false, failed: true } : p)) }))

          try {
            const res = await fetch('/chat', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              // A first question that failed before it was stored leaves the conversation without an id.
              body: JSON.stringify({ chatId: isNew(chat) ? null : Number(chat), text, replaceFrom, source: useBrain.getState().scope }),
              signal: stop.signal,
            })
            if (!res.ok || !res.body) {
              const { error } = await res.json().catch(() => ({ error: `The API is not available (HTTP ${res.status}).` }))
              if (res.status === 503) set({ ready: false })
              // An earlier try got there after all, and only its answer was lost.
              if (res.status === 404) forgetReplaced()
              throw new Error(error)
            }
            let ended = false
            for await (const event of readEvents(res.body)) {
              if (event.type === 'start') {
                const id = String(event.chatId)
                set((s) => {
                  const { [chat]: messages, ...others } = s.messages
                  const { [chat]: _, ...running } = s.running
                  return {
                    messages: { ...others, [id]: messages },
                    running: { ...running, [id]: stop },
                    current: s.current === chat ? id : s.current,
                    chats: [{ id, title: event.title, updatedAt: Date.now() }, ...s.chats.filter((c) => c.id !== id)],
                  }
                })
                chat = id
                forgetReplaced()
                update(question.key, () => ({ id: event.questionId }))
                update(answer.key, () => ({ id: event.answerId }))
              } else if (event.type === 'end') {
                ended = true
                update(answer.key, () => ({ parts: event.parts, status: event.status, note: event.note, cost: event.cost }))
              } else update(answer.key, (m) => ({ parts: addTo(m.parts, event) }))
            }
            if (!ended) throw new Error('The connection was lost.')
          } catch (err) {
            if (stop.signal.aborted) end('stopped', null)
            else end('failed', err instanceof TypeError ? "The app's own server can't be reached. Is it still running?" : err instanceof Error ? err.message : String(err))
          } finally {
            set((s) => {
              const { [chat]: _, ...running } = s.running
              return { running }
            })
          }
        },

        stop: () => get().running[get().current]?.abort(),

        rename: async (chat, title) => {
          try {
            const { renameChat } = await gql<{ renameChat: Conversation | null }>('mutation ($id: ID!, $title: String!) { renameChat(id: $id, title: $title) { id title updatedAt } }', { id: chat, title })
            if (renameChat) set((s) => ({ chats: s.chats.map((c) => (c.id === chat ? renameChat : c)) }))
          } catch (err) {
            fail(err)
          }
        },

        remove: async (chat) => {
          get().running[chat]?.abort()
          try {
            await gql('mutation ($id: ID!) { deleteChat(id: $id) }', { id: chat })
            set((s) => {
              const { [chat]: _, ...messages } = s.messages
              return { messages, chats: s.chats.filter((c) => c.id !== chat) }
            })
            if (get().current === chat) get().startNew()
          } catch (err) {
            fail(err)
          }
        },

        decide: async (change, confirm) => {
          const chat = get().current
          try {
            const { decideChange } = await gql<{ decideChange: Change | null }>('mutation ($id: ID!, $confirm: Boolean!) { decideChange(id: $id, confirm: $confirm) }', { id: change.id, confirm })
            if (!decideChange) return
            setMessages(chat, (all) => all.map((m) => ({ ...m, parts: m.parts.map((p) => (p.type === 'change' && p.change.id === change.id ? { ...p, change: decideChange } : p)) })))
            if (decideChange.status !== 'confirmed') return
            if (change.kind === 'tag_people') {
              const added = change.details.join(' ').split(' ').map((t) => t.replace(/^#/, ''))
              useBrain.setState((s) => {
                const tags = new Map(s.tags)
                for (const { id } of change.people) tags.set(String(id), [...new Set([...(tags.get(String(id)) ?? []), ...added])])
                return { tags }
              })
            }
            // Whatever page is behind the chat shows the change too.
            useBrain.getState().retry()
          } catch (err) {
            fail(err)
          }
        },
      }
    },
    { name: 'personal-brain-chat', partialize: ({ current }) => ({ current: isNew(current) ? NEW : current }) },
  ),
)

export const questionOf = (m: Message) => textOf(m.parts)
