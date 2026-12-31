import { ago, dollars, plural } from '@/lib/format'

export type LangfuseDay = {
  status: 'ready' | 'off' | 'down' | 'refused'
  problem: string | null
  traced: { url?: string; last: { at: string } | null; groups: { calls: number; errors: number; cost: number }[] } | null
}

/** What the Usage page says about Langfuse and the last 24 hours. The numbers on that page don't need it. */
export function describe({ status, problem, traced }: LangfuseDay): { level: 'good' | 'warn' | 'bad' | 'off'; title: string; lines: string[] } {
  if (status === 'off') return { level: 'off', title: 'Langfuse not set up', lines: ['It is optional, and would also keep the text of each request on this computer'] }
  if (status === 'down') return { level: 'bad', title: 'Langfuse is down', lines: ['The numbers here are complete without it, but it misses the texts'] }
  if (status === 'refused' || !traced) return { level: 'bad', title: 'Langfuse can\'t be used', lines: [problem ?? 'Its log says why'] }
  if (!traced.last) return { level: 'good', title: 'Langfuse is running', lines: ['No model calls yet'] }
  const sum = (key: 'calls' | 'errors' | 'cost') => traced.groups.reduce((n, g) => n + g[key], 0)
  const [calls, errors] = [sum('calls'), sum('errors')]
  const last = `Last call ${ago(traced.last.at)}`
  if (calls === 0) return { level: 'good', title: 'Langfuse is running', lines: [last] }
  return {
    level: errors > 0 ? 'warn' : 'good',
    title: errors > 0 ? `${plural(errors, 'call')} failed` : 'Langfuse is running',
    lines: [`24 h: ${plural(calls, 'call')}, ${dollars(sum('cost'))}`, last],
  }
}
