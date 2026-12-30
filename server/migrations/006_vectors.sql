-- Which version of the cleaning rules made clean_body. Separate from extracted_at, so that better
-- cleaning never sends a message to the paid fact extractor a second time.
ALTER TABLE messages ADD COLUMN clean_version INTEGER NOT NULL DEFAULT 0;

-- Everything worth searching, as short Markdown texts that make sense on their own. Made from the
-- other tables by server/documents/build.ts, so it can always be built again.
CREATE TABLE documents (
  id         INTEGER PRIMARY KEY,
  key        TEXT NOT NULL UNIQUE,  -- what it was made from, such as chat:12:345
  kind       TEXT NOT NULL CHECK (kind IN ('profile', 'conversation', 'insight', 'note')),
  scope      TEXT,                  -- the person's source, 'world' for notes, NULL for an insight about nobody
  person_id  INTEGER REFERENCES people(id) ON DELETE CASCADE,
  insight_id INTEGER REFERENCES insights(id) ON DELETE CASCADE,
  note_id    INTEGER REFERENCES notes(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  hash       TEXT NOT NULL,
  tokens     INTEGER NOT NULL,      -- an estimate
  first_at   TEXT,
  last_at    TEXT
);
CREATE INDEX documents_person ON documents(person_id);
CREATE INDEX documents_insight ON documents(insight_id);
CREATE INDEX documents_note ON documents(note_id);

CREATE TABLE document_messages (
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  message_id  INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (document_id, message_id)
) WITHOUT ROWID;
CREATE INDEX document_messages_message ON document_messages(message_id);

CREATE TABLE vectors (
  document_id INTEGER PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  model       TEXT NOT NULL,
  dimensions  INTEGER NOT NULL,
  vector      BLOB NOT NULL,        -- 32-bit floats, scaled to length 1
  CHECK (length(vector) = 4 * dimensions)
);

-- Goes up with every change to vectors, so a process knows when its copy in memory is out of date.
CREATE TABLE vectors_version (n INTEGER NOT NULL);
INSERT INTO vectors_version VALUES (0);
CREATE TRIGGER vectors_ai AFTER INSERT ON vectors BEGIN UPDATE vectors_version SET n = n + 1; END;
CREATE TRIGGER vectors_au AFTER UPDATE ON vectors BEGIN UPDATE vectors_version SET n = n + 1; END;
CREATE TRIGGER vectors_ad AFTER DELETE ON vectors BEGIN UPDATE vectors_version SET n = n + 1; END;

CREATE VIRTUAL TABLE documents_fts USING fts5(body, content='documents', content_rowid='id');
CREATE TRIGGER documents_ai AFTER INSERT ON documents BEGIN
  INSERT INTO documents_fts(rowid, body) VALUES (new.id, new.body);
END;
CREATE TRIGGER documents_ad AFTER DELETE ON documents BEGIN
  INSERT INTO documents_fts(documents_fts, rowid, body) VALUES ('delete', old.id, old.body);
END;
-- A vector of the old text would find things that are no longer there.
CREATE TRIGGER documents_au AFTER UPDATE OF body ON documents WHEN old.body <> new.body BEGIN
  INSERT INTO documents_fts(documents_fts, rowid, body) VALUES ('delete', old.id, old.body);
  INSERT INTO documents_fts(rowid, body) VALUES (new.id, new.body);
  DELETE FROM vectors WHERE document_id = new.id;
END;

-- What you just made private or finished has to go at once, whichever program changed it. The next
-- build brings back whatever may still be there.
CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
  DELETE FROM documents WHERE note_id = old.id;
END;
CREATE TRIGGER people_props_au AFTER UPDATE OF props ON people WHEN old.props <> new.props BEGIN
  DELETE FROM documents WHERE person_id = old.id AND kind = 'profile';
END;
CREATE TRIGGER messages_documents_bd BEFORE DELETE ON messages BEGIN
  DELETE FROM documents WHERE id IN (SELECT document_id FROM document_messages WHERE message_id = old.id);
END;
