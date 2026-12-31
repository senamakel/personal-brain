-- Replaces notes_ai_private_on of 018, which left out My world: a note there that you made private during an agent's run or a chat was
-- still in what they sent next, and in earlier answers that quote it. They always could read that scope, so there is no switch to ask.
DROP TRIGGER notes_ai_private_on;
CREATE TRIGGER notes_ai_private_on AFTER UPDATE OF ai_private ON notes
  WHEN new.ai_private AND NOT old.ai_private AND (new.scope = 'world' OR EXISTS (SELECT 1 FROM ai_sources WHERE source = new.scope AND allowed)) BEGIN
  UPDATE ai_restrictions SET n = n + 1, at = CAST(unixepoch('subsec') * 1000 AS INTEGER);
END;

-- For the notes there that are private already, since nobody knows which answers quote them: no answer from before now is sent again.
UPDATE ai_restrictions SET n = n + 1, at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE EXISTS (SELECT 1 FROM notes WHERE scope = 'world' AND ai_private);
