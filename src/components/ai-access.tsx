import { useId, useState } from 'react'
import { CircleAlert, Lock } from 'lucide-react'
import { AlertDialog } from 'radix-ui'
import { LINK } from '@/components/panel'
import { SourceIcon } from '@/components/source-icon'
import { Switch } from '@/components/switch'
import { Button } from '@/components/ui/button'
import { price, roughly, setAiPrivate, setAiSource, whereItGoes, type Destination, type PrivacyChange, type Someone } from '@/lib/ai'
import { plural } from '@/lib/format'
import { useQuery } from '@/lib/query'
import { hrefTo } from '@/lib/router'
import { useBrain } from '@/store'

export type AiSource = { source: string; on: boolean; people: number; messages: number; privatePeople: number; privateMessages: number; events: number; notes: number; privateNotes: number; uncheckedNotes: number; waiting: number }
type Estimate = { people: number; messages: number; events: number; notes: number; unread: number; readTokens: number; embedTokens: number; tokens: number; jobs: number; cost: number | null }
const ESTIMATE = 'query ($source: String!) { aiEstimate(source: $source) { people messages events notes unread readTokens embedTokens tokens jobs cost } }'

const Where = ({ destinations }: { destinations: Destination[] }) => {
  const { text, warning } = whereItGoes(destinations)
  return (
    <>
      {text && <p>{text}</p>}
      {warning && (
        <p className="flex items-start gap-1.5 text-destructive">
          <CircleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
          {warning}
        </p>
      )}
    </>
  )
}

/** The switch of one source, with what a model would get. Turning it on asks first, turning it off doesn't. */
export function SourceAccess({ ai, name, destinations }: { ai: AiSource; name: string; destinations: Destination[] }) {
  const id = useId()
  const [asking, setAsking] = useState(false)
  const setScope = useBrain((s) => s.setScope)
  const estimate = useQuery<{ aiEstimate: Estimate }>(ESTIMATE, { source: ai.source }).data?.aiEstimate
  const events = estimate && estimate.events > 0 ? plural(estimate.events, ai.source === 'calls' ? 'call' : 'meeting') : null
  const notes = estimate && estimate.notes > 0 ? plural(estimate.notes, 'open note') : null
  const messages = estimate && (estimate.messages > 0 || (!events && !notes)) ? `read ${plural(estimate.messages, 'message')} from ${plural(estimate.people, 'person', 'people')}` : estimate && estimate.people > 0 && `read about ${plural(estimate.people, 'person', 'people')}`
  const met = ai.source === 'calls' ? 'when you had calls' : 'when you met and the titles'
  const toCome = estimate && (estimate.tokens > 0 ? `${roughly(estimate.tokens)} tokens, ${price(estimate.cost)}` : 'nothing')
  return (
    <div className="flex items-start gap-3 border-t border-white/[0.07] px-4 py-3">
      <Switch id={id} checked={ai.on} onCheckedChange={(on) => (on ? setAsking(true) : void setAiSource(ai.source, false))} className="mt-0.5" />
      <div className="flex min-w-0 flex-col gap-1 text-xs text-pretty text-muted-foreground tabular-nums">
        <label htmlFor={id} className="w-fit cursor-pointer text-sm font-medium text-foreground">AI may read this</label>
        {ai.on ? (
          <p>
            {events && `When somebody is looked up, models see ${met}, from ${events}. `}
            {estimate ? (estimate.tokens > 0 ? <>Still to be sent, when you run the commands: {toCome}.</> : events ? '' : ai.events > 0 && !ai.messages && !ai.notes ? 'Models see nothing of it yet, because everybody in it is kept private or from a source that is off.' : 'Everything has been read.') : 'Counting what is still to be sent.'}
          </p>
        ) : (
          <p>
            Off: it stays on this computer.{' '}
            {estimate && ai.events > 0 && !events && !ai.notes && !estimate.tokens ? 'Turning it on would show models nothing yet, because everybody in it is kept private or from a source that is off.' : estimate ? <>Turning it on would let models {[
              events && `see ${met}, from ${events}`,
              messages,
              notes && `read ${notes}`,
            ].filter(Boolean).join(', and ')}{(messages || notes) && `: ${toCome}`}.</> : 'Counting what turning it on would send.'}
          </p>
        )}
        <Where destinations={destinations} />
        {ai.privateNotes > 0 && (
          <p className="flex items-start gap-1.5">
            <Lock aria-hidden className="mt-0.5 size-3 shrink-0" />
            <span>
              <a href={hrefTo('notes', { source: ai.source, private: '1' })} className={`${LINK} underline decoration-white/25`}>{plural(ai.privateNotes, 'private note')}</a> stay{ai.privateNotes === 1 && 's'} away from AI, on or off.
              {ai.uncheckedNotes > 0 && ` For ${ai.uncheckedNotes.toLocaleString('en')} of them that is until you import them again, which tells whether they are tagged #private in the app.`}
            </span>
          </p>
        )}
        {ai.privateMessages + ai.privatePeople > 0 && (
          <p className="flex items-center gap-1.5">
            <Lock aria-hidden className="size-3" />
            <span>
              <a href={hrefTo('people', { ai: 'private' })} onClick={() => setScope(ai.source)} className={`${LINK} underline decoration-white/25`}>
                {plural(ai.privatePeople, 'person', 'people')}
              </a>{' '}
              kept away from AI. With groups tagged #private that is {plural(ai.privateMessages, 'message')}, not counted above.
            </span>
          </p>
        )}
      </div>
      <AlertDialog.Root open={asking} onOpenChange={setAsking}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
          <AlertDialog.Content
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              document.getElementById(id)?.focus({ preventScroll: true })
            }}
            className="fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto border border-white/15 bg-popover p-5 text-sm outline-none"
          >
            <AlertDialog.Title className="text-base font-semibold">Let AI read {name}?</AlertDialog.Title>
            {estimate && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 tabular-nums sm:grid-cols-4">
                {[
                  ...(events && !estimate.messages ? [[ai.source === 'calls' ? 'Calls' : 'Meetings', estimate.events.toLocaleString('en')]] : estimate.messages || !notes ? [['Messages', estimate.messages.toLocaleString('en')]] : []),
                  ...(notes ? [['Open notes', estimate.notes.toLocaleString('en')]] : []),
                  ...(ai.people ? [['People', estimate.people.toLocaleString('en')]] : []),
                  ['Tokens', roughly(estimate.tokens).replace('about ', '')],
                  ['Cost', estimate.cost === null ? 'unknown' : estimate.cost < 0.01 ? (estimate.cost ? '< $0.01' : 'free') : `$${estimate.cost.toFixed(2)}`],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-semibold">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <AlertDialog.Description asChild>
              <div className="flex flex-col gap-2 text-muted-foreground">
                {events && <p>Of {events}, models get dates{ai.source === 'calls' ? ' and counts' : ', counts and titles'} for each person.{ai.source !== 'calls' && ' Of those you marked private in the calendar they get no title.'}</p>}
                {ai.notes > 0 && <p>Models can read these notes in full, finished ones too when the chat looks something up. Notes tagged #private are never read.</p>}
                <p>
                  This sends nothing by itself. It is read the next time you run <code className="text-foreground">pnpm ingest</code>, <code className="text-foreground">pnpm embed</code> or{' '}
                  <code className="text-foreground">pnpm worker</code>, and the chat may look things up in it from now on. The numbers are estimates, counted on this computer.{estimate && estimate.jobs > 0 && ` The cost, but not the tokens, includes agents looking at ${plural(estimate.jobs, 'person', 'people')}.`}
                </p>
                <Where destinations={destinations} />
                <p className="text-foreground">What has been sent can’t be called back. You can turn this off again, but only for what comes after.</p>
              </div>
            </AlertDialog.Description>
            {ai.notes > 0 && !ai.people ? (
              <a href={hrefTo('notes', { source: ai.source })} className={`${LINK} w-fit underline decoration-white/25`}>First choose which notes to keep private</a>
            ) : (
              <a href={hrefTo('people', { sort: 'MESSAGES' })} onClick={() => setScope(ai.people ? ai.source : null)} className={`${LINK} w-fit underline decoration-white/25`}>
                First choose who to keep private, biggest chats first
              </a>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialog.Cancel asChild>
                <Button variant="outline">Cancel</Button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <Button onClick={() => void setAiSource(ai.source, true)}>Let AI read it</Button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  )
}

/** "They are also in Messages", with a way to keep them away there too. */
export function AlsoElsewhere({ people, onDone }: { people: Someone[]; onDone?: (change: PrivacyChange) => void }) {
  if (people.length === 0) return null
  const shown = people.slice(0, 6)
  const ids = people.map((p) => p.id)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      <span>
        Probably the same {people.length === 1 ? 'person' : 'people'}, still open to AI:{' '}
        {shown.map((p, i) => (
          <span key={p.id} className="text-foreground">
            {i > 0 && ', '}
            <SourceIcon source={p.source} className="mr-1 inline-block" />
            {p.name}
          </span>
        ))}
        {people.length > shown.length && ` and ${people.length - shown.length} more`}
      </span>
      <Button variant="outline" size="xs" onClick={() => void setAiPrivate(ids, true).then((r) => r && onDone?.(r))}>
        <Lock /> Keep {people.length === 1 ? 'that one' : 'those'} away too
      </Button>
    </div>
  )
}

export const CANT_CALL_BACK = 'What was sent to a model earlier can’t be called back.'

/** The switch in the panel of a person. */
export function PersonAccess({ person: p }: { person: { id: string; name: string; source: string; aiPrivate: boolean; aiReads: boolean; modelFacts: number; sameElsewhere: Someone[] } }) {
  const id = useId()
  const setScope = useBrain((s) => s.setScope)
  return (
    <section className="flex items-start gap-3 border border-white/[0.07] p-3">
      <Switch id={id} checked={p.aiPrivate} onCheckedChange={(on) => void setAiPrivate([p.id], on)} className="mt-0.5" />
      <div className="flex min-w-0 flex-col gap-1.5 text-xs text-pretty text-muted-foreground">
        <label htmlFor={id} className="flex w-fit cursor-pointer items-center gap-1.5 text-sm font-medium text-foreground">
          {p.aiPrivate && <Lock aria-hidden className="size-3" />}
          Keep away from AI
        </label>
        {p.aiPrivate ? (
          <>
            <p>No model reads their messages, name, facts or insights, or when you met. A note that mentions them follows its own switch, without their name. You still find them here. {CANT_CALL_BACK}</p>
            <AlsoElsewhere people={p.sameElsewhere} />
          </>
        ) : (
          <p>
            {!p.aiReads && (
              <>
                No model reads them now, because their <a href={hrefTo('sources')} onClick={() => setScope(p.source)} className={`${LINK} underline decoration-white/25`}>source</a> is switched off. This keeps them private even if you turn it on.{' '}
              </>
            )}
            {p.modelFacts > 0 ? `Deletes the ${plural(p.modelFacts, 'fact')} a model found about them. Facts found by simple rules stay. ` : ''}
            {CANT_CALL_BACK}
          </p>
        )}
      </div>
    </section>
  )
}
