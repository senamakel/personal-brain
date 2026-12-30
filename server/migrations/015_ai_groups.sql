-- The rule of 012 for the group chats of 013, and further down for the meetings and calls of 011: "may a model see this?" now also depends on the group.
-- A model never sees what somebody private wrote in a group, and nothing at all of a group you tagged #private. The
-- condition is openGroup() in server/groups.ts, and a test checks that both say the same.
CREATE VIEW ai_groups AS SELECT * FROM groups AS g
  WHERE g.source IN (SELECT source FROM ai_sources WHERE allowed)
    AND NOT EXISTS (SELECT 1 FROM json_each(g.props, '$.tags') AS t WHERE t.value = 'private' OR t.value GLOB 'private[^a-z0-9_-]*');
DROP VIEW ai_messages;
CREATE VIEW ai_messages AS SELECT * FROM messages AS m
  WHERE m.channel IN (SELECT source FROM ai_sources WHERE allowed) AND EXISTS (SELECT 1 FROM ai_people WHERE id = m.person_id)
    AND (m.group_id IS NULL OR EXISTS (SELECT 1 FROM ai_groups WHERE id = m.group_id));
CREATE VIEW ai_direct_messages AS SELECT * FROM ai_messages WHERE group_id IS NULL;
CREATE VIEW ai_group_members AS SELECT * FROM group_members AS x
  WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = x.person_id) AND EXISTS (SELECT 1 FROM ai_groups WHERE id = x.group_id);
-- What several people said is one document, so one message that is private keeps all of it away until it is made again without.
DROP VIEW ai_documents;
CREATE VIEW ai_documents AS SELECT * FROM documents AS d
  WHERE (d.person_id IS NULL OR EXISTS (SELECT 1 FROM ai_people WHERE id = d.person_id))
    AND (d.insight_id IS NULL OR EXISTS (SELECT 1 FROM ai_insights WHERE id = d.insight_id))
    AND (d.group_id IS NULL OR (EXISTS (SELECT 1 FROM ai_groups WHERE id = d.group_id)
      AND NOT EXISTS (SELECT 1 FROM document_messages AS x WHERE x.document_id = d.id AND NOT EXISTS (SELECT 1 FROM ai_messages WHERE id = x.message_id))));
DELETE FROM documents WHERE id NOT IN (SELECT id FROM ai_documents);

CREATE TRIGGER people_ai_private_groups AFTER UPDATE OF ai_private ON people WHEN new.ai_private AND NOT old.ai_private BEGIN
  DELETE FROM documents WHERE group_id IN (SELECT group_id FROM messages WHERE person_id = new.id AND group_id IS NOT NULL)
    AND id IN (SELECT x.document_id FROM document_messages AS x JOIN messages AS m ON m.id = x.message_id WHERE m.person_id = new.id);
END;
-- groups_au in 013 deletes its documents. This stops what is under way, and deletes what cites the group, and the profiles
-- with a fact from it. The next build makes those again without it.
CREATE TRIGGER groups_ai_private AFTER UPDATE OF props ON groups WHEN old.props <> new.props AND NOT EXISTS (SELECT 1 FROM ai_groups WHERE id = new.id) BEGIN
  UPDATE ai_restrictions SET n = n + 1, at = CAST(unixepoch('subsec') * 1000 AS INTEGER);
  DELETE FROM documents WHERE kind = 'profile' AND person_id IN (SELECT person_id FROM facts WHERE message_id IN (SELECT id FROM messages WHERE group_id = new.id));
  DELETE FROM documents WHERE insight_id IN (SELECT insight_id FROM insight_messages WHERE message_id IN (SELECT id FROM messages WHERE group_id = new.id));
END;

-- Meetings and calls: only from a source that is on, and only if somebody a model may read about was there. When it was and how
-- many came, never the title, whether it is marked private or not. Nor the ids, which can be made from an email address.
CREATE VIEW ai_events AS
  SELECT id, source, NULL AS external_id, NULL AS uid, kind, NULL AS title, starts_at, ends_at, all_day, repeats, last_at, next_at, people, from_me, missed, private, created_at
  FROM events AS e WHERE e.source IN (SELECT source FROM ai_sources WHERE allowed)
    AND EXISTS (SELECT 1 FROM event_people AS x JOIN ai_people AS p ON p.id = x.person_id WHERE x.event_id = e.id);
CREATE VIEW ai_event_people AS SELECT * FROM event_people AS x
  WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = x.person_id) AND EXISTS (SELECT 1 FROM ai_events WHERE id = x.event_id);
CREATE VIEW ai_contacts AS SELECT * FROM contacts AS c
  WHERE EXISTS (SELECT 1 FROM ai_event_people AS x WHERE x.person_id = c.person_id AND x.event_id = c.event_id);
-- The tie to you is made from the number of messages, meetings and calls, so it would tell how many of those are kept away.
-- For somebody with any, it is counted again without them, the same way as in server/ingest/pipeline.ts.
DROP VIEW ai_connections;
CREATE VIEW ai_connections AS
  SELECT c.id, c.source_id, c.target_id, c.kind, CASE WHEN me.id IN (c.source_id, c.target_id)
      AND EXISTS (SELECT 1 FROM event_people AS x WHERE x.person_id = c.source_id + c.target_id - me.id AND NOT EXISTS (SELECT 1 FROM ai_events WHERE id = x.event_id))
    THEN 1 + log10(1 + (SELECT count(*) FROM ai_direct_messages WHERE person_id = c.source_id + c.target_id - me.id) + (SELECT count(*) FROM ai_contacts WHERE person_id = c.source_id + c.target_id - me.id))
    ELSE c.strength END AS strength
  FROM connections AS c LEFT JOIN people AS me ON me.source = 'manual' AND me.external_id = 'me'
  WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = c.source_id) AND EXISTS (SELECT 1 FROM ai_people WHERE id = c.target_id);
