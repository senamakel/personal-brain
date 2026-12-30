-- One source can have several accounts of yours, such as two Gmail addresses. Everything that comes in says through which one.
-- A person stays one person per source, whichever of your accounts knows them.
CREATE TABLE accounts (
  id         INTEGER PRIMARY KEY,
  source     TEXT NOT NULL,          -- as in people.source
  -- What the service itself calls the account: an email address, a phone number, a Telegram user id, a Slack team and user, a Notion
  -- workspace. An address or number of yours, so no model gets it. NULL as long as nobody has said whose data this is.
  handle     TEXT CHECK (handle <> ''),
  name       TEXT CHECK (name <> ''), -- what you call it
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX accounts_handle ON accounts(source, handle);
-- Two that nobody can tell apart would be of no use.
CREATE UNIQUE INDEX accounts_unnamed ON accounts(source) WHERE handle IS NULL;

-- Ids stay unique per source. Where a service gives the same id to different things in two accounts, as Telegram does with
-- messages, the later one gets "#" and the number of its account behind its id. See server/ingest/accounts.ts.
ALTER TABLE messages ADD COLUMN account_id INTEGER REFERENCES accounts(id);
ALTER TABLE groups ADD COLUMN account_id INTEGER REFERENCES accounts(id);
ALTER TABLE events ADD COLUMN account_id INTEGER REFERENCES accounts(id);
ALTER TABLE notes ADD COLUMN account_id INTEGER REFERENCES accounts(id);
ALTER TABLE imports ADD COLUMN account_id INTEGER REFERENCES accounts(id);

-- Whose contacts somebody is in, also without any messages.
CREATE TABLE person_accounts (
  person_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (person_id, account_id)
) WITHOUT ROWID;
CREATE INDEX person_accounts_account ON person_accounts(account_id);

-- Until now this ran on any change to a note, and deleted its documents and the vectors that were paid for. An account changes no text.
DROP TRIGGER notes_au;
CREATE TRIGGER notes_au AFTER UPDATE OF scope, kind, title, body, done, props, ai_private ON notes BEGIN
  DELETE FROM documents WHERE note_id = old.id;
END;

-- What is here already came from one account per source, as far as anybody knows. Whose it is, only you can say:
-- in the dashboard, or with "pnpm ingest --name-account gmail me@example.com".
INSERT INTO accounts (source)
  SELECT source FROM (SELECT source FROM people WHERE external_id IS NOT NULL UNION SELECT channel FROM messages UNION SELECT source FROM groups UNION SELECT source FROM events
    UNION SELECT scope FROM notes) WHERE source NOT IN ('world', 'manual') ORDER BY 1;
UPDATE messages SET account_id = (SELECT id FROM accounts WHERE source = channel);
UPDATE groups SET account_id = (SELECT id FROM accounts AS a WHERE a.source = groups.source);
UPDATE events SET account_id = (SELECT id FROM accounts AS a WHERE a.source = events.source);
UPDATE notes SET account_id = (SELECT id FROM accounts WHERE source = scope);
UPDATE imports SET account_id = (SELECT id FROM accounts AS a WHERE a.source = imports.source) WHERE error IS NULL;
INSERT INTO person_accounts SELECT p.id, a.id FROM people p JOIN accounts a ON a.source = p.source WHERE p.external_id IS NOT NULL;
-- After the updates, which would only make it slower.
CREATE INDEX messages_account ON messages(account_id);

-- "May a model see this?", as in 012: accounts of sources that are switched on, never with a handle. A name that holds one stays out as well.
CREATE VIEW ai_accounts AS
  SELECT id, source, NULL AS handle,
    CASE WHEN name NOT LIKE '%@%' AND name NOT GLOB '*[0-9]*[0-9]*[0-9]*[0-9]*[0-9]*[0-9]*' AND (handle IS NULL OR instr(lower(name), lower(handle)) = 0) THEN name END AS name, created_at
  FROM accounts WHERE source IN (SELECT source FROM ai_sources WHERE allowed);
CREATE VIEW ai_person_accounts AS SELECT * FROM person_accounts AS x
  WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = x.person_id) AND EXISTS (SELECT 1 FROM ai_accounts WHERE id = x.account_id);
-- As in 018, and with the account.
DROP VIEW ai_events;
CREATE VIEW ai_events AS
  SELECT id, source, NULL AS external_id, NULL AS uid, kind,
    CASE WHEN NOT private AND lower(title) NOT LIKE '%#private%' AND NOT EXISTS (SELECT 1 FROM events AS x WHERE x.uid = e.uid AND x.private) THEN title END AS title,
    starts_at, ends_at, all_day, repeats, last_at, next_at, people, from_me, missed, private, created_at, account_id
  FROM events AS e WHERE e.source IN (SELECT source FROM ai_sources WHERE allowed)
    AND EXISTS (SELECT 1 FROM event_people AS x JOIN ai_people AS p ON p.id = x.person_id WHERE x.event_id = e.id);
