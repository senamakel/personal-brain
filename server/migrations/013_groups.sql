-- Group chats. A message in a group is a row in "messages" like any other, with two differences: group_id is
-- set, and person_id is whoever WROTE it, which is you (the 'me' person) for your own. So your message to a
-- group never counts as having written to somebody.
--
-- A group message is not contact with a person and not addressed to you. Anything about contact (last contact,
-- number of messages, unanswered questions, a chat with somebody) has to read the view "direct_messages".
-- Read "messages" only if groups are meant to be in it, and then say which group (see server/groups.ts).
CREATE TABLE groups (
  id          INTEGER PRIMARY KEY,
  source      TEXT NOT NULL,
  external_id TEXT NOT NULL,
  name        TEXT NOT NULL,
  members     INTEGER, -- everyone in it, you included, also those who are nobody's "people" row. NULL if unknown
  props       TEXT NOT NULL DEFAULT '{}' CHECK (json_type(props) = 'object'), -- tagged #private, no model reads it
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (source, external_id)
);

-- Only the members who are in "people".
CREATE TABLE group_members (
  group_id  INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, person_id)
) WITHOUT ROWID;
CREATE INDEX group_members_person ON group_members(person_id);

ALTER TABLE messages ADD COLUMN group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE;
CREATE INDEX messages_group ON messages(group_id, sent_at) WHERE group_id IS NOT NULL;
CREATE VIEW direct_messages AS SELECT * FROM messages WHERE group_id IS NULL;

-- Where a name came from: 'user' (you typed it, so no import changes it), 'contacts', 'whatsapp-contacts',
-- 'business', 'profile' (what they call themselves), 'card', or 'none' if "name" is made up because nobody
-- knows it. NULL for sources that don't say.
ALTER TABLE people ADD COLUMN name_source TEXT;

ALTER TABLE documents ADD COLUMN group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE;
CREATE INDEX documents_group ON documents(group_id);
-- A group that just became private has to leave the search at once. The next build brings back the others.
CREATE TRIGGER groups_au AFTER UPDATE OF name, props ON groups WHEN old.props <> new.props OR old.name <> new.name BEGIN
  DELETE FROM documents WHERE group_id = old.id;
END;
