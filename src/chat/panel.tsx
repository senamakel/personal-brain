import { lazy, Suspense, useEffect } from 'react'
import { MessageCircle } from 'lucide-react'
import { Boundary, Broken } from '@/components/boundary'
import { Button } from '@/components/ui/button'
import { toggleChat, useChatPanel } from './state'

const ChatView = lazy(() => import('./view'))
const KEY = navigator.platform.startsWith('Mac') ? '⌘J' : 'Ctrl J'

/** On the page of its own, the shell gives it all the room there is. */
export const ChatPage = () => (
  <>
    <h1 className="sr-only">Chat</h1>
    <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">Loading</p>}>
      <ChatView />
    </Suspense>
  </>
)

/** Opens the chat next to the page you are on. */
export function ChatButton() {
  const open = useChatPanel((s) => s.open)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'j' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return
      e.preventDefault()
      toggleChat()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  return (
    <Button id="open-chat" variant="outline" className="h-10 max-md:w-10" aria-expanded={open} aria-label="Ask your brain" title={`Ask your brain (${KEY})`} onClick={toggleChat}>
      <MessageCircle className="text-edit" /> <span className="max-lg:hidden">Ask</span>
      <kbd className="font-sans text-xs text-muted-foreground max-lg:hidden">{KEY}</kbd>
    </Button>
  )
}

/** Beside the page where there is room, over it otherwise. It stays as you go from page to page. */
export function ChatPanel() {
  const open = useChatPanel((s) => s.open)
  useEffect(() => {
    if (open) return () => document.getElementById('open-chat')?.focus({ preventScroll: true })
  }, [open])
  if (!open) return null
  return (
    <aside aria-label="Chat" className="z-40 bg-background max-lg:fixed max-lg:inset-0 lg:w-[400px] lg:shrink-0 lg:border-l lg:border-white/[0.07]">
      <Boundary
        fallback={(again, error) => (
          <div className="flex flex-col items-start gap-3 p-4">
            <Broken what="The chat" again={again} error={error} />
            {/* It covers a phone, together with the button that opened it. */}
            <Button variant="outline" size="sm" onClick={toggleChat}>Close the chat</Button>
          </div>
        )}
      >
        <Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">Loading</p>}>
          <ChatView panel />
        </Suspense>
      </Boundary>
    </aside>
  )
}
