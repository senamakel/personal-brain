import { ArrowUpRight, Check, X } from 'lucide-react'
import { LinkedText } from '@/components/linked-text'
import { InsightIcon } from '@/components/kind-icon'
import { openTarget } from '@/components/open-in'
import { PersonLink } from '@/components/person'
import { SourceIcon } from '@/components/source-icon'
import { Button } from '@/components/ui/button'
import { When } from '@/components/when'
import type { Insight } from '@/lib/api'
import { hrefTo } from '@/lib/router'

/** Straight to where you talk to each of them, in the app they are from. */
export const WriteTo = ({ people }: { people: Insight['people'] }) =>
  people.filter((p) => p.openIn).map((p, i) => (
    <Button key={p.id} asChild size="sm" variant={i ? 'outline' : 'default'}>
      <a href={p.openIn!.url} {...openTarget(p.openIn!.url)} title={`${p.openIn!.label}: ${p.name}`}>
        Write to {p.name.split(' ')[0]} <ArrowUpRight />
      </a>
    </Button>
  ))

/** One thing to do, with the button that does it: go to where you talk to them. */
export function InsightCard({ insight, onMove }: { insight: Insight; onMove: (insight: Insight, status: string) => void }) {
  const { id, title, body, createdBy, evidenceAt, people } = insight
  return (
    <li className="flex flex-col gap-3 border-t border-border py-5 first:border-t-0 first:pt-0">
      <div>
        <h2 className="flex items-start gap-2.5 text-lg leading-snug font-medium text-pretty break-words">
          <InsightIcon createdBy={createdBy} className="mt-1 size-4" /> {title}
        </h2>
        <p className="mt-1 max-w-prose text-pretty break-words text-muted-foreground"><LinkedText>{body}</LinkedText></p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {people.map((p) => (
            <PersonLink key={p.id} id={p.id} className="inline-flex items-center gap-1.5 text-foreground underline-offset-4 hover:underline">
              <SourceIcon source={p.source} alone /> {p.name}
            </PersonLink>
          ))}
          {evidenceAt && <span>Said <When at={evidenceAt} /></span>}
          <a href={hrefTo('insights', { open: id })} className="underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">See why</a>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <WriteTo people={people} />
        <Button size="sm" variant="outline" onClick={() => onMove(insight, 'done')} aria-label={`Mark as done: ${title}`}><Check className="text-confirm" /> Done</Button>
        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => onMove(insight, 'dismissed')} aria-label={`Not useful: ${title}`}><X className="text-remove" /> Not useful</Button>
      </div>
    </li>
  )
}
