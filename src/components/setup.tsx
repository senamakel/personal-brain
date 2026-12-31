import { HowTo } from '@/components/how-to'
import { More } from '@/components/more'
import { Steps } from '@/components/steps'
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
  const steps = [
    {
      name: 'Bring in an app', done: done.apps,
      children: <><Text>Such as WhatsApp, Gmail or LinkedIn. It is copied to this computer and stays there.</Text><Button asChild size="sm"><a href={hrefTo('sources')}>Choose an app</a></Button></>,
    },
    {
      name: 'Choose where your AI runs', done: done.ai,
      children: <><Text>On the internet or on this computer. It takes a few minutes, and you can change it later.</Text><Button asChild size="sm"><a href={hrefTo('settings')}>Choose an AI</a></Button></>,
    },
    {
      name: 'Say what it may read', done: done.allowed,
      children: <><Text>Nothing is read before you allow it. You can also keep single people out of it.</Text><Button asChild size="sm"><a href={hrefTo('sources')}>Choose what it reads</a></Button></>,
    },
  ]
  return (
    <section className={cn(!empty && 'rounded-xl bg-card p-5')}>
      {empty ? (
        <>
          <h1 className="mb-2 text-3xl font-medium tracking-tight text-balance">Welcome. Three steps and you are ready.</h1>
          <p className="max-w-prose text-pretty text-muted-foreground">Superbrain reads your conversations and tells you who needs what, who should meet, and whom you forgot to answer.</p>
        </>
      ) : (
        <h2 className="text-lg font-medium">Finish setting up</h2>
      )}
      <div className="mt-5"><Steps steps={steps} /></div>
      {empty && (
        <div className="mt-8">
          <More title="Look around with made-up people first">
            <HowTo say="Start the demo of Superbrain, with the made-up people, and open it for me." command="pnpm demo" />
          </More>
        </div>
      )}
    </section>
  )
}

const Text = ({ children }: { children: string }) => <p className="max-w-prose text-sm text-pretty text-muted-foreground">{children}</p>
