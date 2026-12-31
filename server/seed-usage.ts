import type { Db } from './db.ts'

const DAY = 86_400_000
const ONLINE = 'openai/gpt-oss-20b'
const THINKER = 'qwen/qwen4-35b-a3b'
const SEARCH = 'qwen/qwen3-embedding-8b'
const LOCAL = 'gemma3:12b'

/** Made-up use of AI over the last seven weeks, so that the demo has a Usage page. Always the same but for the date. */
export function seedUsage(db: Db, random: () => number, now = Date.now()) {
  const people = db.prepare("SELECT id, source FROM people WHERE source <> 'manual' ORDER BY id LIMIT 60").all() as { id: number; source: string }[]
  const insert = db.prepare(`INSERT INTO model_calls (at, stage, agent, model, place, source, run, person_id, items, input_tokens, output_tokens, cost, ms, status, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const between = (a: number, b: number) => Math.round(a + random() * (b - a))
  let run = 0
  type Call = { at: number; stage: string; agent: string; model: string; source: string; person?: number; items?: number; tokens: [number, number]; perMillion: [number, number]; ms: number }
  const add = ({ at, stage, agent, model, source, person, items = 0, tokens: [input, output], perMillion, ms }: Call) => {
    const local = model === LOCAL
    const failed = random() < 0.015
    const cost = local ? null : failed ? 0 : (input * perMillion[0] + output * perMillion[1]) / 1e6
    insert.run(new Date(at).toISOString(), stage, agent, model, local ? 'local' : 'openrouter', source, `demo-${run}`, person ?? null, items, failed ? 0 : input, failed ? 0 : output, cost, ms, failed ? 'failed' : 'done',
      failed ? (local ? 'unreachable' : random() < 0.5 ? 'busy' : 'slow') : null)
  }
  for (let day = 49; day >= 0; day--) {
    const at = () => now - day * DAY - random() * 0.6 * DAY
    // The first days read years of messages. After that there is only what is new, read on this computer since the third week.
    const reading = day > 45 ? between(14, 22) : between(0, 4)
    for (let n = 0; n < reading; n++, run++) {
      const { source } = people[between(0, people.length - 1)]
      const items = between(20, 90)
      add({ at: at(), stage: 'extract', agent: 'fact-extractor', model: day > 30 ? ONLINE : LOCAL, source, items, tokens: [items * 42, between(150, 900)], perMillion: [0.03, 0.14], ms: day > 30 ? between(1500, 6000) : between(9000, 30_000) })
      if (n % 3 === 0) add({ at: at(), stage: 'embed', agent: 'embedder', model: SEARCH, source, items: 32, tokens: [between(3000, 9000), 0], perMillion: [0.01, 0], ms: between(400, 1500) })
    }
    for (let n = between(0, 5); n > 0; n--, run++) {
      const person = people[between(0, people.length - 1)]
      const start = at()
      const agent = ['matchmaker', 'follow-up', 'second-look'][between(0, 2)]
      for (let step = 0; step < 4; step++)
        add({ at: start + step * 5000, stage: 'agents', agent: step === 3 ? 'critic' : agent, model: ONLINE, source: person.source, person: person.id, tokens: [between(2500, 9000), between(100, 700)], perMillion: [0.03, 0.14], ms: between(1200, 5000) })
    }
    for (let n = between(0, 3); n > 0; n--, run++) {
      const start = at()
      for (let step = between(2, 5); step > 0; step--) add({ at: start - step * 4000, stage: 'chat', agent: 'chat', model: THINKER, source: n === 3 ? 'mcp' : 'chat', tokens: [between(4000, 18_000), between(80, 900)], perMillion: [0.15, 0.8], ms: between(1500, 9000) })
      add({ at: start - 22_000, stage: 'search', agent: 'search', model: SEARCH, source: 'all', tokens: [between(8, 40), 0], perMillion: [0.01, 0], ms: between(120, 400) })
    }
  }
}
