import { openDb, transaction } from './db.ts'

// Fictional demo data. Refuses to touch a database that already has people in it.
const db = openDb()
if (db.prepare('SELECT 1 FROM people LIMIT 1').get()) {
  console.log('Database already has people, skipping seed.')
  process.exit(0)
}

const NAMES = `Ada Bruno Chen Dara Emeka Farah Goran Hana Idris Jonas Keiko Lena Mateo Nadia Omar Priya Quinn Rosa Sven Tala
  Umar Vera Wen Ximena Yusuf Zofia Anouk Bilal Carmen Dmitri Elif Finn Greta Hugo Ines Jamal Kofi Lucia Milan Noor
  Otto Petra Rafa Saskia Tomas Uma Viktor Willa Yara Zane`.split(/\s+/)
const COMPANIES = ['Orbit Labs', 'Northwind Capital', 'Studio Fig', 'Tidewater Health', 'Lantern Robotics', 'Papercrane', 'Kiln Energy']
const ROLES = ['Founder', 'Engineer', 'Designer', 'Partner', 'Researcher', 'Product lead', 'Operations']
const CHANNELS = ['linkedin', 'telegram', 'whatsapp', 'email']
/** [person, kind, fact, message] */
const SIGNALS: [string, string, string, string][] = [
  ['Ada', 'need', 'Seed investors for a round in March', 'We are raising a seed round in March, know any investors?'],
  ['Bruno', 'offer', 'Backs developer tools companies this quarter', 'Looking for developer tools companies to back this quarter.'],
  ['Chen', 'plan', 'Leaving to start a robotics company next year', 'I might leave my job next year to start something in robotics.'],
  ['Dara', 'offer', 'Help with landing page design', 'Happy to help with your landing page anytime!'],
  ['Emeka', 'need', 'A founding designer', 'Still hunting for a founding designer. Anyone come to mind?'],
  ['Hana', 'plan', 'In Lisbon for the first week of April', 'I will be in Lisbon the first week of April, coffee?'],
  ['Idris', 'need', 'Pilot hospitals for a triage tool', 'We need two pilot hospitals for the triage tool.'],
  ['Keiko', 'offer', 'Intros to hospital buyers', 'I sold into hospitals for ten years, happy to make intros.'],
  ['Mateo', 'plan', 'Hosting a robotics dinner in May', 'Hosting a small robotics dinner in May, you should come.'],
  ['Priya', 'need', 'Advice on pricing an API', 'Could use your brain on API pricing some time.'],
  ['Rosa', 'offer', 'Spare lab space until summer', 'We have spare lab space until summer if anybody wants it.'],
  ['Vera', 'plan', 'Writing a book about grid storage', 'Finally writing that book about grid storage.'],
  ['Yusuf', 'need', 'A lab bench for three months', 'Do you know anywhere we could rent a lab bench for three months?'],
  ['Elif', 'offer', 'Pricing workshops for early startups', 'I run pricing workshops for early startups now, send people my way.'],
  ['Noor', 'plan', 'Moving to Berlin in February', 'Moving to Berlin in February, big news!'],
]
/** [person, other person, title, body, score] */
const INSIGHTS: [string, string, string, string, number][] = [
  ['Ada', 'Bruno', 'Introduce Ada to Bruno', 'Ada is raising in March and Bruno is looking for developer tools companies.', 0.9],
  ['Yusuf', 'Rosa', 'Rosa has the lab space Yusuf needs', 'Yusuf wants a bench for three months and Rosa has space until summer.', 0.85],
  ['Idris', 'Keiko', 'Keiko can open doors for Idris', 'Idris needs pilot hospitals and Keiko sold into hospitals for ten years.', 0.8],
]

const insertPerson = db.prepare('INSERT INTO people (name, company, role, source, external_id) VALUES (?, ?, ?, ?, ?)')
const connect = db.prepare('INSERT INTO connections (source_id, target_id, strength) VALUES (?, ?, ?)')
// Marked as processed, so "pnpm ingest" never spends LLM requests on demo data.
const insertMessage = db.prepare(`
  INSERT INTO messages (person_id, channel, from_me, body, clean_body, sent_at, extracted_at)
  VALUES (?1, ?2, ?3, ?4, ?4, ?5, CURRENT_TIMESTAMP)`)
const insertFact = db.prepare("INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (?, ?, ?, ?, 'demo')")
const insertInsight = db.prepare('INSERT INTO insights (person_id, title, body, score, created_by) VALUES (?, ?, ?, ?, ?)')
const linkPerson = db.prepare('INSERT INTO insight_people VALUES (?, ?)')

transaction(db, () => {
  const me = insertPerson.run('Me', null, null, 'manual', 'me').lastInsertRowid
  const ids = NAMES.map((name, i) => {
    const company = COMPANIES[(i * 3 + (i >> 3)) % COMPANIES.length]
    const id = insertPerson.run(name, company, ROLES[(i * 5) % ROLES.length], CHANNELS[i % 4], `demo-${i}`).lastInsertRowid
    connect.run(me, id, 1 + ((i * 7) % 9) / 2.5)
    return { id, company }
  })
  // Colleagues mostly know each other.
  ids.forEach((a, i) =>
    ids.slice(i + 1).forEach((b, j) => {
      if (a.company === b.company && (i + j) % 3) connect.run(a.id, b.id, 1 + ((i + j) % 3))
    }),
  )
  const idOf = (name: string) => ids[NAMES.indexOf(name)].id
  SIGNALS.forEach(([name, kind, value, body], i) => {
    const day = String(28 - i).padStart(2, '0')
    const channel = CHANNELS[NAMES.indexOf(name) % 4]
    insertMessage.run(idOf(name), channel, 1, 'Hey, how are things?', `2026-11-${day}T09:00:00Z`)
    const message = insertMessage.run(idOf(name), channel, 0, body, `2026-11-${day}T10:00:00Z`).lastInsertRowid
    insertFact.run(idOf(name), message, kind, value)
  })
  for (const [name, other, title, body, score] of INSIGHTS) {
    const insight = insertInsight.run(idOf(name), title, body, score, 'demo').lastInsertRowid
    linkPerson.run(insight, idOf(other))
  }
})
console.log(`Seeded ${NAMES.length} fictional people.`)
