-- The part of tokens and cost that is also in Langfuse, so the Usage page never counts a job twice.
ALTER TABLE jobs ADD COLUMN traced_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN traced_cost REAL NOT NULL DEFAULT 0;
