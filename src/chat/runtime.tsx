import { useMemo, type ReactNode } from 'react'
import { AssistantRuntimeProvider, useExternalStoreRuntime, type AppendMessage, type ThreadMessageLike } from '@assistant-ui/react'
import { isLoading, NO_MESSAGES, questionOf, useChat } from './store'
import type { Message, Part, Step } from './stream'

export type Shown = Pick<Message, 'status' | 'note' | 'cost'> & { sources: Record<string, string>; links: string[] }

/** Lookups in a row become one part, so that they can fold up together. */
function content(parts: Part[]) {
  const shown: Exclude<ThreadMessageLike['content'], string>[number][] = []
  let steps: Step[] | null = null
  for (const part of parts) {
    if (part.type === 'tool') {
      if (steps) steps.push(part)
      else shown.push({ type: 'data', name: 'steps', data: (steps = [part]) })
      continue
    }
    steps = null
    shown.push(part.type === 'text' ? { type: 'text', text: part.text } : { type: 'data', name: 'change', data: part.change })
  }
  return shown
}

const convertMessage = (m: Message): ThreadMessageLike => ({
  id: m.key,
  role: m.role,
  content: content(m.parts),
  ...(m.role === 'assistant' && {
    status: m.status === 'running' ? { type: 'running' } : m.status === 'done' ? { type: 'complete', reason: 'stop' } : { type: 'incomplete', reason: m.status === 'stopped' ? 'cancelled' : 'error' },
  }),
  metadata: { custom: { status: m.status, note: m.note, cost: m.cost, sources: Object.assign({}, ...m.parts.map((p) => (p.type === 'text' ? p.sources : null))), links: m.parts.flatMap((p) => (p.type === 'text' ? (p.links ?? []) : [])) } satisfies Shown },
})

const textIn = (m: AppendMessage) => m.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim()

/** assistant-ui on top of our own store. Nothing here talks to its cloud. */
export function ChatRuntime({ children }: { children: ReactNode }) {
  const current = useChat((s) => s.current)
  const messages = useChat((s) => s.messages[current] ?? NO_MESSAGES)
  const isRunning = useChat((s) => Boolean(s.running[current]))
  const ready = useChat((s) => s.ready)
  const loading = useChat(isLoading)
  const { ask, stop } = useChat.getState()

  const handlers = useMemo(
    () => ({
      onNew: (m: AppendMessage) => ask(textIn(m)),
      // Both take the place of an earlier question, and of everything after it.
      onEdit: (m: AppendMessage) => ask(textIn(m), messages[messages.findIndex((x) => x.key === m.parentId) + 1]?.key),
      onReload: async (parentId: string | null) => {
        const question = messages.find((m) => m.key === parentId)
        if (question) await ask(questionOf(question), question.key)
      },
      onCancel: async () => stop(),
    }),
    [messages, ask, stop],
  )
  const runtime = useExternalStoreRuntime({ messages, convertMessage, isRunning, isSendDisabled: ready !== true || loading, ...handlers })
  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>
}
