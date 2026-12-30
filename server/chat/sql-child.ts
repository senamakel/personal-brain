import { text } from 'node:stream/consumers'
import { pathToFileURL } from 'node:url'
import { constants, DatabaseSync } from 'node:sqlite'
import { accountLabel } from '../accounts.ts'
import { isPlanted } from '../agents/planted.ts'
import { label } from '../documents/text.ts'
import { topics } from '../topics.ts'

// Started by sql.ts for a single query. It copies the columns a model may see into memory and closes the
// real database before it even looks at the query. So there is nothing private left to find, and nothing to change.

const MAX_ROWS = 100
const MAX_CHARS = 300
const MEMORY = 256 * 1024 * 1024

const account = (table: string) => accountLabel(`${table}.account_id`, 'brain.ai_accounts')
/** Only from the ai_ views, see ../ai/access.ts. No message texts, texts of notes, contact details or free-form properties. Described to the model in tools.ts. */
const COPY = `
  CREATE TABLE people AS
    SELECT id, name, role, company, source, coalesce(messages, 0) AS messages, coalesce(sent, 0) AS messages_from_user, coalesce(sent, 0) > 0 AS talked_to,
      first_contact, last_contact, CAST(NULL AS TEXT) AS topic
    FROM brain.ai_people LEFT JOIN (SELECT person_id, count(*) AS messages, sum(from_me) AS sent, min(sent_at) AS first_contact, max(sent_at) AS last_contact
      FROM brain.ai_direct_messages GROUP BY person_id) ON person_id = id
    WHERE NOT (source = 'manual' AND external_id IS 'me');
  CREATE TABLE messages AS SELECT id, person_id, channel AS source, from_me AS from_user, sent_at, ${account('m')} AS account FROM brain.ai_direct_messages AS m;
  CREATE TABLE meetings_and_calls AS SELECT c.person_id, c.kind, c.source, c.at, shown(e.title) AS title FROM brain.ai_contacts c JOIN brain.ai_events e ON e.id = c.event_id;
  CREATE TABLE notes AS SELECT id, scope AS app, kind, shown(title) AS title, created_at, props ->> '$.edited' AS edited_at, props ->> '$.due' AS due, done FROM brain.ai_notes WHERE scope <> 'world';
  CREATE TABLE note_people AS SELECT note_id, person_id FROM brain.ai_note_people WHERE note_id IN (SELECT id FROM notes);
  CREATE TABLE group_messages AS SELECT m.id, g.name AS group_name, iif(m.from_me, NULL, m.person_id) AS person_id, m.channel AS source, m.from_me AS from_user, m.sent_at, ${account('m')} AS account
    FROM brain.ai_messages m JOIN brain.ai_groups g ON g.id = m.group_id;
  CREATE TABLE facts AS
    SELECT f.id, f.person_id, f.kind, f.value, f.message_id, m.sent_at FROM brain.ai_facts f LEFT JOIN brain.ai_messages m ON m.id = f.message_id
    WHERE f.kind NOT IN ('email', 'phone', 'link') AND NOT planted(coalesce(m.clean_body, ''));
  CREATE TABLE tags AS SELECT people.id AS person_id, t.value AS tag FROM brain.ai_people AS people, json_each(people.props, '$.tags') AS t;
  CREATE TABLE insights AS
    SELECT id, title, body, score, created_by, created_at, coalesce(props ->> '$.status', 'open') AS status FROM brain.ai_insights;
  CREATE TABLE insight_people AS SELECT * FROM brain.ai_insight_people;
  CREATE TABLE connections AS SELECT source_id AS person_a, target_id AS person_b, strength FROM brain.ai_connections;
  CREATE TABLE jobs AS SELECT person_id, kind, status, tokens, cost, updated_at FROM brain.ai_jobs;
  CREATE INDEX m1 ON messages(person_id); CREATE INDEX f1 ON facts(person_id); CREATE INDEX i1 ON insight_people(person_id);`

const FUNCTIONS = new Set(
  `count sum total avg min max coalesce ifnull nullif iif abs round lower upper length substr substring instr trim ltrim rtrim replace like glob
   group_concat string_agg concat concat_ws date time datetime julianday strftime unixepoch timediff row_number rank dense_rank lag lead first_value last_value ntile
   ceil floor sign`.split(/\s+/),
)

function open(path: string) {
  const db = new DatabaseSync(':memory:')
  db.exec(`PRAGMA hard_heap_limit = ${MEMORY}; PRAGMA temp_store = MEMORY;`)
  db.function('planted', (body) => Number(isPlanted(String(body))))
  // Without contact details, as in every document.
  db.function('shown', (title) => (title === null ? null : label(String(title))))
  db.prepare('ATTACH ? AS brain').run(`${pathToFileURL(path)}?mode=ro`)
  db.exec('PRAGMA busy_timeout = 2000')
  // One read transaction, so that the tables fit together while an import is running.
  db.exec(`BEGIN; ${COPY}`)
  const setTopic = db.prepare('UPDATE people SET topic = ? WHERE id = ?')
  for (const { name, people } of topics(db, 'brain.ai_')) for (const id of people) setTopic.run(name, id)
  db.exec('COMMIT; DETACH brain;')
  // Reading and a few harmless functions, nothing else. Opening a file again is refused here too.
  const { SQLITE_SELECT, SQLITE_READ, SQLITE_FUNCTION, SQLITE_OK, SQLITE_DENY } = constants
  db.setAuthorizer((action, _table, name) =>
    action === SQLITE_SELECT || action === SQLITE_READ || (action === SQLITE_FUNCTION && FUNCTIONS.has(String(name).toLowerCase())) ? SQLITE_OK : SQLITE_DENY,
  )
  return db
}

function run({ path, sql }: { path: string; sql: string }) {
  const db = open(path)
  const statement = db.prepare(sql)
  if (statement.sourceSQL.trim().length < sql.trim().length) throw new Error('Only one statement at a time')
  statement.setReturnArrays(true)
  const rows: unknown[][] = []
  for (const row of statement.iterate() as Iterable<unknown>) {
    if (rows.length === MAX_ROWS) return { columns: statement.columns().map((c) => c.name), rows, cut_off: true }
    rows.push((row as unknown[]).map((v) => (typeof v === 'string' && v.length > MAX_CHARS ? `${v.slice(0, MAX_CHARS)}…` : v)))
  }
  return { columns: statement.columns().map((c) => c.name), rows, cut_off: false }
}

let answer: object
try {
  answer = run(JSON.parse(await text(process.stdin)))
} catch (err) {
  answer = { error: err instanceof Error ? err.message : String(err) }
}
process.stdout.write(JSON.stringify(answer))
