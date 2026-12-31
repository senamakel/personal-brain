import { useState, type FormEvent, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, Cloud, ExternalLink, FlaskConical, Laptop, LoaderCircle, RotateCw } from 'lucide-react'
import { CopyCommand } from '@/components/copy-command'
import { SELECT } from '@/components/filters'
import { KeyField, useSave } from '@/components/key-field'
import { ModelPicker, useChoices } from '@/components/model-picker'
import { More } from '@/components/more'
import { Answer, CARD, Note, PageHeader, Panel, Scroll } from '@/components/panel'
import { Steps } from '@/components/steps'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { gql } from '@/lib/api'
import { useQuery } from '@/lib/query'
import { LOCAL_SERVICES, sameAddress, type ModelSetting, type ModelUse, type Settings, type Tested } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

const QUERY = '{ settings { path problem service baseUrl warning ready updateCheck keys { name from ending } models { use model from sameAs host embedded } } }'

/** One question: where does the AI run? Everything else has a good default and is folded away. */
export function SettingsPage() {
  const query = useQuery<{ settings: Settings }>(QUERY)
  return (
    <>
      <PageHeader title="Your AI">Superbrain needs an AI to read your messages and answer your questions. You choose where it runs.</PageHeader>
      <Scroll>
        <Answer query={query} className="flex max-w-3xl flex-col gap-4">
          {({ settings }) => (
            <>
              {settings.problem && <Problem>{settings.problem}</Problem>}
              <YourAi settings={settings} />
              <More title="For experts: other services and models">
                <Panel title="Another service"><Address settings={settings} /></Panel>
                <Panel title="A model for each kind of work"><Models settings={settings} /></Panel>
              </More>
            </>
          )}
        </Answer>
      </Scroll>
    </>
  )
}

const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className={cn(CARD, 'flex items-start gap-2 p-3 text-sm')}><CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-again" /><span className="min-w-0 break-words">{children}</span></p>
)

/** Runs a test and says how it went. The answer goes away when `about` changes, because it was about something else. */
function Test({ about, label, text = 'Test', mutation, use }: { about: string; label?: string; text?: string; mutation: string; use?: ModelUse }) {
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
        {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <FlaskConical className="text-agent" />} {busy ? 'Checking' : text}
      </Button>
      <p role="status" className="flex min-w-0 flex-1 items-start gap-1.5 text-xs text-muted-foreground empty:hidden">
        {shown && <>{shown.ok ? <CircleCheck aria-hidden className="size-4 shrink-0 text-confirm" /> : <CircleAlert aria-hidden className="size-4 shrink-0 text-remove" />}<span className="min-w-0 break-words">{shown.message}{shown.ok && shown.ms >= 100 && ` ${(shown.ms / 1000).toFixed(1)} s`}</span></>}
      </p>
    </div>
  )
}


const TEST_MODEL = 'mutation ($use: ModelUse!) { test: testModel(use: $use) { ok ms message } }'
const WAYS = [
  { id: 'openrouter', name: 'On the internet', icon: Cloud, good: 'Easiest, and works on any computer.', but: 'You pay for what you use: years of messages usually cost less than $10. They pass through a service called OpenRouter, and only to companies that agreed to keep nothing.' },
  { id: 'local', name: 'On this computer', icon: Laptop, good: 'Free, and nothing ever leaves it.', but: 'You need a strong computer, with at least 16 GB of memory, and a free program. It is slower.' },
] as const
type Way = (typeof WAYS)[number]['id']

const Outside = ({ to, children }: { to: string; children: string }) => (
  <Button asChild size="sm" variant="outline"><a href={to} target="_blank" rel="noopener noreferrer">{children} <ExternalLink /><span className="sr-only"> (opens in a new tab)</span></a></Button>
)

/** Whether it works is only known for a service on this computer by asking it for its models. */
function YourAi({ settings }: { settings: Settings }) {
  const { service, baseUrl, keys } = settings
  const { data, error } = useChoices('LLM', baseUrl)
  const [changing, setChanging] = useState(false)
  const [picked, setPicked] = useState<Way | null>(null)
  const model = settings.models.find((m) => m.use === 'LLM')!.model
  const missing = service === 'local' && (Boolean(error) || (data !== null && data !== undefined && !data.modelChoices.some((c) => c.id === model)))
  const works = settings.ready && !missing
  if (service === 'local' && !data && !error) return <Note>Looking for the AI on this computer.</Note>
  if (works && !changing) return <Working settings={settings} onChange={() => (setChanging(true), setPicked(null))} />
  // Somebody who began with one goes on there.
  const way = picked ?? (!changing && service === 'local' ? 'local' : null)
  return (
    <Panel title="Where should your AI run?" action={works && <Button size="sm" variant="ghost" onClick={() => setChanging(false)}>Keep it as it is</Button>}>
      <div role="radiogroup" aria-label="Where should your AI run?" className="grid gap-3 sm:grid-cols-2">
        {WAYS.map(({ id, name, icon: Icon, good, but }) => (
          <label key={id} className={cn('flex cursor-pointer flex-col gap-1.5 rounded-lg border border-border p-4 text-sm hover:bg-star/5 has-focus-visible:outline-2 has-focus-visible:outline-ring', way === id && 'border-star bg-star/10')}>
            <input type="radio" name="way" aria-label={name} checked={way === id} onChange={() => setPicked(id)} className="sr-only" />
            <span className="flex items-center gap-2 text-base font-medium"><Icon aria-hidden className="size-5 shrink-0" /> {name}</span>
            <span>{good}</span>
            <span className="text-pretty text-muted-foreground">{but}</span>
          </label>
        ))}
      </div>
      {way && <div className="pt-4">{way === 'openrouter' ? <OnTheInternet settings={settings} onDone={() => setChanging(false)} /> : <OnThisComputer settings={settings} model={model} models={data?.modelChoices ?? null} problem={error} onDone={() => setChanging(false)} />}</div>}
      {!way && keys.some((k) => k.from) && <Note>What you set up before is kept, so you can go back and forth.</Note>}
    </Panel>
  )
}

function Working({ settings: { service, baseUrl, warning, keys, models }, onChange }: { settings: Settings; onChange: () => void }) {
  const program = LOCAL_SERVICES.find((s) => sameAddress(s.url, baseUrl))?.name
  const key = keys.find((k) => k.name === 'OPENROUTER_API_KEY')!
  const text = {
    openrouter: 'It runs on the internet, through OpenRouter. Your messages only go to companies that agreed to keep nothing.',
    local: `It runs on this computer${program ? `, in ${program}` : ''}. Nothing leaves it.`,
    remote: `It runs at ${baseUrl}.`,
  }[service]
  return (
    <section className={cn(CARD, 'flex flex-col items-start gap-4 p-5')}>
      <div className="flex gap-3">
        <CircleCheck aria-hidden className="mt-0.5 size-6 shrink-0 text-confirm" />
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-medium">Your AI is set up</h2>
          <p className="max-w-prose text-pretty text-muted-foreground">{text}</p>
        </div>
      </div>
      {warning && <Problem>{warning}</Problem>}
      <div className="flex flex-wrap items-start gap-2">
        <Test about={`${baseUrl} ${key.ending} ${models.map((m) => m.model).join()}`} text="Check that it works" use="LLM" mutation={TEST_MODEL} />
        <Button size="sm" variant="ghost" onClick={onChange}>Change</Button>
      </div>
      {service === 'openrouter' && <More title="My OpenRouter key" className="w-full"><KeyField setting={key} label="OpenRouter key" /></More>}
      {service === 'remote' && <KeyField setting={keys.find((k) => k.name === 'LLM_API_KEY')!} label="Key for this service" />}
    </section>
  )
}

const useService = () => {
  const change = useBrain((s) => s.change)
  return (url: string | null) => change('mutation ($url: String) { useAiService(url: $url) }', { url })
}

function OnTheInternet({ settings: { service, keys }, onDone }: { settings: Settings; onDone: () => void }) {
  const use = useService()
  const save = useSave()
  const [value, setValue] = useState('')
  const has = keys.some((k) => k.name === 'OPENROUTER_API_KEY' && k.from)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    // First the service: each keeps its own key.
    if (service !== 'openrouter' && !(await use(null))) return
    if (value.trim() && !(await save({ OPENROUTER_API_KEY: value.trim() }))) return
    setValue('')
    onDone()
  }
  if (has && service !== 'openrouter') return <form onSubmit={(e) => void submit(e)}><Button type="submit">Use OpenRouter again</Button></form>
  return (
    <Steps
      steps={[
        { name: 'Make an account at OpenRouter', keep: true, children: <><Note>It is like a prepaid card for AI. You pay them, not us. Add $10 to begin with.</Note><Outside to="https://openrouter.ai">Open OpenRouter</Outside></> },
        { name: 'Make a key there', keep: true, children: <><Note>A key is like a password that lets Superbrain use your account. Press “Create key”, give it a spending limit, and copy it.</Note><Outside to="https://openrouter.ai/settings/keys">Open the page for keys</Outside></> },
        {
          name: 'Paste the key here', keep: true,
          children: (
            <form className="flex w-full max-w-xl gap-2" onSubmit={(e) => void submit(e)}>
              <Input aria-label="OpenRouter key" type="password" autoComplete="off" spellCheck={false} placeholder="It starts with sk-or-" value={value} onChange={(e) => setValue(e.target.value)} />
              <Button type="submit" disabled={!value.trim()}>Save</Button>
            </form>
          ),
        },
      ]}
    />
  )
}

function OnThisComputer({ settings: { service, baseUrl }, model, models, problem, onDone }: { settings: Settings; model: string | null; models: { id: string; name: string }[] | null; problem: string | null; onDone: () => void }) {
  const use = useService()
  const save = useSave()
  const again = useBrain((s) => s.retry)
  const here = service === 'local'
  if (!here) return <div className="flex flex-col items-start gap-2"><Note>Nothing you set up for the internet is lost.</Note><Button onClick={() => void use(LOCAL_SERVICES[0].url)}>Use this computer</Button></div>
  const program = LOCAL_SERVICES.find((s) => sameAddress(s.url, baseUrl))
  const runs = models !== null && !problem
  const name = program?.name ?? 'your program'
  const look = <Button size="sm" variant="outline" onClick={again}><RotateCw /> Look again</Button>
  return (
    <Steps
      steps={[
        {
          name: `Install ${program?.name ?? 'Ollama'} and open it`, done: runs,
          children: (
            <>
              <Note>It is a free program that runs AI on your own computer. {problem ? `Superbrain can't find it yet.` : 'Looking for it now.'}</Note>
              <div className="flex flex-wrap gap-2"><Outside to={program?.name === 'LM Studio' ? 'https://lmstudio.ai' : 'https://ollama.com/download'}>{`Get ${program?.name ?? 'Ollama'}`}</Outside>{look}</div>
              {LOCAL_SERVICES.filter((s) => s !== program).map((s) => <Button key={s.url} size="sm" variant="ghost" className="text-muted-foreground" onClick={() => void use(s.url)}>I use {s.name} instead</Button>)}
            </>
          ),
        },
        {
          name: 'Download an AI model', done: runs && models.length > 0,
          children: <><Note>{`This is the AI itself, a download of many gigabytes. ${program?.name === 'LM Studio' ? 'Search for “gpt-oss-20b” in LM Studio, download it and start the server there.' : 'Paste this into a terminal, and wait until it is done:'}`}</Note>{program?.name !== 'LM Studio' && <CopyCommand command="ollama pull gpt-oss:20b" />}{look}</>,
        },
        {
          name: 'Choose it here', done: runs && models.some((m) => m.id === model),
          children: (
            <label className="flex w-full max-w-xl flex-col gap-1.5 text-sm text-muted-foreground">These are in {name}:
              <select className={cn(SELECT, 'w-full max-w-none text-foreground')} value="" onChange={(e) => void save({ LLM_MODEL: e.target.value, LLM_PROVIDER: '' }).then((saved) => saved && onDone())}>
                <option value="" disabled>Choose one</option>
                {models?.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </label>
          ),
        },
      ]}
    />
  )
}

/** Any other address that understands the same language as OpenRouter. */
function Address({ settings: { service, baseUrl } }: { settings: Settings }) {
  const use = useService()
  const [url, setUrl] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (url.trim() && (await use(url.trim()))) setUrl('')
  }
  return (
    <form className="flex flex-col gap-1.5" onSubmit={(e) => void submit(e)}>
      <label htmlFor="address" className="text-sm font-medium">Address of the service</label>
      <div className="flex gap-2">
        <Input id="address" type="url" autoComplete="off" spellCheck={false} placeholder={service === 'openrouter' ? 'https://example.com/v1' : baseUrl} value={url} onChange={(e) => setUrl(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!url.trim()}>Use it</Button>
      </div>
      <Note>Anything that speaks the OpenAI API. Each service keeps its own models and key.</Note>
    </form>
  )
}

const USES: { use: ModelUse; name: string; text: string }[] = [
  { use: 'LLM', name: 'Reading messages', text: 'Finds needs, offers and plans while importing.' },
  { use: 'AGENT', name: 'Finding opportunities', text: 'Introductions, promises you forgot and people worth a second look.' },
  { use: 'CHAT', name: 'Answering questions', text: 'When you use Ask, here or from an assistant.' },
  { use: 'EMBED', name: 'Search by meaning', text: 'Finds what was said in other words.' },
]
const nameOf = (use: ModelUse) => USES.find((u) => u.use === use)!.name

const Models = ({ settings }: { settings: Settings }) => (
  <>
    <Note>Superbrain does four kinds of work, and picks a good AI for each. You only need this if you know which model you want.</Note>
    <ul className="flex flex-col divide-y divide-border">
      {USES.map((u) => <Model key={u.use} {...u} setting={settings.models.find((m) => m.use === u.use)!} settings={settings} />)}
    </ul>
  </>
)

function Model({ use, name, text, setting, settings }: (typeof USES)[number] & { setting: ModelSetting; settings: Settings }) {
  const save = useSave()
  const { data, error } = useChoices(use, settings.baseUrl)
  const { model, from, sameAs, host, embedded } = setting
  const choice = data?.modelChoices.find((c) => c.id === model)
  // An empty text and not null: "Default" has to win over .env as well.
  const pick = (id: string | null) => void save({ [`${use}_MODEL`]: id ?? '', [`${use}_PROVIDER`]: '', ...(use === 'EMBED' && { EMBED_DIMENSIONS: '' }) })
  const several = host !== null && !choice?.hosts.some((h) => h.id === host)
  const shown = sameAs ? `Same as ${nameOf(sameAs)}: ${choice?.name ?? model}` : `${choice?.name ?? model ?? 'None'}${from ? '' : model ? ' (default)' : ', until your AI is set up'}`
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
          <select aria-label={`Company that runs it, for ${name}`} className={cn(SELECT, 'h-9 max-w-none sm:w-44 sm:shrink-0')} value={host ?? ''} onChange={(e) => void save({ [`${use}_PROVIDER`]: e.target.value })}>
            <option value="">Any safe company</option>
            {choice?.hosts.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            {several && <option value={host}>{host}</option>}
          </select>
        )}
      </div>
      {use === 'LLM' && error && <Problem>{error}</Problem>}
      {settings.service !== 'openrouter' && data && !choice && <Note>{data.modelChoices.length ? `There is no ${model} there. Choose one from the list.` : 'It has no models yet. Download one there first.'}</Note>}
      {settings.ready && <Test about={`${settings.baseUrl} ${model} ${host}`} label={`Test the model for ${name}`} use={use} mutation={TEST_MODEL} />}
      {use === 'EMBED' && embedded === false && settings.ready && (
        <div className="flex flex-col gap-1.5">
          <Note>With this model you can't search in other words yet. This command makes it possible, and first says what it costs. What another model did is kept.</Note>
          <CopyCommand command="pnpm embed --dry-run" />
        </div>
      )}
    </li>
  )
}

