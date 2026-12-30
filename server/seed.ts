import { openDb } from './db.ts'

// Fictional demo data. Refuses to touch a database that already has people in it.
const db = openDb()
if (db.prepare('SELECT 1 FROM people LIMIT 1').get()) {
  console.log('Database already has people, skipping seed.')
  process.exit(0)
}

const people = [
  ['Ada Example', 'Orbit Labs', 'Founder', 'linkedin'],
  ['Ben Sample', 'Northwind Capital', 'Partner', 'linkedin'],
  ['Chen Demo', 'Orbit Labs', 'Engineer', 'telegram'],
  ['Dara Placeholder', 'Studio Fig', 'Designer', 'whatsapp'],
  ['Eli Fixture', 'Northwind Capital', 'Analyst', 'email'],
]
const links = [[1, 2, 3], [1, 3, 1], [1, 4, 2], [1, 5, 3], [2, 4, 3], [3, 6, 2], [2, 3, 1]]
const messages = [
  [2, 'linkedin', 'We are raising a seed round in March, know any investors?', '2026-11-02T10:00:00Z'],
  [3, 'email', 'Looking for developer tools companies to back this quarter.', '2026-11-20T09:30:00Z'],
  [4, 'telegram', 'I might leave my job next year to start something.', '2026-12-01T18:12:00Z'],
  [5, 'whatsapp', 'Happy to help with your landing page anytime!', '2026-12-10T14:45:00Z'],
]

const person = db.prepare('INSERT INTO people (name, company, role, source) VALUES (?, ?, ?, ?)')
const link = db.prepare('INSERT INTO connections (source_id, target_id, strength) VALUES (?, ?, ?)')
const message = db.prepare('INSERT INTO messages (person_id, channel, body, sent_at) VALUES (?, ?, ?, ?)')

db.exec('BEGIN')
db.exec("INSERT INTO people (name, source, external_id) VALUES ('Me', 'manual', 'me')")
for (const row of people) person.run(...row)
for (const row of links) link.run(...row)
for (const row of messages) message.run(...row)
db.prepare('INSERT INTO insights (person_id, message_id, title, body, score) VALUES (?, ?, ?, ?, ?)').run(
  2, 1, 'Introduce Ada to Ben', 'Ada is raising a seed round and Ben is looking for developer tools companies.', 0.9,
)
db.exec('COMMIT')
console.log(`Seeded ${people.length + 1} people, ${links.length} connections, ${messages.length} messages.`)
