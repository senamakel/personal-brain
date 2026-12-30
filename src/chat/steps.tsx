import { Check, ChevronRight, LoaderCircle, X } from 'lucide-react'
import { SourceIcon } from '@/components/source-icon'
import { plural } from '@/lib/format'
import type { Step } from './stream'

const Row = ({ step }: { step: Step }) => {
  const Icon = step.running ? LoaderCircle : step.failed ? X : Check
  return (
    <li className="flex items-start gap-2">
      <Icon aria-hidden className={`mt-0.5 size-3 shrink-0 ${step.running ? 'motion-safe:animate-spin' : ''}`} />
      <span className="min-w-0 break-words">
        {step.source && <SourceIcon source={step.source} className="mr-1.5" />}
        {step.summary}
        {step.running && <span className="sr-only"> (running)</span>}
      </span>
    </li>
  )
}

/** What was looked up, in plain words. Many lookups fold up once they are done. */
export function Steps({ steps }: { steps: Step[] }) {
  const list = (
    <ul aria-label="Looked up" className="flex flex-col gap-1">
      {steps.map((s) => (
        <Row key={s.id} step={s} />
      ))}
    </ul>
  )
  if (steps.length < 4 || steps.some((s) => s.running)) return <div className="text-xs text-muted-foreground">{list}</div>
  return (
    <details className="group text-xs text-muted-foreground">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        <ChevronRight aria-hidden className="size-3 transition-transform group-open:rotate-90" />
        {plural(steps.length, 'lookup')}
      </summary>
      <div className="mt-1.5 pl-5">{list}</div>
    </details>
  )
}
