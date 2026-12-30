-- Free-form properties, like Obsidian's: any keys you want, with "tags" as a list.
ALTER TABLE people ADD COLUMN props TEXT NOT NULL DEFAULT '{}' CHECK (json_type(props) = 'object');
ALTER TABLE insights ADD COLUMN props TEXT NOT NULL DEFAULT '{}' CHECK (json_type(props) = 'object');

-- What you write yourself. The "world" scope is what you are working on now: job, goals, tasks.
CREATE TABLE notes (
  id         INTEGER PRIMARY KEY,
  scope      TEXT NOT NULL DEFAULT 'world',
  kind       TEXT NOT NULL DEFAULT 'note', -- job, goal, task, note, or your own
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  done       INTEGER NOT NULL DEFAULT 0,
  props      TEXT NOT NULL DEFAULT '{}' CHECK (json_type(props) = 'object'),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX notes_scope ON notes(scope, done);
