import { useState, type FormEvent, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Cloud, FlaskConical, KeyRound, Laptop, LoaderCircle, Plus, Server, Trash2 } from 'lucide-react'
import { CopyCommand } from '@/components/copy-command'
import { SELECT } from '@/components/filters'
import { LINK, Answer, CARD, Note, PageHeader, Scroll, Panel } from '@/components/panel'
import { ModelPicker, useChoices } from '@/components/model-picker'
import { Switch } from '@/components/switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { gql } from '@/lib/api'
import { BUBBLES, THEMES, useAppearance, type Appearance } from '@/lib/appearance'
import { useQuery } from '@/lib/query'
import { LOCAL_SERVICES, sameAddress, type ModelSetting, type ModelUse, type SettingKey, type Settings, type Tested } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

const QUERY = '{ settings { path problem service baseUrl warning ready updateCheck keys { name from ending } models { use model from sameAs host embedded } } }'

const useSave = () => {
  const change = useBrain((s) => s.change)
  return (changes: Record<string, string | null>) => change('mutation ($changes: Props!) { saveSettings(changes: $changes) }', { changes })
}

/** Models, keys and looks. Everything is saved as you change it. */
export function SettingsPage() {
  const query = useQuery<{ settings: Settings }>(QUERY)
  return (
    <>
      <PageHeader title="Settings">Which AI Superbrain uses, the keys it needs, and how it looks. Every change is saved at once and works right away.</PageHeader>
      <Scroll>
        <Answer query={query} className="flex flex-col gap-3">
          {({ settings }) => (
            <>
              {settings.problem && <Problem>{settings.problem}</Problem>}
              <div className="grid items-start gap-3 xl:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-3">
                  <Service settings={settings} />
                  <Models settings={settings} />
                </div>
                <div className="flex min-w-0 flex-col gap-3">
                  <Look />
                  <Tokens keys={settings.keys.filter((k) => /_TOKEN/.test(k.name))} />
                  <Rest settings={settings} />
                </div>
              </div>
            </>
          )}
        </Answer>
      </Scroll>
    </>
  )
}

const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className={cn(CARD, 'flex items-start gap-2 border-again/40 p-3 text-sm')}><CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-again" /><span className="min-w-0 break-words">{children}</span></p>
)

/** Runs a test and says how it went. The answer goes away when `about` changes, because it was about something else. */
function Test({ about, label, mutation, use }: { about: string; label: string; mutation: string; use?: ModelUse }) {
  const [result, setResult] = useState<(Tested & { about: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    setResult(null)
    try {
      const { test } = await gql<{ test: Tested }>(mutation, use && { use }, true)
      setResult({ ...test, about })
    } catch (err) {
      setResult({ ok: false, ms: 0, message: (err as Error).message, about })
    }
    setBusy(false)
  }
  const shown = result?.about === about ? result : null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <Button size="sm" variant="outline" aria-label={label} disabled={busy} onClick={() => void run()}>
        {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <FlaskConical className="text-agent" />} {busy ? 'Testing' : 'Test'}
      </Button>
      <p role="status" className="flex min-w-0 flex-1 items-start gap-1.5 text-xs text-muted-foreground empty:hidden">
        {shown && <>{shown.ok ? <CircleCheck aria-hidden className="size-4 shrink-0 text-confirm" /> : <CircleAlert aria-hidden className="size-4 shrink-0 text-remove" />}<span className="min-w-0 break-words">{shown.message}{shown.ok && shown.ms >= 100 && ` ${(shown.ms / 1000).toFixed(1)} s`}</span></>}
      </p>
    </div>
  )
}

/** A key goes in and never comes out: only its last characters are shown. */
function KeyField({ setting, label, hint }: { setting: SettingKey; label: string; hint?: ReactNode }) {
  const save = useSave()
  const [value, setValue] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (value.trim() && (await save({ [setting.name]: value.trim() }))) setValue('')
  }
  const { from, ending, name } = setting
  return (
    <form className="flex flex-col gap-1.5" onSubmit={(e) => void submit(e)}>
      <label htmlFor={name} className="text-sm font-medium">{label}</label>
      <div className="flex gap-2">
        <Input id={name} type="password" autoComplete="off" spellCheck={false} placeholder={from ? `Saved${ending ? `, ends in ${ending}` : ''}. Paste a new one to replace it` : 'Paste it here'} value={value} onChange={(e) => setValue(e.target.value)} />
        {(value.trim() || from !== 'FILE') && <Button type="submit" disabled={!value.trim()}><KeyRound className="text-confirm" /> Save</Button>}
        {from === 'FILE' && !value.trim() && <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${label}`} title="Remove" onClick={() => void save({ [name]: null })}><Trash2 className="text-remove" /></Button>}
      </div>
      {(hint || from === 'ENV') && <Note>{from === 'ENV' && 'It comes from .env or your shell. One saved here is used instead. '}{hint}</Note>}
    </form>
  )
}

const SERVICES = [
  { id: 'openrouter', name: 'OpenRouter', icon: Cloud, color: 'text-agent', text: 'Hundreds of models in the cloud, only on hosts that keep nothing.' },
  { id: 'local', name: 'This computer', icon: Laptop, color: 'text-confirm', text: 'Your own model, in Ollama or LM Studio. Nothing leaves this computer.' },
  { id: 'remote', name: 'Another service', icon: Server, color: 'text-edit', text: 'Any address that speaks the OpenAI API.' },
] as const

function Service({ settings: { service, baseUrl, warning, keys } }: { settings: Settings }) {
  const change = useBrain((s) => s.change)
  // Choosing another service only counts once there is an address for it.
  const [asked, setAsked] = useState<string | null>(null)
  const shown = asked ?? service
  const [url, setUrl] = useState('')
  const use = async (url: string | null) => {
    if (!(await change('mutation ($url: String) { useAiService(url: $url) }', { url }))) return
    setAsked(null)
    setUrl('')
  }
  const choose = (id: string) => (id === service ? setAsked(null) : id === 'openrouter' ? void use(null) : id === 'local' ? void use(LOCAL_SERVICES[0].url) : setAsked(id))
  const preset = LOCAL_SERVICES.find((s) => sameAddress(s.url, baseUrl))
  const key = (name: string) => keys.find((k) => k.name === name)!
  return (
    <Panel title="Where the AI runs">
      <div role="radiogroup" aria-label="Where the AI runs" className="grid gap-2 sm:grid-cols-3">
        {SERVICES.map(({ id, name, icon: Icon, color, text }) => (
          <label key={id} className={cn('flex cursor-pointer flex-col gap-1 rounded-lg border border-border p-3 text-sm hover:bg-star/5 has-focus-visible:outline-2 has-focus-visible:outline-ring', shown === id && 'border-foreground/70 bg-star/[0.06]')}>
            <span className="flex items-center gap-2 font-medium">
              <input type="radio" name="service" checked={shown === id} onChange={() => choose(id)} className="sr-only" />
              <Icon aria-hidden className={cn('size-4 shrink-0', color)} /> {name}
            </span>
            <span className="text-xs text-pretty text-muted-foreground">{text}</span>
          </label>
        ))}
      </div>
      {shown === 'openrouter' && (
        <>
          <KeyField setting={key('OPENROUTER_API_KEY')} label="OpenRouter key" hint={<>Make one on <a className={cn(LINK, 'underline')} href="https://openrouter.ai/settings/keys" target="_blank" rel="noopener noreferrer">openrouter.ai<span className="sr-only"> (opens in a new tab)</span></a>, and give it a spending limit there.</>} />
          {key('OPENROUTER_API_KEY').from && <Test about={`${key('OPENROUTER_API_KEY').ending}`} label="Test the OpenRouter key" mutation="mutation { test: checkOpenRouterKey { ok ms message } }" />}
        </>
      )}
      {shown === 'local' && (
        <label className="flex flex-col gap-1.5 text-sm font-medium">Program
          <select className={cn(SELECT, 'w-full max-w-none')} value={preset?.url ?? baseUrl} onChange={(e) => void use(e.target.value)}>
            {LOCAL_SERVICES.map((s) => <option key={s.url} value={s.url}>{s.name} ({new URL(s.url).host})</option>)}
            {!preset && <option value={baseUrl}>{baseUrl}</option>}
          </select>
        </label>
      )}
      {shown !== 'openrouter' && (
        <form className="flex flex-col gap-1.5" onSubmit={(e) => (e.preventDefault(), url.trim() && void use(url.trim()))}>
          <label htmlFor="address" className="text-sm font-medium">{shown === 'local' ? 'Or another address' : 'Address'}</label>
          <div className="flex gap-2">
            <Input id="address" type="url" autoComplete="off" spellCheck={false} placeholder={shown === service ? baseUrl : 'https://example.com/v1'} value={url} onChange={(e) => setUrl(e.target.value)} />
            <Button type="submit" disabled={!url.trim()}>Use it</Button>
          </div>
        </form>
      )}
      {shown === 'remote' && service === 'remote' && <KeyField setting={key('LLM_API_KEY')} label="Key for this service" />}
      {warning && shown === service && <Problem>{warning}</Problem>}
      {shown !== 'openrouter' && <Note>Each service keeps its own models and key, so you can go back and forth.</Note>}
    </Panel>
  )
}

const USES: { use: ModelUse; name: string; text: string }[] = [
  { use: 'LLM', name: 'Reading messages', text: 'Finds needs, offers and plans while importing.' },
  { use: 'AGENT', name: 'Agents', text: 'Find introductions, promises and people worth a second look.' },
  { use: 'CHAT', name: 'Chat', text: 'Answers your questions, here and over MCP.' },
  { use: 'EMBED', name: 'Search by meaning', text: 'Finds what was said in other words.' },
]
const nameOf = (use: ModelUse) => USES.find((u) => u.use === use)!.name

const Models = ({ settings }: { settings: Settings }) => (
  <Panel title="Models">
    {!settings.ready && <Note>Add a key above first. Until then nothing is sent to a model.</Note>}
    <ul className="flex flex-col divide-y divide-white/[0.07]">
      {USES.map((u) => <Model key={u.use} {...u} setting={settings.models.find((m) => m.use === u.use)!} settings={settings} />)}
    </ul>
  </Panel>
)

function Model({ use, name, text, setting, settings }: (typeof USES)[number] & { setting: ModelSetting; settings: Settings }) {
  const save = useSave()
  const { data, error } = useChoices(use, settings.baseUrl)
  const { model, from, sameAs, host, embedded } = setting
  const choice = data?.modelChoices.find((c) => c.id === model)
  // An empty text and not null: "Default" has to win over .env as well.
  const pick = (id: string | null) => void save({ [`${use}_MODEL`]: id ?? '', [`${use}_PROVIDER`]: '', ...(use === 'EMBED' && { EMBED_DIMENSIONS: '' }) })
  const several = host !== null && !choice?.hosts.some((h) => h.id === host)
  const shown = sameAs ? `Same as ${nameOf(sameAs)}: ${choice?.name ?? model}` : `${choice?.name ?? model ?? 'None'}${from ? '' : model ? ' (default)' : ', until there is a key or a model on this computer'}`
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-1 last:pb-0">
      <div>
        <h3 className="text-sm font-medium">{name}</h3>
        <Note>{text}</Note>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="min-w-0 flex-1">
          <ModelPicker label={name} value={from ? model : null} shown={shown} fallback={use === 'AGENT' || use === 'CHAT' ? 'Takes the one above it, if one is chosen there' : 'The one Superbrain was tested with'} choices={data?.modelChoices ?? null} problem={error} onPick={pick} />
        </div>
        {settings.service === 'openrouter' && !sameAs && (choice || host) && (
          <select aria-label={`Host for ${name}`} className={cn(SELECT, 'h-9 max-w-none sm:w-44 sm:shrink-0')} value={host ?? ''} onChange={(e) => void save({ [`${use}_PROVIDER`]: e.target.value })}>
            <option value="">Any safe host</option>
            {choice?.hosts.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            {several && <option value={host}>{host}</option>}
          </select>
        )}
      </div>
      {use === 'LLM' && error && <Problem>{error}</Problem>}
      {settings.service !== 'openrouter' && data && !choice && <Note>{data.modelChoices.length ? `There is no ${model} there. Choose one from the list.` : 'It has no models yet. Download one there first.'}</Note>}
      {settings.ready && <Test about={`${settings.baseUrl} ${model} ${host}`} label={`Test the model for ${name}`} use={use} mutation="mutation ($use: ModelUse!) { test: testModel(use: $use) { ok ms message } }" />}
      {use === 'EMBED' && embedded === false && settings.ready && (
        <div className="flex flex-col gap-1.5">
          <Note>Nothing is searchable by meaning with this model yet. This command does it, and first says what it costs. What another model did is not lost, if you go back to it.</Note>
          <CopyCommand command="pnpm embed --dry-run" />
        </div>
      )}
    </li>
  )
}

const LOOKS: { key: keyof Appearance; name: string; options: [string, string][] }[] = [
  { key: 'text', name: 'Text size', options: [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']] },
  { key: 'galaxy', name: 'People on the map', options: [['colours', 'In the colour of their constellation'], ['white', 'White']] },
  { key: 'motion', name: 'Movement', options: [['on', 'On, unless your system asks for less'], ['off', 'Off']] },
]

export function Look() {
  const look = useAppearance()
  const change = useBrain((s) => s.change)
  const set = (part: Partial<Appearance>) => {
    useAppearance.setState(part)
    void change('mutation ($appearance: Props!) { saveAppearance(appearance: $appearance) }', { appearance: useAppearance.getState() })
  }
  return (
    <Panel title="Appearance">
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Theme</legend>
        <div className="grid grid-cols-3 gap-2">
          {Object.entries(THEMES).map(([id, name]) => (
            <label key={id} className={cn('cursor-pointer rounded-lg border border-border p-2 text-xs hover:bg-star/5 has-focus-visible:outline-2 has-focus-visible:outline-ring', look.theme === id && 'border-star bg-star/10')}>
              <input type="radio" name="theme" checked={look.theme === id} onChange={() => set({ theme: id as Appearance['theme'] })} className="sr-only" />
              {/* Drawn in its own colours, whatever is chosen now. */}
              <span aria-hidden data-theme={id} className="mb-2 flex h-14 flex-col justify-between rounded-md border border-[var(--border)] bg-[var(--background)] p-2">
                <span className="h-1.5 w-2/3 rounded-full bg-[var(--foreground)]" />
                <span className="h-1.5 w-full rounded-full bg-[var(--muted)]" />
                <span className="h-2.5 w-1/3 rounded-sm bg-[var(--star)]" />
              </span>
              {name}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Your messages</legend>
        <div className="flex flex-wrap gap-2">
          {Object.entries(BUBBLES).map(([name, color]) => (
            <label key={name} title={name} className={cn('relative size-8 cursor-pointer border-2 border-transparent outline-offset-2 has-focus-visible:outline-2 has-focus-visible:outline-ring', look.bubble === name && 'border-white')} style={{ background: color }}>
              <input type="radio" name="bubble" aria-label={name} checked={look.bubble === name} onChange={() => set({ bubble: name as Appearance['bubble'] })} className="absolute inset-0 cursor-pointer opacity-0" />
            </label>
          ))}
        </div>
        <div aria-hidden className="flex flex-col gap-1.5 bg-background rounded-lg p-3 text-sm">
          <p className="w-fit rounded-lg bg-star/10 px-3 py-2">Did you ever send that deck?</p>
          <p className="ml-auto w-fit rounded-lg bg-bubble px-3 py-2 text-white">On my way to it right now</p>
        </div>
      </fieldset>
      {LOOKS.map(({ key, name, options }) => (
        <label key={key} className="flex flex-col gap-1.5 text-sm font-medium">{name}
          <select className={cn(SELECT, 'w-full max-w-none')} value={look[key]} onChange={(e) => set({ [key]: e.target.value })}>
            {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
      ))}
    </Panel>
  )
}

const APPS = [{ prefix: 'NOTION_TOKEN', name: 'Notion', guide: 'notion', looks: 'ntn_' }, { prefix: 'SLACK_TOKEN', name: 'Slack', guide: 'slack', looks: 'xoxp-' }]
/** "SLACK_TOKEN_MY_TEAM" is "Slack, my team" */
const tokenLabel = (key: string) => {
  const app = APPS.find((a) => key.startsWith(a.prefix))!
  const workspace = key.slice(app.prefix.length + 1).replaceAll('_', ' ').toLowerCase()
  return workspace ? `${app.name}, ${workspace}` : app.name
}

function Tokens({ keys }: { keys: SettingKey[] }) {
  const save = useSave()
  const [prefix, setPrefix] = useState(APPS[0].prefix)
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const app = APPS.find((a) => a.prefix === prefix)!
  const word = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')
  const key = word ? `${prefix}_${word}` : prefix
  const taken = keys.some((k) => k.name === key)
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (token.trim() && !taken && (await save({ [key]: token.trim() }))) (setName(''), setToken(''))
  }
  return (
    <Panel title="Apps">
      <Note>Only Notion and Slack need a token, for importing. It is kept on this computer and only sent to the app it is for.</Note>
      {keys.map((k) => <KeyField key={k.name} setting={k} label={tokenLabel(k.name)} />)}
      <form className="flex flex-col gap-1.5" onSubmit={(e) => void add(e)}>
        <p className="text-sm font-medium">Add a workspace</p>
        <div className="flex flex-wrap gap-2">
          <select aria-label="App" className={cn(SELECT, 'h-9')} value={prefix} onChange={(e) => setPrefix(e.target.value)}>
            {APPS.map((a) => <option key={a.prefix} value={a.prefix}>{a.name}</option>)}
          </select>
          <Input aria-label="A name for the workspace" placeholder="Name, such as work" maxLength={30} className="w-40" value={name} onChange={(e) => setName(e.target.value)} />
          <Input aria-label="Token" type="password" autoComplete="off" spellCheck={false} placeholder={app.looks} className="min-w-40 flex-1" value={token} onChange={(e) => setToken(e.target.value)} />
          <Button type="submit" disabled={!token.trim() || taken}><Plus className="text-confirm" /> Add</Button>
        </div>
        <Note>{taken && 'There is one with this name already. Give this one another name. '}<a className={cn(LINK, 'underline')} href={`https://github.com/tinyhumansai/superbrain/blob/main/docs/${app.guide}.md`} target="_blank" rel="noopener noreferrer">How to get a token for {app.name}<span className="sr-only"> (opens in a new tab)</span></a></Note>
      </form>
    </Panel>
  )
}

function Rest({ settings: { path, updateCheck } }: { settings: Settings }) {
  const save = useSave()
  return (
    <Panel title="Other">
      <div className="flex items-start gap-3 text-sm">
        <Switch id="updates" checked={updateCheck} onCheckedChange={(on) => void save({ UPDATE_CHECK: on ? '' : 'off' })} aria-describedby="updates-hint" />
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="updates" className="w-fit cursor-pointer font-medium">Say when there is a new version</label>
          <Note><span id="updates-hint">Asks GitHub twice a day, and tells it nothing about you.</span></Note>
        </div>
      </div>
      <Note>All of this is kept in one file that only you can read:</Note>
      <CopyCommand command={path} label="the path of the settings file" />
      <Note>It holds your keys, so don't share it. Ports and who can reach the MCP server are set in .env, because Docker needs them before Superbrain starts.</Note>
    </Panel>
  )
}
