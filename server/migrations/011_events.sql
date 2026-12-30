-- Meetings and calls: contact with somebody that has no text. They are not messages, so they have their own
-- table and never go through cleaning, fact extraction or the message search.
--
-- How to build on it (for example for meeting notes from another app):
--   * One row in "events" is one meeting, one call, or ONE WHOLE SERIES of a repeating meeting. Repeats are not
--     rows. A series has "repeats" set; starts_at is its first time, last_at the latest one that had happened
--     when it was imported, and next_at the one after that. An occurrence that was moved or changed is a row of
--     its own with the same uid as its series.
--   * "uid" is the iCalendar UID, the same in every app and account that has the meeting (Google calls it
--     iCalUID). Find the event of a note by uid, then: starts_at equal for a single meeting or a changed
--     occurrence, otherwise the series (repeats IS NOT NULL). Without a uid, use the start time AND a person in
--     common, never the title or the time alone. Point to it from your own table with
--     event_id INTEGER REFERENCES events(id) ON DELETE SET NULL, and keep your own copy of the time: importing
--     the calendar again updates rows in place (ids stay), but deletes a coming meeting that was called off.
--   * "source" is the scope, as in people.source: 'calendar' or 'calls'. (source, external_id) is unique. Only
--     write rows of your own source.
--   * "event_people" links people from ANY source, matched by exact email or phone number. The same human in
--     two sources gets two links, because nobody is merged. You are never in it. "counts" says whether this was
--     contact with that person: not if they or you didn't accept, for all-day events, big invitations and
--     missed calls. Read last contact from the view "contacts", which has only what has already happened.
--   * Places, conference links, passcodes and descriptions are deliberately not stored. The title is the only
--     text, and must never go to a model where "private" is 1.
CREATE TABLE events (
  id          INTEGER PRIMARY KEY,
  source      TEXT NOT NULL,
  external_id TEXT NOT NULL,              -- stable within the source
  uid         TEXT,                       -- iCalendar UID, NULL for calls
  kind        TEXT NOT NULL CHECK (kind IN ('meeting', 'call')),
  title       TEXT,                       -- NULL for calls
  starts_at   TEXT NOT NULL,              -- UTC, 2026-03-01T10:00:00.000Z. Only a day, 2026-03-01, if all_day
  ends_at     TEXT,                       -- of the first time, for a series. For a call, starts_at plus its length
  all_day     INTEGER NOT NULL DEFAULT 0,
  repeats     TEXT CHECK (repeats IN ('daily', 'weekly', 'monthly', 'yearly')),
  last_at     TEXT,                       -- only for a series
  next_at     TEXT,                       -- only for a series
  people      INTEGER NOT NULL DEFAULT 1, -- how many others were invited, also those who are not linked
  from_me     INTEGER NOT NULL DEFAULT 0, -- you called, or you invited
  missed      INTEGER NOT NULL DEFAULT 0, -- a call nobody answered, in either direction
  private     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (source, external_id)
);
CREATE INDEX events_uid ON events(uid);
CREATE INDEX events_start ON events(starts_at);

CREATE TABLE event_people (
  event_id  INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  counts    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (event_id, person_id)
) WITHOUT ROWID;
CREATE INDEX event_people_person ON event_people(person_id);

-- The latest time each meeting or call was contact with somebody. The next repeat counts once its time has come,
-- so a weekly meeting stays right for a while without a new import.
CREATE VIEW contacts AS
  SELECT person_id, event_id, kind, source, at FROM (
    SELECT p.person_id, e.id AS event_id, e.kind, e.source,
      CASE WHEN e.repeats IS NULL THEN e.starts_at WHEN e.next_at <= now.at THEN e.next_at ELSE e.last_at END AS at, now.at AS now
    FROM (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS at) AS now, event_people p JOIN events e ON e.id = p.event_id
    WHERE p.counts AND NOT e.missed AND NOT e.all_day)
  WHERE at <= now;

ALTER TABLE imports ADD COLUMN events INTEGER NOT NULL DEFAULT 0; -- new ones
