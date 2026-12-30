-- Everyone an insight is about (a match has two people), and the messages that back it up.
CREATE TABLE insight_people (
  insight_id INTEGER NOT NULL REFERENCES insights(id) ON DELETE CASCADE,
  person_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (insight_id, person_id)
) WITHOUT ROWID;
CREATE INDEX insight_people_person ON insight_people(person_id);

CREATE TABLE insight_messages (
  insight_id INTEGER NOT NULL REFERENCES insights(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  PRIMARY KEY (insight_id, message_id)
) WITHOUT ROWID;
CREATE INDEX insight_messages_message ON insight_messages(message_id);

INSERT INTO insight_people SELECT id, person_id FROM insights WHERE person_id IS NOT NULL;
INSERT INTO insight_messages SELECT id, message_id FROM insights WHERE message_id IS NOT NULL;

-- insights.person_id and message_id stay as the main person and message, so keep them linked too.
CREATE TRIGGER insights_ai AFTER INSERT ON insights BEGIN
  INSERT INTO insight_people SELECT new.id, new.person_id WHERE new.person_id IS NOT NULL;
  INSERT INTO insight_messages SELECT new.id, new.message_id WHERE new.message_id IS NOT NULL;
END;

-- Work for the agents. One row per agent and person, reused when there is something new to
-- look at, so nobody can pile up jobs.
CREATE TABLE jobs (
  id         INTEGER PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('matchmaker', 'follow-up')),
  person_id  INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  run_at     INTEGER NOT NULL,           -- ms since 1970. Queued: not before. Running: when the lease ends.
  lease      TEXT,                       -- random id of the current claim
  rerun      INTEGER NOT NULL DEFAULT 0, -- 1 if something new arrived while it was running
  attempts   INTEGER NOT NULL DEFAULT 0,
  error      TEXT,                       -- the last one
  tokens     INTEGER NOT NULL DEFAULT 0,
  cost       REAL NOT NULL DEFAULT 0,    -- in dollars, if the provider reports it
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (kind, person_id)
);
CREATE INDEX jobs_due ON jobs(run_at) WHERE status IN ('queued', 'running');
