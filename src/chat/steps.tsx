import { useState } from 'react'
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

/** More than this start folded up. */
const SHORT = 3

/** What was looked up, in plain words. Once you open or close the list it stays that way, whatever is looked up next. */
export function Steps({ steps }: { steps: Step[] }) {
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? steps.length <= SHORT
  const now = steps.findLast((s) => s.running)
  return (
    <details open={open} className="group text-xs text-muted-foreground">
      <summary
        onClick={(e) => {
          e.preventDefault()
          setChosen(!open)
        }}
        className="flex w-fit max-w-full cursor-pointer list-none items-center gap-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ChevronRight aria-hidden className="size-3 shrink-0 transition-transform group-open:rotate-90" />
        <span className="shrink-0">{plural(steps.length, 'lookup')}</span>
        {now && !open && (
          <>
            <LoaderCircle aria-hidden className="size-3 shrink-0 motion-safe:animate-spin" />
            <span className="truncate">{now.summary}</span>
          </>
        )}
      </summary>
      <ul aria-label="Looked up" className="mt-1.5 flex flex-col gap-1 pl-5">
        {steps.map((s) => (
          <Row key={s.id} step={s} />
        ))}
      </ul>
    </details>
  )
}
