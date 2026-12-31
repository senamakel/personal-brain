import { useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { ROW } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ago } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useChat, type Conversation } from './store'

/** Earlier conversations, to go on with, rename or delete. */
export function Conversations({ onOpen }: { onOpen?: () => void }) {
  const chats = useChat((s) => s.chats)
  if (chats.length === 0) return <p className="px-3 py-2 text-sm text-muted-foreground">No conversations yet.</p>
  return (
    <ul aria-label="Conversations" className="flex flex-col">
      {chats.map((c) => (
        <Row key={c.id} chat={c} onOpen={onOpen} />
      ))}
    </ul>
  )
}

function Row({ chat, onOpen }: { chat: Conversation; onOpen?: () => void }) {
  const current = useChat((s) => s.current === chat.id)
  const running = useChat((s) => Boolean(s.running[chat.id]))
  const { open, rename, remove } = useChat.getState()
  const [mode, setMode] = useState<'show' | 'rename' | 'delete'>('show')

  if (mode === 'rename') {
    const save = (title: string) => {
      setMode('show')
      if (title.trim() && title !== chat.title) void rename(chat.id, title)
    }
    return (
      <li className="p-1">
        <Input
          autoFocus
          aria-label="New name"
          defaultValue={chat.title}
          maxLength={60}
          onFocus={(e) => e.target.select()}
          onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save(e.currentTarget.value)
            if (e.key === 'Escape') setMode('show')
          }}
        />
      </li>
    )
  }
  if (mode === 'delete') {
    return (
      <li className="flex flex-col gap-2 rounded-lg border border-star/15 p-2.5 text-sm">
        <p className="break-words">Delete “{chat.title}”?</p>
        <div className="flex gap-2">
          <Button autoFocus size="sm" variant="destructive" onClick={() => void remove(chat.id)}>
            Delete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode('show')}>
            Keep
          </Button>
        </div>
      </li>
    )
  }
  return (
    <li className={cn('group flex items-center', current && 'bg-star/[0.08]')}>
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        onClick={() => {
          void open(chat.id)
          onOpen?.()
        }}
        className={cn(ROW, 'min-w-0 flex-1 px-3 py-2 text-left')}
      >
        <span className="block truncate text-sm">{chat.title}</span>
        <span className="block text-xs text-muted-foreground">{running ? 'Answering' : ago(new Date(chat.updatedAt).toISOString())}</span>
      </button>
      <div className="flex shrink-0 pr-1 text-muted-foreground group-focus-within:flex group-hover:flex md:hidden">
        <Button variant="ghost" size="icon-xs" className="max-md:size-9" aria-label={`Rename ${chat.title}`} title="Rename" onClick={() => setMode('rename')}>
          <Pencil className="text-edit" />
        </Button>
        <Button variant="ghost" size="icon-xs" className="max-md:size-9" aria-label={`Delete ${chat.title}`} title="Delete" onClick={() => setMode('delete')}>
          <Trash2 className="text-remove" />
        </Button>
      </div>
    </li>
  )
}
