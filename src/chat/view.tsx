import { useEffect, useState } from 'react'
import { History, Maximize2, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { hrefTo } from '@/lib/router'
import { useBrain } from '@/store'
import { Conversations } from './conversations'
import { ChatRuntime } from './runtime'
import { toggleChat } from './state'
import { useChat } from './store'
import { Thread, useMentioned } from './thread'

/** The whole chat: as a page with the conversations beside it, or as a panel next to another page. */
export default function ChatView({ panel = false }: { panel?: boolean }) {
  const [listing, setListing] = useState(false)
  const title = useChat((s) => s.chats.find((c) => c.id === s.current)?.title)
  const { load, startNew } = useChat.getState()
  // Again after every edit: the page beside it may be Settings, where the model is chosen.
  const version = useBrain((s) => s.version)
  useEffect(() => void load(), [load, version])
  useMentioned()

  const begin = () => {
    startNew()
    setListing(false)
  }
  return (
    <ChatRuntime>
      <div className="flex h-full min-h-0">
        {!panel && (
          <div className="hidden w-60 shrink-0 flex-col gap-2 border-r border-white/[0.07] p-2 lg:flex">
            <Button variant="outline" className="justify-start" onClick={begin}>
              <Plus className="text-confirm" /> New chat
            </Button>
            <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
              <Conversations />
            </div>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className={`flex h-12 shrink-0 items-center gap-1 border-b border-white/[0.07] pr-2 pl-4 ${panel ? 'md:h-14' : 'lg:hidden'}`}>
            {panel ? <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{title ?? 'New chat'}</h2> : <p className="min-w-0 flex-1 truncate text-sm font-semibold">{title ?? 'New chat'}</p>}
            <Button variant="ghost" size="icon" aria-label="New chat" title="New chat" onClick={begin}>
              <Plus className="text-confirm" />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Earlier conversations" title="Earlier conversations" aria-expanded={listing} onClick={() => setListing(!listing)}>
              <History className="text-agent" />
            </Button>
            {panel && (
              <>
                <Button asChild variant="ghost" size="icon">
                  <a href={hrefTo('chat')} aria-label="Open as a page" title="Open as a page">
                    <Maximize2 />
                  </a>
                </Button>
                <Button variant="ghost" size="icon" aria-label="Close the chat" title="Close" onClick={toggleChat}>
                  <X />
                </Button>
              </>
            )}
          </header>
          {listing ? (
            <div className={`min-h-0 flex-1 overflow-y-auto p-2 [scrollbar-width:thin] ${panel ? '' : 'lg:hidden'}`}>
              <Conversations onOpen={() => setListing(false)} />
            </div>
          ) : (
            <Thread />
          )}
        </div>
      </div>
    </ChatRuntime>
  )
}
