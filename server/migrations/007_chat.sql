-- Conversations with the chat agent.
CREATE TABLE chats (
  id         INTEGER PRIMARY KEY,
  title      TEXT NOT NULL,
  updated_at INTEGER NOT NULL -- ms since 1970
);

-- What a model was paid for an answer. Kept when the conversation is deleted, or the money would vanish.
CREATE TABLE chat_usage (
  id            INTEGER PRIMARY KEY,
  model         TEXT NOT NULL,
  tokens        INTEGER NOT NULL DEFAULT 0,
  cost          REAL NOT NULL DEFAULT 0,    -- in dollars, if the provider reports it
  traced_tokens INTEGER NOT NULL DEFAULT 0, -- the part that is also in Langfuse
  traced_cost   REAL NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE chat_messages (
  id         INTEGER PRIMARY KEY,
  chat_id    INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  parts      TEXT NOT NULL DEFAULT '[]' CHECK (json_type(parts) = 'array'), -- see Part in chat/store.ts
  status     TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('running', 'done', 'stopped', 'failed')),
  note       TEXT,                         -- what went wrong, or which limit was reached
  usage_id   INTEGER REFERENCES chat_usage(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX chat_messages_chat ON chat_messages(chat_id, id);

-- Changes the agent proposed. Nothing in "args" is written anywhere until you confirm that row.
CREATE TABLE chat_changes (
  id         INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('add_note', 'tag_people', 'set_insight_status')),
  args       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'declined', 'failed')),
  note       TEXT -- why it failed
);
CREATE INDEX chat_changes_message ON chat_changes(message_id);
