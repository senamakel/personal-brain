import { Fragment, lazy, Suspense, useEffect } from 'react'
import { X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { Message } from '@/lib/api'
import { useBrain } from '@/store'

const NetworkGraph = lazy(() => import('@/components/network-graph'))

export default function App() {
  const { people, error, load, search, setSearch, selectedId } = useBrain()

  useEffect(() => void load(), [load])

  return (
    <div className="flex h-screen">
      <aside className="flex w-96 shrink-0 flex-col gap-4 border-r p-4">
        <h1 className="text-lg font-semibold">Personal Brain</h1>
        <Input
          type="search"
          aria-label="Search people and messages"
          placeholder="Search people and messages"
          value={search}
          onChange={(e) => void setSearch(e.target.value)}
        />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-3 p-px">
            {search.trim() ? <SearchResults /> : selectedId ? <PersonPanel /> : <Insights />}
          </div>
        </ScrollArea>
      </aside>
      <main className="relative min-w-0 flex-1">
        <Suspense>
          <NetworkGraph />
        </Suspense>
        {people.length === 0 && !error && (
          <p className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">
            No people yet. Run "pnpm ingest" on an export, or "pnpm seed" for demo data.
          </p>
        )}
      </main>
    </div>
  )
}

function Insights() {
  const insights = useBrain((s) => s.insights)
  const leads = useBrain((s) => s.leads)
  const select = useBrain((s) => s.select)
  return (
    <>
      <h2 className="text-sm text-muted-foreground">Insights</h2>
      {insights.length === 0 && <p className="text-sm">Nothing found yet.</p>}
      {insights.map(({ id, title, body, score, person }) => (
        <Card key={id} size="sm">
          <CardHeader>
            <CardTitle>{title}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-2 text-sm">
            <p>{body}</p>
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{Math.round(score * 100)}%</Badge>
              {person && (
                <Button variant="link" size="sm" onClick={() => void select(person.id)}>
                  {person.name}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
      {leads.length > 0 && <h2 className="text-sm text-muted-foreground">Needs, offers and plans</h2>}
      {leads.map(({ id, kind, value, person }) => (
        <button
          key={id}
          type="button"
          className="flex flex-col items-start gap-1 rounded-md p-2 text-left text-sm hover:bg-accent"
          onClick={() => void select(person.id)}
        >
          <span className="flex items-center gap-2 text-muted-foreground">
            <Badge variant="outline">{kind}</Badge>
            {person.name}
          </span>
          {value}
        </button>
      ))}
    </>
  )
}

function SearchResults() {
  const { people, hits, search, select, setSearch } = useBrain()
  const term = search.trim().toLowerCase()
  const matches = people.filter((p) =>
    [p.name, p.company, p.role].some((field) => field?.toLowerCase().includes(term)),
  )
  const open = (id: string) => {
    void setSearch('')
    void select(id)
  }
  return (
    <>
      <h2 className="text-sm text-muted-foreground">People</h2>
      {matches.length === 0 && <p className="text-sm">No matching people.</p>}
      {matches.slice(0, 20).map((p) => (
        <Button key={p.id} variant="ghost" className="justify-start" onClick={() => open(p.id)}>
          {p.name}
          <span className="text-muted-foreground">{p.company}</span>
        </Button>
      ))}
      <h2 className="text-sm text-muted-foreground">Messages</h2>
      {hits.length === 0 && <p className="text-sm">No matching messages.</p>}
      {hits.map((m) => (
        <button key={m.id} type="button" className="text-left" onClick={() => open(m.person.id)}>
          <MessageCard message={m} from={m.person.name} />
        </button>
      ))}
    </>
  )
}

function PersonPanel() {
  const person = useBrain((s) => s.selected)
  const select = useBrain((s) => s.select)
  return (
    <>
      <div className="flex items-start justify-between">
        <div>
          <h2 className="font-medium">{person?.name ?? 'Loading'}</h2>
          <p className="text-sm text-muted-foreground">
            {[person?.role, person?.company].filter(Boolean).join(', ')}
          </p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={() => void select(null)}>
          <X />
        </Button>
      </div>
      {person?.email && <p className="text-sm">{person.email}</p>}
      {person?.notes && <p className="text-sm">{person.notes}</p>}
      {person && person.facts.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {person.facts.map((f) => (
            <Fragment key={f.id}>
              <dt className="text-muted-foreground">{f.kind}</dt>
              <dd className="min-w-0 break-words">{f.value}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {person?.messages.length === 0 && <p className="text-sm">No messages.</p>}
      {person?.messages.map((m) => <MessageCard key={m.id} message={m} from={person.name} />)}
    </>
  )
}

function MessageCard({ message, from }: { message: Message; from: string }) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-1 text-sm">
        <p className="text-xs text-muted-foreground">
          {message.fromMe ? `Me to ${from}` : from} · {message.channel} ·{' '}
          {new Date(message.sentAt).toLocaleDateString()}
        </p>
        <p>{message.body}</p>
      </CardContent>
    </Card>
  )
}
