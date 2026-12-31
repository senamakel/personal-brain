import { addAccount } from './accounts.ts'
import { setSource } from './ai/access.ts'
import { openDb, transaction } from './db.ts'
import { seedUsage } from './seed-usage.ts'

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

/** Everyone else: enough people to see how a real network looks. Always the same ones. */
const CROWD = 1800
const FIRST = 'Aiko Amara Anders Asha Beatriz Caleb Chiara Dalia Diego Ebba Enzo Esme Fatima Felix Gael Hiro Ida Imani Ivo Jade Kai Karim Laila Leo Liv Maja Malik Mina Nico Nour Oona Otis Paloma Remi Rhea Samir Selma Soren Tariq Thea Tove Ugo Vikram Wanda Xavi Yuki Zara Zeno'.split(' ')
const LAST = 'Abara Bergstrom Castell Dufour Eklund Farrow Galvez Haddad Iversen Jansen Kovac Lindqvist Marchetti Nakano Okoye Petrov Quintero Rahimi Sorensen Tanaka Ueda Valente Whitlock Yilmaz Zeller'.split(' ')
/** What people say, by the constellation it puts them in: [kind, fact], and the message is made from it. */
const TALK: [weight: number, facts: [string, string][]][] = [
  [9, [['role', 'Smart contract developer'], ['offer', 'Audits smart contracts'], ['need', 'A partner for a stablecoin pilot'], ['interest', 'Bitcoin mining on spare solar power']]],
  [7, [['role', 'Backend engineer'], ['skill', 'Python and distributed systems, software for factories'], ['need', 'A senior React developer'], ['offer', 'Software architecture reviews']]],
  [8, [['role', 'Machine learning researcher'], ['offer', 'Early access to an AI agent for lab work'], ['need', 'Test users for an AI notebook'], ['plan', 'Publishing an open AI model in spring']]],
  [6, [['role', 'Partner at a seed fund'], ['offer', 'Invests in climate hardware'], ['need', 'Deal flow in robotics for the fund'], ['plan', 'Closing a new venture fund in June']]],
  [5, [['role', 'Runs a recruiting studio'], ['need', 'Candidates for a talent pool'], ['offer', 'Career coaching'], ['plan', 'Hiring a team in Nairobi']]],
  [5, [['role', 'Growth marketing lead'], ['offer', 'SEO and content for launches'], ['need', 'Sales leads in healthcare'], ['plan', 'Starting a marketing newsletter']]],
  [4, [['role', 'Product designer'], ['offer', 'Brand design for new products'], ['need', 'A design mentor'], ['plan', 'Opening a design studio']]],
  [4, [['role', 'Conference organiser'], ['need', 'Speakers for a summit in Oslo'], ['offer', 'A podcast slot'], ['plan', 'Hosting a hackathon in May']]],
  [3, [['role', 'Tax lawyer'], ['offer', 'Compliance check for fintech teams'], ['need', 'A payments provider'], ['plan', 'Moving into insurance next year']]],
  [4, [['role', 'Second-time founder'], ['need', 'A co-founder with patience'], ['offer', 'Feedback for first-time founders'], ['plan', 'Launching a startup in autumn']]],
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
  // Nobody real, so the demo shows what it looks like when AI may read everything.
  for (const source of CHANNELS) setSource(db, source, true)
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
  // Not Math.random: the demo, and the pictures in the README, should look the same every time.
  let state = 7
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]
  const topics = TALK.flatMap(([weight, facts]) => Array<typeof facts>(weight).fill(facts))
  for (let i = 0; i < CROWD; i++) {
    const channel = pick(CHANNELS)
    const id = insertPerson.run(`${pick(FIRST)} ${pick(LAST)}`, null, null, channel, `crowd-${i}`).lastInsertRowid
    connect.run(me, id, 1)
    if (random() > 0.45) continue
    // Most conversations are recent, some are years old.
    const last = Date.UTC(2026, 11, 28) - random() ** 2.5 * 5 * 365 * 86_400_000
    const at = (daysBefore: number) => new Date(last - daysBefore * 86_400_000).toISOString()
    const facts = pick(topics)
    const [kind, fact] = pick(facts)
    const message = insertMessage.run(id, channel, 0, `Quick update from me. ${fact}, that is where my head is at right now.`, at(0)).lastInsertRowid
    if (random() < 0.8) {
      insertFact.run(id, message, ...facts[0])
      if (kind !== 'role') insertFact.run(id, message, kind, fact)
    }
    if (random() > 0.6) continue
    const replies = Math.floor(random() ** 3 * 24)
    for (let n = 0; n <= replies; n++) insertMessage.run(id, channel, n % 2 ? 0 : 1, n % 2 ? 'Sounds good, talk soon!' : 'Great to hear from you, tell me more?', at(1 + n * 9 * random()))
  }
  for (const [source, handle] of [['linkedin', 'me-example'], ['telegram', '100000001'], ['whatsapp', '+491510000000'], ['email', 'me@orbit.example']]) {
    const account = addAccount(db, source, handle)
    db.prepare('UPDATE messages SET account_id = ? WHERE channel = ?').run(account, source)
    db.prepare('INSERT INTO person_accounts SELECT id, ? FROM people WHERE source = ?').run(account, source)
  }
  for (const [name, other, title, body, score] of INSIGHTS) {
    const insight = insertInsight.run(idOf(name), title, body, score, 'demo').lastInsertRowid
    linkPerson.run(insight, idOf(other))
  }
  for (const [kind, title] of [['job', 'Founder of a climate software startup'], ['goal', 'Raise a seed round before May'], ['task', 'Send Ada the list of angels'], ['task', 'Book a room for the robotics dinner']]) db.prepare("INSERT INTO notes (scope, kind, title) VALUES ('world', ?, ?)").run(kind, title)
  seedUsage(db, random)
})
console.log(`Seeded ${NAMES.length + CROWD} fictional people.`)
