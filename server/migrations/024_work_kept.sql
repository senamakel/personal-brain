-- Texts the fact extractor could not read, so that they are not sent, and paid for, again on every run. One row per message of the request
-- that failed. Deleted once it works, or when the message is edited. Holds no text and nobody's id, so it needs no ai_ view.
CREATE TABLE extract_failures (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  model      TEXT NOT NULL,    -- another one may do better, so it starts from zero
  failures   INTEGER NOT NULL, -- 0 if it only waits behind the others
  retry_at   INTEGER NOT NULL  -- ms since 1970
);
CREATE TRIGGER extract_failures_edited AFTER UPDATE OF body ON messages WHEN old.body <> new.body BEGIN
  DELETE FROM extract_failures WHERE message_id = new.id;
END;

-- Replaces ai_sources_off of 012. Switching a source off marked its waiting jobs as done or deleted them, and switching it on again did not
-- bring them back. Now they wait: ai_jobs hides them as long as the source is off, so no worker takes one. A running job still loses its
-- lease, so it can't store anything, and starts again when the source is on.
DROP TRIGGER ai_sources_off;
CREATE TRIGGER ai_sources_off AFTER UPDATE OF allowed ON ai_sources WHEN old.allowed AND NOT new.allowed BEGIN
  UPDATE ai_restrictions SET n = n + 1, at = CAST(unixepoch('subsec') * 1000 AS INTEGER);
  DELETE FROM documents WHERE id NOT IN (SELECT id FROM ai_documents);
  UPDATE jobs SET status = 'queued', lease = NULL, rerun = 0, attempts = 0 WHERE status = 'running' AND id NOT IN (SELECT id FROM ai_jobs);
END;
