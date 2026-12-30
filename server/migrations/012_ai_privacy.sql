-- "May a model see this?" The answer is in the ai_ views below and nowhere else. Whatever goes to a model reads
-- from them, see server/ai/access.ts. They depend on two things: a person you keep private, and a source you switched on.
ALTER TABLE people ADD COLUMN ai_private INTEGER NOT NULL DEFAULT 0;
CREATE INDEX people_ai_private ON people(id) WHERE ai_private;

-- A source that is not in here is off. So whatever is imported for the first time stays on this computer until you decide.
CREATE TABLE ai_sources (
  source  TEXT PRIMARY KEY,
  allowed INTEGER NOT NULL
) WITHOUT ROWID;
-- People you added by hand.
INSERT INTO ai_sources VALUES ('manual', 1);
-- What was in the database before this rule existed: these four were approved by the owner of this brain, and any other one
-- stays on if a model has read it already. A new database has none of them. When you met or called somebody was never approved.
INSERT OR IGNORE INTO ai_sources
  SELECT source, 1 FROM (SELECT source FROM people UNION SELECT channel FROM messages) WHERE source IN ('linkedin', 'whatsapp', 'imessage', 'contacts');
INSERT OR IGNORE INTO ai_sources SELECT DISTINCT p.source, 1 FROM facts f JOIN people p ON p.id = f.person_id WHERE f.origin <> 'rule' AND p.source NOT IN ('calendar', 'calls', 'reminders');
INSERT OR IGNORE INTO ai_sources SELECT DISTINCT p.source, 1 FROM vectors v JOIN documents d ON d.id = v.document_id JOIN people p ON p.id = d.person_id WHERE p.source NOT IN ('calendar', 'calls', 'reminders');

-- Goes up when something is taken away from the models, so that work in progress knows that what it holds may no longer be sent.
CREATE TABLE ai_restrictions (n INTEGER NOT NULL, at INTEGER NOT NULL); -- at: ms since 1970
INSERT INTO ai_restrictions VALUES (0, 0);

CREATE VIEW ai_people AS SELECT * FROM people AS p
  WHERE NOT p.ai_private AND (p.source IN (SELECT source FROM ai_sources WHERE allowed) OR (p.source = 'manual' AND p.external_id IS 'me'));
CREATE VIEW ai_messages AS SELECT * FROM messages AS m
  WHERE m.channel IN (SELECT source FROM ai_sources WHERE allowed) AND EXISTS (SELECT 1 FROM ai_people WHERE id = m.person_id);
CREATE VIEW ai_facts AS SELECT * FROM facts AS f
  WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = f.person_id) AND (f.message_id IS NULL OR EXISTS (SELECT 1 FROM ai_messages WHERE id = f.message_id));
-- One person or message that is private is enough to keep the whole insight away.
CREATE VIEW ai_insights AS SELECT * FROM insights AS i
  WHERE NOT EXISTS (SELECT 1 FROM insight_people AS x WHERE x.insight_id = i.id AND NOT EXISTS (SELECT 1 FROM ai_people WHERE id = x.person_id))
    AND NOT EXISTS (SELECT 1 FROM insight_messages AS x WHERE x.insight_id = i.id AND NOT EXISTS (SELECT 1 FROM ai_messages WHERE id = x.message_id));
CREATE VIEW ai_insight_people AS SELECT * FROM insight_people AS x WHERE EXISTS (SELECT 1 FROM ai_insights WHERE id = x.insight_id);
CREATE VIEW ai_insight_messages AS SELECT * FROM insight_messages AS x WHERE EXISTS (SELECT 1 FROM ai_insights WHERE id = x.insight_id);
CREATE VIEW ai_connections AS SELECT * FROM connections AS c
  WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = c.source_id) AND EXISTS (SELECT 1 FROM ai_people WHERE id = c.target_id);
CREATE VIEW ai_jobs AS SELECT * FROM jobs AS j WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = j.person_id);
-- Private notes never become documents.
CREATE VIEW ai_documents AS SELECT * FROM documents AS d
  WHERE (d.person_id IS NULL OR EXISTS (SELECT 1 FROM ai_people WHERE id = d.person_id))
    AND (d.insight_id IS NULL OR EXISTS (SELECT 1 FROM ai_insights WHERE id = d.insight_id));

-- From now on #private on a person means the same as this switch. Nothing a model found is deleted here, only by your own choice.
UPDATE people SET ai_private = 1 WHERE NOT (source = 'manual' AND external_id IS 'me') AND (props LIKE '%#private%'
  OR EXISTS (SELECT 1 FROM json_each(props, '$.tags') WHERE lower(ltrim(value, '# ')) = 'private' OR lower(ltrim(value, '# ')) LIKE 'private/%'));
DELETE FROM documents WHERE id NOT IN (SELECT id FROM ai_documents);

-- Triggers, so that all of it happens in the same transaction, whichever program makes the change.
CREATE TRIGGER people_ai_private_on AFTER UPDATE OF ai_private ON people WHEN new.ai_private AND NOT old.ai_private BEGIN
  UPDATE ai_restrictions SET n = n + 1, at = CAST(unixepoch('subsec') * 1000 AS INTEGER);
  DELETE FROM documents WHERE person_id = new.id;
  DELETE FROM documents WHERE insight_id IN (SELECT insight_id FROM insight_people WHERE person_id = new.id
    UNION SELECT insight_id FROM insight_messages WHERE message_id IN (SELECT id FROM messages WHERE person_id = new.id));
  -- What a model wrote goes, what the rules found on this computer stays. Unmarking lets a model read the messages again.
  DELETE FROM facts WHERE person_id = new.id AND origin <> 'rule';
  UPDATE messages SET extracted_at = NULL WHERE person_id = new.id AND extracted_at IS NOT NULL;
  -- Without its lease a running job can't save anything. Those that cost money stay, or it would be missing from the Usage page.
  DELETE FROM jobs WHERE person_id = new.id AND status <> 'running' AND tokens = 0 AND cost = 0;
  UPDATE jobs SET status = 'done', lease = NULL, rerun = 0, error = NULL WHERE person_id = new.id AND status <> 'done';
END;
CREATE TRIGGER ai_sources_off AFTER UPDATE OF allowed ON ai_sources WHEN old.allowed AND NOT new.allowed BEGIN
  UPDATE ai_restrictions SET n = n + 1, at = CAST(unixepoch('subsec') * 1000 AS INTEGER);
  DELETE FROM documents WHERE id NOT IN (SELECT id FROM ai_documents);
  DELETE FROM jobs WHERE status IN ('queued', 'failed') AND tokens = 0 AND cost = 0 AND id NOT IN (SELECT id FROM ai_jobs);
  UPDATE jobs SET status = 'done', lease = NULL, rerun = 0, error = NULL WHERE status <> 'done' AND id NOT IN (SELECT id FROM ai_jobs);
END;

-- A program that was already running, or is older than this rule, can't store what it got back either.
CREATE TRIGGER facts_ai_bi BEFORE INSERT ON facts WHEN new.origin <> 'rule' AND NOT EXISTS (SELECT 1 FROM ai_people WHERE id = new.person_id) BEGIN
  SELECT raise(IGNORE);
END;
CREATE TRIGGER documents_ai_bi BEFORE INSERT ON documents WHEN new.person_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ai_people WHERE id = new.person_id) BEGIN
  SELECT raise(IGNORE);
END;
CREATE TRIGGER messages_extracted_au AFTER UPDATE OF extracted_at ON messages
  WHEN new.extracted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ai_messages WHERE id = new.id) BEGIN
  UPDATE messages SET extracted_at = old.extracted_at WHERE id = new.id;
END;
