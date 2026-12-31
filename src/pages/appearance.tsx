import { CopyCommand } from '@/components/copy-command'
import { SELECT } from '@/components/filters'
import { useSave } from '@/components/key-field'
import { More } from '@/components/more'
import { Answer, Note, PageHeader, Panel, Scroll } from '@/components/panel'
import { Switch } from '@/components/switch'
import { BUBBLES, THEMES, useAppearance, type Appearance } from '@/lib/appearance'
import { useQuery } from '@/lib/query'
import type { Settings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { useBrain } from '@/store'

export function AppearancePage() {
  const query = useQuery<{ settings: Pick<Settings, 'path' | 'updateCheck'> }>('{ settings { path updateCheck } }')
  return (
    <>
      <PageHeader title="Appearance">Pick what you like. It changes right away.</PageHeader>
      <Scroll>
        <div className="flex max-w-3xl flex-col gap-4">
          <Look />
          <Answer query={query}>{({ settings }) => <Updates {...settings} />}</Answer>
        </div>
      </Scroll>
    </>
  )
}

const LOOKS: { key: keyof Appearance; name: string; options: [string, string][] }[] = [
  { key: 'text', name: 'Text size', options: [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']] },
  { key: 'galaxy', name: 'Dots on the map', options: [['colours', 'Colourful'], ['white', 'White']] },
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
    <Panel title="Colours and size">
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
            <label key={name} title={name} className={cn('relative size-8 cursor-pointer rounded-md border-2 border-transparent outline-offset-2 has-focus-visible:outline-2 has-focus-visible:outline-ring', look.bubble === name && 'border-foreground')} style={{ background: color }}>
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

function Updates({ path, updateCheck }: Pick<Settings, 'path' | 'updateCheck'>) {
  const save = useSave()
  return (
    <Panel title="Updates">
      <div className="flex items-start gap-3 text-sm">
        <Switch id="updates" checked={updateCheck} onCheckedChange={(on) => void save({ UPDATE_CHECK: on ? '' : 'off' })} aria-describedby="updates-hint" />
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="updates" className="w-fit cursor-pointer font-medium">Tell me when there is a new version</label>
          <Note><span id="updates-hint">It asks GitHub twice a day and says nothing about you.</span></Note>
        </div>
      </div>
      <More title="Where my settings are kept">
        <Note>In one file on this computer that only you can read. It holds your keys, so don't share it.</Note>
        <CopyCommand command={path} label="the path of the settings file" />
      </More>
    </Panel>
  )
}
