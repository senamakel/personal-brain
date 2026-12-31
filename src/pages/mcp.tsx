import { useState, type FormEvent, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, KeyRound, Laptop, Network, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { CopyCommand } from '@/components/copy-command'
import { HowTo } from '@/components/how-to'
import { More } from '@/components/more'
import { Steps } from '@/components/steps'
import { Answer, Chip, Note, PageHeader, Scroll, Panel } from '@/components/panel'
import { Switch } from '@/components/switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ago, plural } from '@/lib/format'
import { addressesOf, anyClient, claudeCode, claudeDesktop, NO_KEY, reachOf, type McpServer } from '@/lib/mcp'
import { useQuery } from '@/lib/query'
import { useBrain } from '@/store'

type Key = { id: string; name: string; mayAsk: boolean; createdAt: string; lastUsedAt: string | null; calls: number }
type NewKey = { id: string; name: string; secret: string }
type Data = { mcp: { on: boolean; server: McpServer | null; docker: boolean; keys: Key[] } }

const MCP = '{ mcp { on server { bind port hosts } docker keys { id name mayAsk createdAt lastUsedAt calls } } }'
const REFRESH_MS = 10_000
/** What it is without any setting, for the commands while it isn't running. */
const DEFAULT: McpServer = { bind: '127.0.0.1', port: 4100, hosts: [] }

/** Lets an assistant such as Claude read the brain. */
export function Mcp() {
  const query = useQuery<Data>(MCP, {}, REFRESH_MS)
  // Only here, so it is gone as soon as you leave the page. It is stored nowhere else.
  const [fresh, setFresh] = useState<NewKey | null>(null)
  return (
    <>
      <PageHeader title="Assistants">
        Let Claude, or another assistant, look things up in your brain while you talk to it. It can look, and never change anything.
      </PageHeader>
      <Scroll>
        <Answer query={query} className="flex max-w-3xl flex-col gap-4">
          {({ mcp: { on, server, docker, keys } }) => (
            <>
              <p className="flex items-start gap-2 text-sm text-pretty">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-again" />
                <span>What it looks up goes to the company behind that assistant, such as Anthropic for Claude. Whom you keep away from AI stays hidden from it too.</span>
              </p>
              <Panel title="Four steps">
                <Steps
                  steps={[
                    { name: 'Turn it on', done: on, keep: true, children: <Power on={on} /> },
                    { name: 'Start the helper program', done: server !== null, keep: server !== null, children: <State server={server} docker={docker} keys={keys.length} /> },
                    { name: 'Make a key for each assistant', done: keys.length > 0, keep: true, children: <Keys keys={keys} fresh={fresh} setFresh={setFresh} /> },
                    { name: 'Tell your assistant about it', done: keys.some((k) => k.lastUsedAt !== null), keep: keys.length > 0, children: <Connect on={on} server={server ?? DEFAULT} secret={fresh?.secret ?? null} /> },
                  ]}
                />
              </Panel>
              <More title="What an assistant can and can't see"><Reading /></More>
              <More title="For experts: use it from your other devices"><Listening server={server} docker={docker} /></More>
            </>
          )}
        </Answer>
      </Scroll>
    </>
  )
}

const REACH = {
  computer: 'Only programs on this computer can reach it.',
  all: 'Every network this computer is in can reach it, without encryption.',
  one: 'Everybody on the network of that address can reach it, without encryption by Superbrain.',
}
/** Nothing gets an answer while this is off. */
function Power({ on }: { on: boolean }) {
  const change = useBrain((s) => s.change)
  const [busy, setBusy] = useState(false)
  const toggle = async (next: boolean) => {
    setBusy(true)
    await change('mutation ($on: Boolean!) { setMcpOn(on: $on) }', { on: next })
    setBusy(false)
  }
  return (
    <div className="flex items-start gap-3 text-sm">
      <Switch id="mcp-on" checked={on} disabled={busy} onCheckedChange={(next) => void toggle(next)} aria-describedby="mcp-on-hint" />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor="mcp-on" className="w-fit cursor-pointer font-medium">Assistants may look things up</label>
        <Note><span id="mcp-on-hint">{on ? 'Whoever has one of your keys gets answers. Turning it off stops everybody at once and keeps your keys.' : 'Off. Nobody gets an answer, not even with a key.'}</span></Note>
      </div>
    </div>
  )
}

const startCommand = (docker: boolean) => (docker ? 'docker compose up -d mcp' : 'pnpm mcp')

function State({ server, docker, keys }: { server: McpServer | null; docker: boolean; keys: number }) {
  if (!server)
    return <HowTo say="Start the MCP server of Superbrain. Follow llms.txt in its folder." command={startCommand(docker)} hint="It answers the assistants. This page notices within a few seconds when it runs." />
  const reach = reachOf(server.bind)
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
        {reach === 'computer' ? <CircleCheck aria-hidden className="size-4 shrink-0 text-confirm" /> : <CircleAlert aria-hidden className="size-4 shrink-0 text-again" />}
        Running on <code className="font-mono text-xs">{server.bind}:{server.port}</code>
      </p>
      <Note>
        {REACH[reach]} {reach === 'computer' && server.hosts.length > 0 && `If Tailscale is in front of it, so can your tailnet, as ${server.hosts.join(' and ')}. `}{keys === 0 ? 'There is no key yet, so it answers nobody.' : `It answers to ${plural(keys, 'key')}.`}
      </Note>
    </div>
  )
}

type KeysProps = { keys: Key[]; fresh: NewKey | null; setFresh: (key: NewKey | null) => void }

function Keys({ keys, fresh, setFresh }: KeysProps) {
  const change = useBrain((s) => s.change)
  const [name, setName] = useState('')
  const [mayAsk, setMayAsk] = useState(true)
  const [busy, setBusy] = useState(false)

  const make = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    const made = await change<{ createMcpKey: { id: string; secret: string } }>('mutation ($name: String!, $mayAsk: Boolean!) { createMcpKey(name: $name, mayAsk: $mayAsk) { id secret } }', { name, mayAsk })
    setBusy(false)
    if (!made) return
    setFresh({ ...made.createMcpKey, name: name.trim() })
    setName('')
  }
  const revoke = async (id: string) => {
    if ((await change('mutation ($id: ID!) { revokeMcpKey(id: $id) }', { id })) && fresh?.id === id) setFresh(null)
  }

  return (
    <div className="flex w-full flex-col gap-3">
      <form className="flex flex-col gap-2" onSubmit={(e) => void make(e)}>
        <div className="flex gap-2">
          <Input aria-label="Name of the new key" placeholder="Where will you use it? Such as Claude on my laptop" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim() || busy}>
            <Plus /> Make a key
          </Button>
        </div>
        <label className="flex items-start gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={mayAsk} onChange={(e) => setMayAsk(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-foreground focus-visible:outline-2 focus-visible:outline-ring" />
          <span>It may also let your own AI answer questions. Each answer costs you a little.</span>
        </label>
      </form>
      {fresh && (
        <div role="status" className="flex flex-col gap-2 rounded-lg border border-star/40 p-3 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <KeyRound aria-hidden className="size-4 shrink-0 text-confirm" /> The key for {fresh.name}
          </p>
          <CopyCommand command={fresh.secret} label="the key" />
          <Note>This is the only time you see it. It is filled in below until you leave this page. Whoever has it can read all that AI may read.</Note>
        </div>
      )}
      {keys.length === 0 ? (
        <Note>A key is like a password. With one for each assistant, you can take it away from one alone.</Note>
      ) : (
        <ul className="divide-y divide-border">
          {keys.map((k) => (
            <KeyRow key={k.id} item={k} onRevoke={() => revoke(k.id)} />
          ))}
        </ul>
      )}
    </div>
  )
}

function KeyRow({ item, onRevoke }: { item: Key; onRevoke: () => Promise<void> }) {
  const [sure, setSure] = useState(false)
  return (
    <li className="flex items-center justify-between gap-3 py-2 text-sm">
      <div className="min-w-0">
        <p className="break-words">{item.name}</p>
        <p className="text-xs text-muted-foreground">
          Made {ago(item.createdAt)}, {item.lastUsedAt ? `last used ${ago(item.lastUsedAt)}, ${plural(item.calls, 'call')}` : 'never used'}
          {!item.mayAsk && ', may not ask'}
        </p>
      </div>
      <Button
        variant={sure ? 'destructive' : 'ghost'}
        size="sm"
        aria-label={sure ? `Revoke ${item.name} for good` : `Revoke ${item.name}`}
        onBlur={() => setSure(false)}
        onClick={() => (sure ? void onRevoke() : setSure(true))}
      >
        <Trash2 className="text-remove" /> {sure ? 'Revoke for good?' : 'Revoke'}
      </Button>
    </li>
  )
}

const CLIENTS = {
  code: { name: 'Claude Code', make: claudeCode, hint: 'Run this in a terminal, on the computer where you use Claude Code. Then /mcp shows whether it is connected. The command, with the key in it, stays in the history of your terminal.' },
  desktop: {
    name: 'Claude Desktop', make: claudeDesktop,
    hint: 'In the menu bar, Claude, Settings, Developer, Edit Config opens claude_desktop_config.json. Put this in, next to what is there, and restart Claude. It needs Node.js. Claude Desktop only starts programs on your computer, so mcp-remote, which is not made by us or Anthropic, passes everything on and sees it.',
  },
  other: { name: 'Others', make: anyClient, hint: 'Most assistants take this, or have a field for the address and one for the header. It is also what goes into .mcp.json for Claude Code, but never commit a key.' },
}
type Client = keyof typeof CLIENTS

function Connect({ on, server, secret }: { on: boolean; server: McpServer; secret: string | null }) {
  const [client, setClient] = useState<Client>('code')
  const [chosen, setChosen] = useState('')
  const addresses = addressesOf(server)
  const address = addresses.find((a) => a.url === chosen) ?? addresses[0]
  const { make, hint, name } = CLIENTS[client]
  return (
    <div className="flex w-full flex-col gap-3">
      <div role="group" aria-label="Assistant" className="flex flex-wrap gap-1">
        {(Object.keys(CLIENTS) as Client[]).map((c) => (
          <Chip key={c} on={c === client} onClick={() => setClient(c)}>
            {CLIENTS[c].name}
          </Chip>
        ))}
      </div>
      {addresses.length > 1 && (
        <div role="group" aria-label="Address" className="flex flex-wrap gap-1">
          {addresses.map((a) => (
            <Chip key={a.url} on={a === address} onClick={() => setChosen(a.url)}>
              {a.name}
            </Chip>
          ))}
        </div>
      )}
      <CopyCommand command={make(address.url, secret ?? NO_KEY)} label={`the setup for ${name}`} />
      {!on && <Note>It is switched off, so turn it on in step 1 first.</Note>}
      {!secret && <Note>Make a key and it is filled in here.</Note>}
      <Note>{hint}</Note>
      <Note>claude.ai on the web and on your phone can't use this: they connect from Anthropic's servers, which can't reach a private address. The same goes for a connector you add in the settings of Claude Desktop.</Note>
    </div>
  )
}

function Choice({ icon, title, now, children }: { icon: ReactNode; title: string; now: string | false; children: ReactNode }) {
  return (
    <li className="flex gap-3 py-3 first:pt-0 last:pb-0">
      <span aria-hidden className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span>
      <div className="flex min-w-0 flex-col gap-2 text-sm">
        <h3 className="font-medium">
          {title} {now && <span className="ml-1 rounded-sm border border-star/20 px-1.5 py-0.5 text-xs font-normal text-muted-foreground">{now}</span>}
        </h3>
        {children}
      </div>
    </li>
  )
}

function Listening({ server, docker }: { server: McpServer | null; docker: boolean }) {
  const reach = server && reachOf(server.bind)
  const port = (server ?? DEFAULT).port
  const names = server?.hosts.filter((h) => h.endsWith('.ts.net')) ?? []
  const restart = (
    <>
      <Note>{docker ? 'Then start it again with the new settings:' : 'Then stop it, and start it again:'}</Note>
      <CopyCommand command={startCommand(docker)} />
    </>
  )
  return (
    <Panel title="Who can reach it">
      <Note>
        {server
          ? `It was started for ${server.bind}. This page can't change that, and can't see whether Tailscale is in front of it. `
          : 'It isn\'t running, so this page can\'t tell. '}
        The settings go into the file .env, and the commands into a terminal in the folder of Superbrain.
      </Note>
      <ul className="divide-y divide-border">
        <Choice icon={<Laptop className="text-edit" />} title="This computer only" now={reach === 'computer' && names.length === 0 && 'Now'}>
          <Note>What you get without any setting. If you changed it, take MCP_BIND and MCP_HOSTS out of .env.</Note>
          {restart}
        </Choice>
        <Choice icon={<ShieldCheck className="text-confirm" />} title="Your own devices, with Tailscale" now={names.length > 0 && 'Name is set'}>
          <Note>
            Leave MCP_BIND out. Tailscale takes the requests, encrypts them, and passes them on inside this computer, so the port stays closed to everybody else.
            {names.length > 0 && ` It answers to ${names.join(' and ')}, if Tailscale is on.`}
          </Note>
          <CopyCommand command={`tailscale serve --bg --https=${port} ${port}`} />
          <Note>It prints your address. Put its name into .env, or the server refuses it:</Note>
          <CopyCommand command="MCP_HOSTS=<this computer>.<your tailnet>.ts.net" />
          {restart}
          <Note>See what is on, and turn it off:</Note>
          <CopyCommand command="tailscale serve status" />
          <CopyCommand command={`tailscale serve --https=${port} off`} />
        </Choice>
        <Choice icon={<Network className="text-again" />} title="All networks" now={reach === 'all' && 'Now'}>
          <p className="flex items-start gap-2 text-pretty">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>This is plain HTTP. Anybody on the same network, such as the Wi-Fi of a café, could read your key and your data on the way, and then use the key. Prefer Tailscale.</span>
          </p>
          <CopyCommand command="MCP_BIND=0.0.0.0" />
          {restart}
        </Choice>
        {reach === 'one' && (
          <Choice icon={<Network className="text-again" />} title={`Only ${server!.bind}`} now="Now">
            <Note>You set this address yourself. Superbrain doesn't encrypt what goes over it.</Note>
          </Choice>
        )}
      </ul>
    </Panel>
  )
}

const Reading = () => (
  <ul className="flex list-disc flex-col gap-1.5 pl-4 text-sm text-pretty text-muted-foreground marker:text-foreground/40">
      <li>It can search people, messages, facts, insights and notes, read one person or note, see totals, and read My world. It can change nothing.</li>
      <li>People, groups and notes you keep private, and sources that are off for AI, don't exist for it. If you change that, a lookup under way stops.</li>
      <li>
        <span className="text-foreground">What it reads goes to the company behind that assistant</span>, such as Anthropic for Claude, under your agreement with them. The rule that Superbrain's own models keep nothing doesn't
        apply there.
      </li>
      <li>Messages are other people's words, and one could try to give your assistant orders. It is told not to follow them, but don't let it act on its own while it reads here.</li>
    </ul>
)
