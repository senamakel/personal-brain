// @vitest-environment node
import { expect, test } from 'vitest'
import { switchOn } from '../ai/fixtures.ts'
import { openDb } from '../db.ts'
import { runLlm, runRules } from './pipeline.ts'

/** 2 is a service, 3 a mail sent through one, 4 a person, 5 a shared address I wrote to */
const fill = () => {
  const db = openDb(':memory:')
  db.exec(`INSERT INTO people (id, name, source, external_id, email) VALUES (2, 'Names Inc', 'mail', 'a', 'support@names.example'), (3, 'Ada via Signer', 'mail', 'b', 'x1@signer.example'),
      (4, 'Ben', 'mail', 'c', 'ben@orbit.example'), (5, 'Cleo', 'mail', 'd', 'info@cleo.example');
    INSERT INTO messages (id, person_id, channel, from_me, body, sent_at) VALUES (1, 2, 'mail', 0, 'You own the domain orbit and it ends on Friday', '2026-01-01T10:00:00Z'), (2, 3, 'mail', 0, 'The company Orbit sent you a document to sign', '2026-01-01T10:00:00Z'),
      (3, 4, 'mail', 0, 'I work at Orbit and my contract ends on Friday', '2026-01-01T10:00:00Z'), (4, 5, 'mail', 0, 'I work at Orbit and my contract ends on Friday', '2026-01-01T10:00:00Z'), (5, 5, 'mail', 1, 'Good to hear from you, see you on Friday then', '2026-01-02T10:00:00Z');`)
  return switchOn(db, 'mail')
}
const facts = (db: ReturnType<typeof openDb>) => (db.prepare("SELECT person_id || ' ' || kind AS f FROM facts ORDER BY person_id, kind").all() as { f: string }[]).map((r) => r.f)

test('a service is not somebody with a job, but what it announces is kept', async () => {
  const db = fill()
  runRules(db)
  await runLlm(db, { model: 'fake', extract: async () => ({ facts: [{ kind: 'company', value: 'Orbit', line: 0 }, { kind: 'plan', value: 'ends on Friday', line: 0 }], tokens: 0, cost: 0 }) })
  expect(facts(db)).toEqual(['2 plan', '3 plan', '4 company', '4 plan', '5 company', '5 plan'])
})

test('such facts from before are removed, and nothing else', () => {
  const db = fill()
  db.exec(`INSERT INTO facts (person_id, message_id, kind, value, origin) SELECT person_id, id, 'company', 'Orbit', 'fake' FROM messages WHERE id < 5;
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES (2, 1, 'plan', 'ends', 'fake'), (2, NULL, 'company', 'Names Inc', 'rule')`)
  runRules(db)
  expect(facts(db)).toEqual(['2 company', '2 plan', '4 company', '5 company'])
})
