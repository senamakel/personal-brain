-- When the calls that Langfuse had from before counting began were copied into model_calls, see server/usage-restore.ts.
-- One row once that is done, so that it happens a single time. What was copied is taken out of usage_before.
CREATE TABLE usage_restored (at TEXT NOT NULL, calls INTEGER NOT NULL);
