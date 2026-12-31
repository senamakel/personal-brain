import { plural } from '@/lib/format'

export type StageKey = 'import' | 'clean' | 'extract' | 'embed' | 'agents'
type Counted = { status: string; stages: { key: string; done: number; pending: number; failed: number }[] }
type Work = { key: Exclude<StageKey, 'import'>; name: string; what: (n: number) => string; say: string; command: string }

const PAID = 'Tell me what it will cost and wait for my yes before you start.'
/** In the order they are done. The words are for somebody who doesn't know what a model or an embedding is. */
export const WORK: Work[] = [
  { key: 'clean', name: 'Tidy up messages', what: (n) => `${plural(n, 'message')} to tidy up. This happens on your computer and is free.`, say: 'Tidy up my new messages in Superbrain, without using an AI. Follow llms.txt in its folder.', command: 'pnpm ingest --no-llm' },
  { key: 'extract', name: 'Read them for needs, offers and plans', what: (n) => `${plural(n, 'message')} your AI hasn't read yet.`, say: `Let the AI read my new messages in Superbrain. Follow llms.txt in its folder. ${PAID}`, command: 'pnpm ingest' },
  { key: 'embed', name: 'Make them easy to find', what: (n) => `${plural(n, 'text')} can't be found yet when you search in other words.`, say: `Make my new messages in Superbrain searchable by meaning. Follow llms.txt in its folder. ${PAID}`, command: 'pnpm embed' },
  { key: 'agents', name: 'Look for opportunities', what: (n) => `${plural(n, 'look')} at people you know is waiting.`.replace('looks at people you know is', 'looks at people you know are'), say: `Let Superbrain look for new opportunities in my conversations. Follow llms.txt in its folder. ${PAID}`, command: 'pnpm worker --once' },
]

export type Step = Work & { done: number; pending: number; failed: number; state: 'done' | 'waiting' | 'nothing' }

/** Every step over all apps, and the first with something to do. */
export function progressOf(pipelines: Counted[]): { steps: Step[]; next: Step | null; empty: boolean } {
  const active = pipelines.filter((p) => p.status === 'active')
  const steps = WORK.map((w): Step => {
    const of = active.flatMap((p) => p.stages.filter((s) => s.key === w.key))
    const sum = (key: 'done' | 'pending' | 'failed') => of.reduce((n, s) => n + s[key], 0)
    const [done, pending, failed] = [sum('done'), sum('pending'), sum('failed')]
    return { ...w, done, pending, failed, state: pending > 0 ? 'waiting' : done > 0 ? 'done' : 'nothing' }
  })
  return { steps, next: steps.find((s) => s.state === 'waiting') ?? null, empty: active.length === 0 }
}
