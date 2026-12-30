-- Stable ids from the source, so re-importing an export doesn't duplicate anything.
ALTER TABLE people ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX people_external ON people(source, external_id);

ALTER TABLE messages ADD COLUMN external_id TEXT;
ALTER TABLE messages ADD COLUMN clean_body TEXT;   -- NULL until the rules stage has run
ALTER TABLE messages ADD COLUMN extracted_at TEXT; -- NULL until the LLM stage has run
CREATE UNIQUE INDEX messages_external ON messages(channel, external_id);
CREATE INDEX messages_uncleaned ON messages(id) WHERE clean_body IS NULL;
CREATE INDEX messages_unextracted ON messages(person_id, sent_at) WHERE extracted_at IS NULL;

-- Small pieces of information about a person, each linked to the message it came from.
CREATE TABLE facts (
  id         INTEGER PRIMARY KEY,
  person_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  kind       TEXT NOT NULL,
  value      TEXT NOT NULL COLLATE NOCASE,
  origin     TEXT NOT NULL, -- 'rule' or the model name
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (person_id, kind, value)
);
CREATE INDEX facts_kind ON facts(kind);

-- Only reindex when the text itself changes, not on every pipeline update.
DROP TRIGGER messages_au;
CREATE TRIGGER messages_au AFTER UPDATE OF body ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, body) VALUES ('delete', old.id, old.body);
  INSERT INTO messages_fts(rowid, body) VALUES (new.id, new.body);
END;
