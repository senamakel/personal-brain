-- Notes from other apps, and the titles of meetings, now follow the switch of their source like everything else. Before this,
-- every imported note was tagged #private by the importer and no switch could open it. Changes no switch.

-- Whether you keep this note away from AI. Kept up to date by the triggers below, because the text is too long to be looked through each time.
ALTER TABLE notes ADD COLUMN ai_private INTEGER NOT NULL DEFAULT 0;
CREATE INDEX notes_ai ON notes(scope, ai_private, done);

-- The rule, the same as isPrivate() in server/props.ts, and a test checks that. "kept_private" is set by the importer: 'app' if the
-- note is tagged #private in its app, 'unchecked' if nobody could tell so far.
CREATE VIEW note_privacy AS SELECT id, props ->> '$.kept_private' IS NOT NULL
    OR EXISTS (SELECT 1 FROM json_each(n.props, '$.tags') AS t WHERE lower(ltrim(t.value, '# ')) = 'private' OR lower(ltrim(t.value, '# ')) GLOB 'private[^a-z0-9_-]*')
    OR lower(title || char(10) || body || char(10) || coalesce(props ->> '$.path', '')) || ' ' GLOB '*#private[^a-z0-9_-]*' AS private
  FROM notes AS n;

-- The tag that the importer added goes, and only that one. It wrote "tags" first and "imported_id" right after it, with nothing
-- else in the list. With another tag next to it, or put there later, it can be yours and stays. So does one on a note that says
-- #private itself, or has it in a property for tags in Notion or as a label in Keep. What an app calls a tag was not imported from Apple Notes and Reminders (nor
-- can it be known of any other source), so those wait, still private, until the next import says whether there is one.
UPDATE notes SET props = CASE WHEN scope IN ('notion', 'google-keep', 'google-drive') THEN json_remove(props, '$.tags') ELSE json_set(json_remove(props, '$.tags'), '$.kept_private', 'unchecked') END
  WHERE scope NOT IN ('world', 'manual') AND instr(props, '{"tags":["private"],"imported_id":') = 1
    AND lower(title || char(10) || body || char(10) || coalesce(props ->> '$.path', '')) NOT LIKE '%#private%'
    -- "Archive / Travel, Private"
    AND NOT (scope = 'google-keep' AND ',' || replace(replace(lower(coalesce(props ->> '$.path', '')), ' / ', ','), ', ', ',') || ',' GLOB '*,private[^a-z0-9_-]*')
    AND NOT (scope = 'notion' AND EXISTS (
      SELECT 1 FROM (SELECT substr(lower(body), instr(lower(body), start) + length(start)) AS rest
        FROM (SELECT '- **' || value || ':** ' AS start FROM json_each('["tag","tags","label","labels"]')) WHERE instr(lower(body), start))
      WHERE instr(substr(rest, 1, instr(rest || char(10), char(10))), 'private')));
UPDATE notes SET ai_private = 1 WHERE id IN (SELECT id FROM note_privacy WHERE private);

CREATE TRIGGER notes_private_ai AFTER INSERT ON notes BEGIN
  UPDATE notes SET ai_private = 1 WHERE id = new.id AND NOT ai_private AND (SELECT private FROM note_privacy WHERE id = new.id);
END;
CREATE TRIGGER notes_private_au AFTER UPDATE OF title, body, props ON notes BEGIN
  UPDATE notes SET ai_private = NOT ai_private WHERE id = new.id AND ai_private <> (SELECT private FROM note_privacy WHERE id = new.id);
END;
-- One that a model could read stops what is under way. Its documents are deleted by notes_au in 006.
CREATE TRIGGER notes_ai_private_on AFTER UPDATE OF ai_private ON notes
  WHEN new.ai_private AND NOT old.ai_private AND new.scope <> 'world' AND EXISTS (SELECT 1 FROM ai_sources WHERE source = new.scope AND allowed) BEGIN
  UPDATE ai_restrictions SET n = n + 1, at = CAST(unixepoch('subsec') * 1000 AS INTEGER);
END;

-- "May a model see this?", as in 012 and 015. Your own notes in My world, and those from an app whose switch is on.
CREATE VIEW ai_notes AS SELECT * FROM notes AS n
  WHERE NOT n.ai_private AND (n.scope = 'world' OR (n.scope <> 'manual' AND n.scope IN (SELECT source FROM ai_sources WHERE allowed)));
DROP VIEW ai_note_people;
CREATE VIEW ai_note_people AS SELECT * FROM note_people AS x
  WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = x.person_id) AND EXISTS (SELECT 1 FROM ai_notes WHERE id = x.note_id);
-- As in 015, and a note has to be one that a model may see.
DROP VIEW ai_documents;
CREATE VIEW ai_documents AS SELECT * FROM documents AS d
  WHERE (d.person_id IS NULL OR EXISTS (SELECT 1 FROM ai_people WHERE id = d.person_id))
    AND (d.insight_id IS NULL OR EXISTS (SELECT 1 FROM ai_insights WHERE id = d.insight_id))
    AND (d.note_id IS NULL OR EXISTS (SELECT 1 FROM ai_notes WHERE id = d.note_id))
    AND (d.group_id IS NULL OR (EXISTS (SELECT 1 FROM ai_groups WHERE id = d.group_id)
      AND NOT EXISTS (SELECT 1 FROM document_messages AS x WHERE x.document_id = d.id AND NOT EXISTS (SELECT 1 FROM ai_messages WHERE id = x.message_id))));
CREATE TRIGGER documents_ai_notes_bi BEFORE INSERT ON documents WHEN new.note_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ai_notes WHERE id = new.note_id) BEGIN
  SELECT raise(IGNORE);
END;

-- As in 015, now with the title. Not if you marked the meeting private in your calendar, or another date of the same series, or wrote #private in the title.
DROP VIEW ai_events;
CREATE VIEW ai_events AS
  SELECT id, source, NULL AS external_id, NULL AS uid, kind,
    CASE WHEN NOT private AND lower(title) NOT LIKE '%#private%' AND NOT EXISTS (SELECT 1 FROM events AS x WHERE x.uid = e.uid AND x.private) THEN title END AS title,
    starts_at, ends_at, all_day, repeats, last_at, next_at, people, from_me, missed, private, created_at
  FROM events AS e WHERE e.source IN (SELECT source FROM ai_sources WHERE allowed)
    AND EXISTS (SELECT 1 FROM event_people AS x JOIN ai_people AS p ON p.id = x.person_id WHERE x.event_id = e.id);
