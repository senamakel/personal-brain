// @vitest-environment node
import { createYoga } from 'graphql-yoga'
import { beforeEach, expect, test } from 'vitest'
import { openDb, type Db } from './db.ts'
import { switchOn } from './ai/fixtures.ts'
import { SOURCES } from './ingest/catalog.ts'
import { NAMES as googleSources } from './google/cli.ts'
import { deviceSources } from './device/sources/index.ts'
import { sources } from './ingest/sources/index.ts'
import { pipelines } from './pipelines.ts'
import { buildSchema } from './schema.ts'

let db: Db
beforeEach(() => void (db = switchOn(openDb(':memory:'))))
const order = () => pipelines(db).map((p) => [p.source, p.status])

test('without data, sources with a reader are ready and the others planned', () => {
  db.exec("INSERT INTO people (name, source, external_id) VALUES ('Me', 'manual', 'me')")
  expect(order()).toEqual([['linkedin', 'ready'], ['telegram', 'ready'], ['whatsapp', 'ready'], ['imessage', 'ready'], ['contacts', 'ready'], ['apple-mail', 'ready'], ['apple-notes', 'ready'], ['calendar', 'ready'], ['reminders', 'ready'], ['calls', 'ready'], ['notion', 'ready'], ['gmail', 'ready'], ['google-contacts', 'ready'], ['google-chat', 'ready'], ['google-keep', 'ready'], ['google-drive', 'ready'], ['slack', 'ready'], ['twitter', 'planned']])
  const [linkedin, , whatsapp] = pipelines(db)
  const twitter = pipelines(db).find((p) => p.source === 'twitter')
  expect(linkedin).toMatchObject({ label: 'LinkedIn', command: 'pnpm ingest path/to/linkedin-export', people: 0, lastImportAt: null })
  expect(linkedin.stages.map((s) => s.key)).toEqual(['import', 'clean', 'extract', 'embed', 'agents'])
  expect(linkedin.stages[2].tools).toMatchObject([{ name: 'Fact extractor', output: 0 }])
  expect(whatsapp).toMatchObject({ command: 'pnpm ingest:device whatsapp', stages: [{ tools: [{ name: 'WhatsApp reader' }] }, {}, {}, {}, {}] })
  expect(twitter).toMatchObject({ command: null, stages: [{ tools: [] }, {}, {}, {}, {}] })
})

test('every reader is in the catalog', () => {
  const own = Object.keys(SOURCES).filter((s) => SOURCES[s].reader)
  expect(own.sort()).toEqual([...new Set([...[...sources, ...deviceSources].map((s) => s.name), ...googleSources, 'slack'])].filter((s) => s !== 'jsonl').sort())
})

test('counts come from the data of that source only', async () => {
  db.exec(`
    INSERT INTO people (id, name, source, created_at) VALUES (2, 'Ada', 'telegram', '2026-01-01 00:00:00'), (3, 'Ben', 'telegram', '2026-01-02 00:00:00'),
      (4, 'Cat', 'whatsapp', '2026-01-03 00:00:00'), (5, 'Dan', 'constructor', '2026-01-04 00:00:00');
    INSERT INTO messages (id, person_id, channel, body, clean_body, extracted_at, sent_at) VALUES
      (1, 2, 'telegram', 'x', 'x', '2026-01-01', '2026-01-01'), (2, 3, 'telegram', 'x', 'x', NULL, '2026-01-01'),
      (3, 3, 'telegram', 'x', NULL, NULL, '2026-01-01'), (4, 4, 'whatsapp', 'x', NULL, NULL, '2026-01-01');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES
      (2, 1, 'email', 'a', 'rule'), (2, 1, 'link', 'b', 'rule'), (3, 2, 'link', 'c', 'rule'),
      (2, 1, 'need', 'd', 'model-a'), (2, 1, 'offer', 'e', 'model-a'), (3, 2, 'need', 'f', 'model-b'), (4, 4, 'phone', 'g', 'rule');
    INSERT INTO jobs (kind, person_id, status, run_at, tokens, cost) VALUES
      ('matchmaker', 2, 'done', 0, 10, 0.5), ('matchmaker', 3, 'running', 0, 5, 0.25), ('follow-up', 2, 'failed', 0, 1, 0), ('follow-up', 4, 'queued', 0, 0, 0);
    INSERT INTO insights (id, person_id, title, body, created_by) VALUES (1, 2, 'match', '', 'matchmaker'), (2, 2, 'mine', '', 'agent'), (3, 3, 'look', '', 'second-look');
    INSERT INTO insight_people VALUES (1, 3);`)

  expect(order().slice(0, 4)).toEqual([['telegram', 'active'], ['whatsapp', 'active'], ['constructor', 'active'], ['linkedin', 'ready']])
  const [telegram, whatsapp, other] = pipelines(db)
  expect(telegram).toMatchObject({ people: 2, messages: 3, lastImportAt: '2026-01-02 00:00:00' })
  const [imported, clean, extract, embed, agents] = telegram.stages
  expect(imported).toMatchObject({ done: 5, pending: 0, output: 5, tools: [{ name: 'Telegram reader', kind: 'reader' }] })
  expect(clean).toMatchObject({ done: 2, pending: 1, output: 3 })
  expect(clean.tools.map((t) => [t.name, t.done, t.output])).toEqual([
    ['Markdown converter', 2, undefined], ['Code stripper', 2, undefined], ['Secret and link compaction', 2, undefined],
    ['Email extractor', undefined, 1], ['Phone extractor', undefined, 0], ['Link extractor', undefined, 2],
  ])
  expect(extract).toMatchObject({ done: 1, pending: 2, tokens: 0, output: 3 })
  expect(extract.tools.map((t) => [t.name, t.output])).toEqual([['model-a', 2], ['model-b', 1]])
  // Built from the messages by "pnpm ingest", which hasn't run here.
  expect(embed).toMatchObject({ done: 0, pending: 0, output: 0 })
  // The match has two people from here, and counts once.
  expect(agents).toMatchObject({ done: 1, pending: 1, failed: 1, tokens: 16, cost: 0.75, output: 2 })
  // A second look is the follow-up agent's work.
  expect(agents.tools[1]).toMatchObject({ name: 'Follow-up', output: 1 })

  expect(whatsapp).toMatchObject({ label: 'WhatsApp', command: 'pnpm ingest:device whatsapp', stages: [{ tools: [{ name: 'WhatsApp reader' }] }, {}, {}, {}, { pending: 1 }] })
  expect(other).toMatchObject({ label: 'Constructor', command: 'pnpm ingest path/to/constructor.jsonl' })

  const query = '{ pipelines { source label status command people messages lastImportAt stages { key label done pending failed tokens cost output tools { name kind description done pending failed output } } } }'
  const yoga = createYoga({ schema: buildSchema(db), logging: false })
  const res = await yoga.fetch(`http://test/graphql?query=${encodeURIComponent(query)}`)
  const { data, errors } = (await res.json()) as any
  expect(errors).toBeUndefined()
  expect(data.pipelines[0].stages[4].tools).toMatchObject([
    { name: 'Matchmaker', done: 1, pending: 1, failed: 0, output: 1 },
    { name: 'Follow-up', done: 0, pending: 0, failed: 1, output: 1 },
    { name: 'Critic', done: null, pending: null, failed: null, output: null },
  ])
})

test('a source with only notes or events is active, but what you are working on is no source', () => {
  db.exec(`INSERT INTO notes (scope, kind, title) VALUES ('notion', 'note', 'x'), ('world', 'goal', 'x'), ('my-app', 'note', 'x');
    INSERT INTO events (source, external_id, uid, kind, starts_at) VALUES ('calendar', 'e', 'e', 'meeting', '2026-01-01T00:00:00.000Z')`)
  expect(order().filter(([, status]) => status === 'active').map(([source]) => source).sort()).toEqual(['calendar', 'my-app', 'notion'])
  expect(order().map(([source]) => source)).not.toContain('world')
})

test('jobs of a source that is off are not waiting for anybody', () => {
  db.exec("INSERT INTO people (id, name, source) VALUES (2, 'Ada', 'telegram'); INSERT INTO jobs (kind, person_id, status, run_at) VALUES ('follow-up', 2, 'queued', 0)")
  const pending = () => pipelines(db)[0].stages[4].pending
  expect(pending()).toBe(1)
  db.exec("UPDATE ai_sources SET allowed = 0 WHERE source = 'telegram'")
  expect(pending()).toBe(0)
})
