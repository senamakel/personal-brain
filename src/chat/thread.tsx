import { useEffect, useRef } from 'react'
import { ActionBarPrimitive, AuiIf, ComposerPrimitive, MessagePrimitive, ThreadPrimitive, useAui, useAuiState } from '@assistant-ui/react'
import { ArrowDown, ArrowUp, Check, CircleAlert, Copy, Pencil, RotateCw, Square } from 'lucide-react'
import { LINK } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { SourceLabel } from '@/components/source-icon'
import { dollars } from '@/lib/format'
import { hrefTo } from '@/lib/router'
import { useBrain } from '@/store'
import { ChangeCard } from './change-card'
import { Markdown } from './markdown'
import type { Shown } from './runtime'
import { useChatPanel } from './state'
import { isLoading, NO_MESSAGES, useChat } from './store'
import { Steps } from './steps'
import { peopleIn, type Change, type Step } from './stream'

const SUGGESTIONS = [
  'Who did I promise something?',
  'Which investors have I not talked to for six months?',
  'How many people do I know in AI?',
  'What should I follow up on this week?',
  'What did it all cost so far?',
]
/** The same as in server/chat/http.ts */
const MAX_QUESTION = 4_000
const FIELD = 'max-h-48 w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground [scrollbar-width:thin]'

const NotLoaded = ({ chat }: { chat: string }) => (
  <div role="alert" className="flex flex-col items-start gap-3 py-6">
    <p>This conversation didn't load.</p>
    <Button variant="outline" size="sm" onClick={() => void useChat.getState().open(chat)}>
      <RotateCw className="text-again" /> Try again
    </Button>
  </div>
)

export function Thread() {
  const broken = useChat((s) => (s.broken === s.current ? s.broken : null))
  const opened = useChat((s) => s.opened)
  const loading = useChat(isLoading)
  return (
    <ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col text-sm">
      {/* Each conversation starts at its own end. */}
      <ThreadPrimitive.Viewport key={opened} className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 [scrollbar-width:thin]">
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
          {loading && broken ? <NotLoaded chat={broken} /> : loading ? <p role="status" className="py-6 text-muted-foreground">Loading the conversation</p> : <AuiIf condition={(s) => s.thread.isEmpty}><Empty /></AuiIf>}
          <ThreadPrimitive.Messages>{({ message }) => (message.role === 'user' ? <Question /> : <Answer />)}</ThreadPrimitive.Messages>
          <ThreadPrimitive.ViewportFooter className="sticky bottom-0 mt-auto flex flex-col bg-background pt-2 pb-3">
            <ThreadPrimitive.ScrollToBottom asChild>
              <Button variant="outline" size="icon" aria-label="Scroll to the end" className="absolute -top-10 self-center bg-popover disabled:invisible dark:bg-popover">
                <ArrowDown />
              </Button>
            </ThreadPrimitive.ScrollToBottom>
            <Composer />
          </ThreadPrimitive.ViewportFooter>
        </div>
      </ThreadPrimitive.Viewport>
      <Announcer />
    </ThreadPrimitive.Root>
  )
}

function Empty() {
  const ready = useChat((s) => s.ready)
  const ask = useChat((s) => s.ask)
  if (ready === null) return null
  if (!ready) {
    return (
      <div className="my-auto flex flex-col gap-3 py-8">
        <h2 className="text-2xl font-medium tracking-tight">Asking needs an AI</h2>
        <p className="text-pretty text-muted-foreground">
          Choose one in <a href={hrefTo('settings')} className={`${LINK} text-foreground underline decoration-star/25`}>Settings</a> first: one on this computer, or a service. Then ask who can help you, what somebody said, or what you forgot.
        </p>
      </div>
    )
  }
  return (
    <div className="my-auto flex flex-col gap-4 py-8">
      <div className="flex flex-col gap-1">
        <h2 className="text-2xl font-medium tracking-tight">Ask your brain</h2>
        <p className="text-pretty text-muted-foreground">It looks through your people, messages, facts, insights and notes, and links to what it found. It changes nothing unless you confirm it.</p>
      </div>
      <ul className="flex flex-col overflow-hidden rounded-xl bg-card">
        {SUGGESTIONS.map((text) => (
          <li key={text} className="border-t border-border first:border-t-0">
            <button
              type="button"
              onClick={() => void ask(text)}
              className="w-full px-3 py-2.5 text-left transition-colors hover:bg-star/5 focus-visible:bg-star/5 focus-visible:outline-2 focus-visible:outline-ring"
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Big enough for a thumb on a phone */
const ACTION = 'text-muted-foreground hover:text-foreground max-md:size-9 max-md:[&_svg]:size-4!'

function Question() {
  return (
    <MessagePrimitive.Root className="group flex flex-col items-end gap-1 pt-5">
      <h3 className="sr-only">You asked</h3>
      <AuiIf condition={(s) => s.message.composer.isEditing}>
        <ComposerPrimitive.Root className="flex w-full flex-col gap-2 rounded-xl border border-star/15 bg-card p-3">
          <ComposerPrimitive.Input autoFocus maxLength={MAX_QUESTION} aria-label="Edit your question" className={FIELD} />
          <div className="flex items-center justify-end gap-2">
            <p className="mr-auto text-xs text-muted-foreground">Later messages are replaced.</p>
            <ComposerPrimitive.Cancel asChild>
              <Button size="sm" variant="ghost">
                Cancel
              </Button>
            </ComposerPrimitive.Cancel>
            <ComposerPrimitive.Send asChild>
              <Button size="sm">Ask again</Button>
            </ComposerPrimitive.Send>
          </div>
        </ComposerPrimitive.Root>
      </AuiIf>
      <AuiIf condition={(s) => !s.message.composer.isEditing}>
        <div className="max-w-[85%] bg-bubble px-3 text-white py-2 break-words whitespace-pre-wrap">
          <MessagePrimitive.Parts>{({ part }) => (part.type === 'text' ? <>{part.text}</> : null)}</MessagePrimitive.Parts>
        </div>
        {/* Always there on a phone, which can't hover. */}
        <ActionBarPrimitive.Root hideWhenRunning className="flex transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 md:opacity-0">
          <ActionBarPrimitive.Edit asChild>
            <Button variant="ghost" size="icon-xs" aria-label="Edit this question" title="Edit" className={ACTION}>
              <Pencil className="text-edit" />
            </Button>
          </ActionBarPrimitive.Edit>
        </ActionBarPrimitive.Root>
      </AuiIf>
    </MessagePrimitive.Root>
  )
}

function Answer() {
  const { status, note, cost } = useAuiState((s) => s.message.metadata.custom) as Shown
  // Between two steps nothing else shows that it is still working.
  const waiting = useAuiState((s) => {
    const last = s.message.content.at(-1)
    return status === 'running' && (!last || (last.type === 'data' && !(last.name === 'steps' && (last.data as Step[]).some((x) => x.running))))
  })
  return (
    <MessagePrimitive.Root className="flex flex-col gap-3 pt-4 pb-2">
      <h3 className="sr-only">Answer</h3>
      <MessagePrimitive.Parts>
        {({ part }) => {
          if (part.type === 'text') return <Markdown />
          if (part.type !== 'data') return null
          return part.name === 'steps' ? <Steps steps={part.data as Step[]} /> : <ChangeCard change={part.data as Change} />
        }}
      </MessagePrimitive.Parts>
      {waiting && <p className="text-xs text-muted-foreground motion-safe:animate-pulse">Thinking</p>}
      {status === 'stopped' && <p className="text-xs text-muted-foreground">{note ?? 'You stopped this answer.'}</p>}
      {status === 'failed' && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 px-3 py-2">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span className="min-w-0 break-words">{note}</span>
        </p>
      )}
      {status === 'done' && note && <p className="rounded-lg border border-star/15 px-3 py-2 text-muted-foreground">{note}</p>}
      {status !== 'running' && (
        <ActionBarPrimitive.Root hideWhenRunning className="-ml-1.5 flex items-center gap-0.5">
          <ActionBarPrimitive.Copy asChild>
            <Button variant="ghost" size="icon-xs" aria-label="Copy the answer" title="Copy" className={`${ACTION} group/copy`}>
              <Copy className="text-edit group-data-[copied]/copy:hidden" />
              <Check className="hidden text-confirm group-data-[copied]/copy:block" />
            </Button>
          </ActionBarPrimitive.Copy>
          <ActionBarPrimitive.Reload asChild>
            <Button variant="ghost" size="icon-xs" aria-label="Try again" title="Try again" className={ACTION}>
              <RotateCw className="text-again" />
            </Button>
          </ActionBarPrimitive.Reload>
          {cost ? <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{dollars(cost)}</span> : null}
        </ActionBarPrimitive.Root>
      )}
    </MessagePrimitive.Root>
  )
}

/** What is typed but not sent, so that closing the panel doesn't lose it. */
let draft = ''
function useDraft() {
  const composer = useAui().composer
  const text = useAuiState((s) => s.composer.text)
  const restored = useRef(false)
  useEffect(() => {
    if (!restored.current && draft) composer().setText(draft)
    else draft = text
    restored.current = true
  }, [text, composer])
}

function Composer() {
  useDraft()
  // autoFocus leaves the focus on the button that opened the panel.
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => field.current?.focus({ preventScroll: true }), [])
  const ready = useChat((s) => s.ready)
  const model = useChat((s) => s.model)
  const scope = useBrain((s) => s.scope)
  return (
    <>
      <ComposerPrimitive.Root className="flex items-end gap-2 rounded-xl border border-input bg-card p-2 pl-3 focus-within:border-star/40">
        <ComposerPrimitive.Input
          ref={field}
          autoFocus
          rows={1}
          maxLength={MAX_QUESTION}
          disabled={ready === false}
          aria-label="Your question"
          placeholder={ready === false ? 'No model is set up' : 'Ask about your people and messages'}
          className={`${FIELD} py-1.5 max-md:text-base`}
        />
        <AuiIf condition={(s) => !s.thread.isRunning}>
          <ComposerPrimitive.Send asChild>
            <Button size="icon" aria-label="Send" title="Send">
              <ArrowUp />
            </Button>
          </ComposerPrimitive.Send>
        </AuiIf>
        <AuiIf condition={(s) => s.thread.isRunning}>
          <ComposerPrimitive.Cancel asChild>
            <Button size="icon" variant="outline" aria-label="Stop" title="Stop">
              <Square className="fill-current text-remove" />
            </Button>
          </ComposerPrimitive.Cancel>
        </AuiIf>
      </ComposerPrimitive.Root>
      {ready && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {scope && <>Looks at <SourceLabel source={scope} /> only, as chosen at the top. </>}Your question and what it finds go to {model}. It can be wrong: open the links to check.
        </p>
      )}
    </>
  )
}

/** Tells a screen reader when an answer starts and ends, instead of every word of it. */
function Announcer() {
  const messages = useChat((s) => s.messages[s.current] ?? NO_MESSAGES)
  const last = messages.at(-1)
  const said = !last ? '' : last.status === 'running' ? 'Answering' : last.status === 'done' ? 'The answer is ready' : last.status === 'stopped' ? 'Stopped' : ''
  return (
    <p role="status" className="sr-only">
      {said}
    </p>
  )
}

/** Lights up the people of the latest answer in the galaxy, as long as this is on screen. */
export function useMentioned() {
  const messages = useChat((s) => s.messages[s.current] ?? NO_MESSAGES)
  const last = messages.findLast((m) => m.role === 'assistant' && m.status !== 'running')
  useEffect(() => useChatPanel.setState({ mentioned: last ? peopleIn(last.parts) : [] }), [last])
  useEffect(() => () => useChatPanel.setState({ mentioned: [] }), [])
}
