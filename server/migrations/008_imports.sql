-- One row for each source in each file given to "pnpm ingest". Imports from before this table are not in it.
CREATE TABLE imports (
  id         INTEGER PRIMARY KEY,
  source     TEXT,                       -- NULL if it failed before saying what is in the file
  file       TEXT NOT NULL,              -- its name only, never the whole path
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ended_at   TEXT,                       -- NULL while it runs, and for good if it was killed
  people     INTEGER NOT NULL DEFAULT 0, -- new ones
  messages   INTEGER NOT NULL DEFAULT 0, -- new ones
  notes      INTEGER NOT NULL DEFAULT 0, -- new ones
  error      TEXT
);
