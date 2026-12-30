-- For a reply in a thread: when the message that started it was sent. Replies are read right after what they answer.
ALTER TABLE messages ADD COLUMN thread_at TEXT;
