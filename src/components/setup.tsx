import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { CopyCommand } from '@/components/copy-command'
import { Button } from '@/components/ui/button'
import { hrefTo } from '@/lib/router'
import { cn } from '@/lib/utils'

export type SetupState = { settings: { ready: boolean }; aiSources: { source: string; on: boolean; people: number; notes: number; messages: number }[] }

/** Which of the three steps are done. Apps come first, because without them there is nothing to read. */
export function stepsOf(state: SetupState | undefined | null) {
  const apps = state?.aiSources.filter((s) => s.source !== 'manual' && s.people + s.notes + s.messages > 0) ?? []
  return { apps: apps.length > 0, ai: state?.settings.ready ?? false, allowed: apps.some((s) => s.on) }
}

/** The way from an empty brain to the first find. Gone when everything is done. */
export function Setup({ state, empty = false }: { state: SetupState | undefined | null; empty?: boolean }) {
  const done = stepsOf(state)
  if (!empty && done.apps && done.ai && done.allowed) return null
  const steps: { name: string; done: boolean; text: string; action: ReactNode }[] = [
    {
      name: 'Bring in an app', done: done.apps,
      text: 'Your chats, mail and contacts are read on this computer and stay on it. Ask the coding agent that set this up, or run the command for an app yourself.',
      action: <Button asChild size="sm"><a href={hrefTo('sources')}>Choose an app</a></Button>,
    },
    {
      name: 'Choose where the AI runs', done: done.ai,
      text: 'On this computer, so that nothing leaves it, or with a service that keeps nothing.',
      action: <Button asChild size="sm"><a href={hrefTo('settings')}>Choose an AI</a></Button>,
    },
    {
      name: 'Say what it may read', done: done.allowed,
      text: 'Every app starts switched off. You can also keep single people and notes out of it.',
      action: <Button asChild size="sm"><a href={hrefTo('sources')}>Choose what it reads</a></Button>,
    },
  ]
  // Only the next step has a button, so there is never a question what to do first.
  const next = steps.findIndex((s) => !s.done)
  return (
    <section className={cn(!empty && 'rounded-xl bg-card p-5')}>
      {empty ? <h1 className="mb-2 text-3xl font-medium tracking-tight text-balance">Your brain is empty. Three steps fill it.</h1> : <h2 className="text-lg font-medium">Finish setting up</h2>}
      <ol className="mt-5 flex flex-col gap-5">
        {steps.map((s, i) => (
          <li key={s.name} aria-current={i === next ? 'step' : undefined} className="flex gap-4">
            <span className={cn('grid size-7 shrink-0 place-items-center rounded-full border border-star/40 text-sm font-medium', s.done && 'border-transparent bg-star text-primary-foreground', !s.done && i !== next && 'text-muted-foreground')}>
              {s.done ? <><Check aria-hidden className="size-4" /><span className="sr-only">Done</span></> : i + 1}
            </span>
            <div className={cn('flex min-w-0 flex-col items-start gap-2', i !== next && 'text-muted-foreground')}>
              <h3 className="font-medium">{s.name}</h3>
              {!s.done && <p className="max-w-prose text-sm text-pretty text-muted-foreground">{s.text}</p>}
              {i === next && s.action}
            </div>
          </li>
        ))}
      </ol>
      {empty && (
        <div className="mt-8 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          Or look around a made-up network first: <CopyCommand>pnpm demo</CopyCommand>
        </div>
      )}
    </section>
  )
}
