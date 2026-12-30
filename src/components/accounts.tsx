import { useState, type FormEvent } from 'react'
import { Check, ChevronRight, Pencil, X } from 'lucide-react'
import { CopyCommand } from '@/components/copy-command'
import { LINK, Meter, Note } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Account } from '@/lib/api'
import { ago, plural } from '@/lib/format'
import { hrefTo } from '@/lib/router'
import { useBrain } from '@/store'

/** What an account brought in, without what it has none of. */
const contents = (a: Account) =>
  [a.people && plural(a.people, 'person', 'people'), a.messages && plural(a.messages, 'message'), a.notes && plural(a.notes, 'note'), a.events && plural(a.events, 'meeting or call', 'meetings and calls')]
    .filter(Boolean).join(', ') || 'Nothing yet'

/** How far its messages are, the two steps that go message by message. */
function progress(a: Account) {
  if (a.cleaned < a.messages) return `${(a.messages - a.cleaned).toLocaleString('en')} to clean`
  return a.unread > 0 ? `${a.unread.toLocaleString('en')} to read` : a.read < a.messages ? `${a.read.toLocaleString('en')} read` : 'All read'
}

const imported = (a: Account) => (a.lastImportAt ? `Imported ${ago(a.lastImportAt)}` : 'No import on record')

/** Under a source with several, in Pipelines. One account is in the header instead. */
export const AccountProgress = ({ accounts }: { accounts: Account[] }) => (
  <ul aria-label="Accounts" className="border-t border-white/[0.07] px-4 py-1.5 text-xs text-muted-foreground md:px-5">
    {accounts.map((a) => (
      <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 border-t border-white/5 py-1.5 first:border-t-0">
        <span className="min-w-0 basis-full truncate text-foreground sm:basis-52" title={a.handle ?? undefined}>{a.label}</span>
        <span className="min-w-0 sm:basis-56">{contents(a)}</span>
        {a.messages > 0 && (
          <span className="flex items-center gap-2">
            <Meter value={a.read / a.messages} label={`Share of the messages of ${a.label} read by a model`} className="w-20" />
            {progress(a)}
          </span>
        )}
        <span className="sm:ml-auto">{imported(a)}</span>
      </li>
    ))}
  </ul>
)

export type AddAccount = { command: string | null; help: string }

/** The accounts of a source, in Sources: what they are called, whose they are, and how to add one. */
export function Accounts({ source, name, accounts, unnamedGoogle, add }: { source: string; name: string; accounts: Account[]; unnamedGoogle: string[]; add: AddAccount | null }) {
  const setScope = useBrain((s) => s.setScope)
  // The one address book of this Mac is no choice.
  if (!add && accounts.length < 2) return null
  return (
    <div className="border-t border-white/[0.07] px-4 text-xs text-muted-foreground">
      <ul aria-label={`Accounts of ${name}`}>
        {accounts.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/5 py-2 first:border-t-0">
            <AccountName account={a} />
            {accounts.length > 1 && (
              <a href={hrefTo('people', { account: a.id })} onClick={() => setScope(source)} className={LINK}>{contents(a)}</a>
            )}
            <span className="ml-auto">{accounts.length > 1 && a.messages > 0 && `${progress(a)}. `}{imported(a)}</span>
            {a.needsHandle && <Whose account={a} others={unnamedGoogle.filter((s) => s !== source)} />}
          </li>
        ))}
      </ul>
      {add && (
        <details className="group border-t border-white/5">
          <summary className="flex cursor-pointer list-none items-center gap-2 py-2.5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3 group-open:rotate-90" />
            Add another account
          </summary>
          <div className="flex flex-col gap-2 pb-3">
            {add.command && <CopyCommand command={add.command} />}
            <Note>{add.help}</Note>
            {accounts.some((a) => a.needsHandle) && <Note>First say above whose the account is that is already here.</Note>}
          </div>
        </details>
      )}
    </div>
  )
}

/** A name that turns into a field. */
function AccountName({ account: a }: { account: Account }) {
  const change = useBrain((s) => s.change)
  const [text, setText] = useState<string | null>(null)
  if (text === null)
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 break-words text-foreground">{a.label}</span>
        {a.name && a.handle && <span className="min-w-0 break-words">{a.handle}</span>}
        <Button variant="ghost" size="icon-xs" aria-label={`Rename ${a.label}`} onClick={() => setText(a.name ?? '')}>
          <Pencil className="text-edit" />
        </Button>
      </span>
    )
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (text.trim() === (a.name ?? '') || (await change('mutation ($id: ID!, $name: String) { renameAccount(id: $id, name: $name) { id } }', { id: a.id, name: text }))) setText(null)
  }
  return (
    <form className="flex items-center gap-1" onSubmit={(e) => void save(e)}>
      <Input
        autoFocus
        aria-label={`Name for ${a.label}`}
        placeholder={a.handle ?? 'Name'}
        maxLength={80}
        className="h-7 w-52 text-xs"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setText(null)}
      />
      <Button type="submit" variant="ghost" size="icon-xs" aria-label="Save the name"><Check className="text-confirm" /></Button>
      <Button variant="ghost" size="icon-xs" aria-label="Keep the old name" onClick={() => setText(null)}><X /></Button>
    </form>
  )
}

const ASK: Record<string, string> = { telegram: 'Your Telegram user id', whatsapp: 'Your phone number, with +', linkedin: 'The end of your profile address, after /in/' }

/** Asks once whose data came in before there were accounts. */
function Whose({ account: a, others }: { account: Account; others: string[] }) {
  const change = useBrain((s) => s.change)
  const [handle, setHandle] = useState('')
  const [all, setAll] = useState(true)
  const google = others.length > 0
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (handle.trim()) await change('mutation ($source: String!, $handle: String!) { nameAccount(source: $source, handle: $handle) { id } }', { source: google && all ? 'google' : a.source, handle })
  }
  return (
    <form className="flex basis-full flex-wrap items-center gap-2" onSubmit={(e) => void save(e)}>
      <Input aria-label={`Whose account of ${a.source} this is`} placeholder={ASK[a.source] ?? 'Your email address there'} className="h-7 w-64 text-xs" value={handle} onChange={(e) => setHandle(e.target.value)} />
      <Button type="submit" variant="outline" size="sm" disabled={!handle.trim()}><Check className="text-confirm" /> This is mine</Button>
      {google && (
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Also for {others.join(', ')}
        </label>
      )}
      <span className="basis-full">Say once whose this is, so that the next import finds it again and adds only what is new. It can't be changed here later, and nothing is sent anywhere.</span>
    </form>
  )
}
