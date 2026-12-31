import { useState } from 'react'
import { Check, X } from 'lucide-react'
import { PersonLink } from '@/components/person'
import { Button } from '@/components/ui/button'
import { useChat } from './store'
import type { Change } from './stream'

const ANSWERED: Record<string, string> = { confirmed: 'Done', declined: 'Not done', failed: "This didn't work" }

/** A change the agent suggests. The server wrote these words from what it would store, and stores nothing until you confirm. */
export function ChangeCard({ change }: { change: Change }) {
  const [busy, setBusy] = useState(false)
  const decide = async (confirm: boolean) => {
    setBusy(true)
    await useChat.getState().decide(change, confirm)
    setBusy(false)
  }
  const pending = change.status === 'pending'
  return (
    <section aria-label={`Suggested change: ${change.title}`} className="flex flex-col gap-2 rounded-xl border border-star/15 bg-card p-3">
      <h3 className="font-medium break-words">{change.title}</h3>
      {change.details.map((d, i) => (
        <p key={i} className="break-words whitespace-pre-line text-muted-foreground">
          {d}
        </p>
      ))}
      {change.people.length > 0 && (
        <ul className="flex max-h-40 flex-wrap gap-x-3 gap-y-1 overflow-y-auto [scrollbar-width:thin]">
          {change.people.map((p) => (
            <li key={p.id}>
              <PersonLink id={String(p.id)} className="underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground">
                {p.name}
              </PersonLink>
            </li>
          ))}
        </ul>
      )}
      {pending ? (
        <div className="mt-1 flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => decide(true)}>
            <Check className="text-confirm" /> Confirm
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(false)}>
            <X className="text-remove" /> No, thanks
          </Button>
        </div>
      ) : (
        <p role="status" className={`flex items-center gap-1.5 text-xs ${change.status === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>
          {change.status === 'confirmed' ? <Check aria-hidden className="size-3 text-confirm" /> : <X aria-hidden className="size-3 text-remove" />}
          {ANSWERED[change.status] ?? change.status}
          {change.note && `: ${change.note}`}
        </p>
      )}
    </section>
  )
}
