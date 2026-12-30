import { expect, test } from 'vitest'
import { openDb } from './db.ts'
import { switchOn } from './ai/fixtures.ts'
import { setProps } from './props.ts'
import { topics } from './topics.ts'

test('people are grouped by what most of their facts are about, or by the topic you gave them', () => {
  const db = switchOn(openDb(':memory:'))
  db.exec(`INSERT INTO people (id, name, role, source, external_id) VALUES (1, 'Me', 'Investor', 'manual', 'me'),
      (2, 'Ada', NULL, 't', 'a'), (3, 'Ben', NULL, 't', 'b'), (4, 'Cat', 'Angel investor', 't', 'c'), (5, 'Dan', 'Designer', 't', 'd'), (6, 'Eve', NULL, 't', 'e'), (7, 'Fay', 'Investor', 't', 'f');
    INSERT INTO messages (id, person_id, channel, from_me, body, sent_at) VALUES (1, 2, 't', 0, 'x', '2026-01-01T00:00:00Z');
    INSERT INTO facts (person_id, message_id, kind, value, origin) VALUES
      (2, 1, 'role', 'Runs a venture fund', 'm'), (2, 1, 'offer', 'Invests in seed rounds', 'm'), (2, 1, 'interest', 'AI', 'm'),
      (3, 1, 'need', 'Investors for an AI startup', 'm'),
      (6, 1, 'link', 'https://crypto.test', 'rule'), (6, 1, 'interest', 'Prevention of falls', 'm');`)
  // One designer isn't a group, links don't count, and "Prevention" isn't an event.
  expect(topics(db)).toEqual([{ name: 'Investors', people: ['2', '3', '4', '7'] }])

  setProps(db, 'PERSON', 4, { topic: 'Climate' })
  setProps(db, 'PERSON', 5, { topic: ' investors ' })
  expect(topics(db)).toEqual([{ name: 'Investors', people: ['2', '3', '5', '7'] }, { name: 'Climate', people: ['4'] }])
})
