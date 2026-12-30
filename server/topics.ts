import type { Db } from './db.ts'
import { parseProps } from './props.ts'

/**
 * What people have in common, found with plain keywords: it costs nothing and gives the same answer
 * every time. When two fit equally well, the first one wins, so the broad ones come last.
 */
const TOPICS: [string, RegExp][] = [
  ['Investors', /\b(invest(s|or|ors|ing|ment|ments)?|vcs?|venture capital|ventures?|funds?|angels?|family office|portfolio|lps?|private equity)\b/i],
  ['Crypto', /\b(crypto\w*|web3|defi|blockchain|bitcoin|tokens?|tokenomics|nfts?|solidity|smart contracts?|daos?|stablecoins?|ethereum|solana)\b/i],
  ['Events and media', /\b(events?|conferences?|speakers?|meetups?|podcasts?|hackathons?|panels?|summits?|journalists?|press|interviews?)\b/i],
  ['Finance and legal', /\b(legal|law(yer)?|account(ing|ant)|tax|compliance|audits?|kyc|payments?|fintech|bank(s|ing)?|bookkeeping|insurance)\b/i],
  ['AI', /\b(ai|agents?|agentic|llms?|machine learning|ml|gpt|deep learning|robotics)\b/i],
  ['Design', /\b(design(s|er|ers|ing)?|ux|ui|branding|animation)\b/i],
  ['Hiring', /\b(jobs?|hiring|hires?|recruit\w*|interns?(hips?)?|resume|talent|candidates?|careers?|staffing)\b/i],
  ['Marketing', /\b(marketing|growth|seo|content|pr|leads?|sales|outreach|social media|influencers?|advertising)\b/i],
  ['Engineering', /\b(engineer(s|ing)?|developers?|software|full.?stack|backend|frontend|devops|web development|app development|react|python|data)\b/i],
  ['Founders', /\b(founders?|founding|co-?founders?|ceo|startups?|entrepreneurs?)\b/i],
]
/** Fewer than this isn't a group. One you name yourself always is. */
const MIN_PEOPLE = 3

export type Topic = { name: string; people: string[] }

/** Each person is in one topic at most: their own "topic" property, or else what most of their facts are about. `prefix` goes in front of the table names. */
export function topics(db: Db, prefix: '' | 'brain.ai_' = ''): Topic[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.props, json_array(p.role, p.company) AS job,
         (SELECT json_group_array(value) FROM ${prefix}facts WHERE person_id = p.id AND kind NOT IN ('email', 'phone', 'link', 'location', 'relationship')) AS facts
       FROM ${prefix}people p WHERE NOT (p.source = 'manual' AND p.external_id IS 'me')`,
    )
    .all() as { id: number; props: string; job: string; facts: string }[]
  const found = new Map<string, Topic & { chosen: boolean }>()
  const put = (name: string, id: number, chosen: boolean) => {
    // "ai" typed by hand is the same topic as AI.
    const key = name.toLowerCase()
    const topic = found.get(key) ?? { name, people: [], chosen: false }
    topic.people.push(String(id))
    topic.chosen ||= chosen
    found.set(key, topic)
  }
  for (const { id, props, job, facts } of rows) {
    const { topic } = parseProps(props)
    if (typeof topic === 'string' && topic.trim()) {
      const name = topic.trim()
      put(TOPICS.find(([t]) => t.toLowerCase() === name.toLowerCase())?.[0] ?? name, id, true)
      continue
    }
    const texts = [...JSON.parse(job), ...JSON.parse(facts)].filter(Boolean) as string[]
    let best = 0
    let name = ''
    for (const [candidate, pattern] of texts.length ? TOPICS : []) {
      const hits = texts.filter((t) => pattern.test(t)).length
      if (hits > best) [best, name] = [hits, candidate]
    }
    if (name) put(name, id, false)
  }
  return [...found.values()]
    .filter((t) => t.chosen || t.people.length >= MIN_PEOPLE)
    .sort((a, b) => b.people.length - a.people.length || a.name.localeCompare(b.name))
    .map(({ name, people }) => ({ name, people }))
}
