CREATE TABLE IF NOT EXISTS people (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  company    TEXT,
  role       TEXT,
  email      TEXT,
  source     TEXT NOT NULL DEFAULT 'manual', -- linkedin, telegram, whatsapp, ...
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS connections (
  id        INTEGER PRIMARY KEY,
  source_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  target_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL DEFAULT 'knows',
  strength  REAL NOT NULL DEFAULT 1,
  UNIQUE (source_id, target_id, kind),
  CHECK (source_id <> target_id)
);
CREATE INDEX IF NOT EXISTS connections_target ON connections(target_id);

CREATE TABLE IF NOT EXISTS messages (
  id        INTEGER PRIMARY KEY,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  channel   TEXT NOT NULL,
  from_me   INTEGER NOT NULL DEFAULT 0,
  body      TEXT NOT NULL,
  sent_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_person ON messages(person_id, sent_at);

-- The "hidden gold": things an agent (or you) noticed.
CREATE TABLE IF NOT EXISTS insights (
  id         INTEGER PRIMARY KEY,
  person_id  INTEGER REFERENCES people(id) ON DELETE CASCADE,
  message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  score      REAL NOT NULL DEFAULT 0.5 CHECK (score BETWEEN 0 AND 1),
  created_by TEXT NOT NULL DEFAULT 'agent',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Full-text search over messages, kept in sync by triggers.
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(body, content='messages', content_rowid='id');
CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, body) VALUES (new.id, new.body);
END;
CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, body) VALUES ('delete', old.id, old.body);
END;
CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, body) VALUES ('delete', old.id, old.body);
  INSERT INTO messages_fts(rowid, body) VALUES (new.id, new.body);
END;
