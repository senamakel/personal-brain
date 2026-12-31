-- Every request to a model, for the Usage page. Only numbers and names of models: never what was sent or answered.
CREATE TABLE model_calls (
  id INTEGER PRIMARY KEY,
  -- When it began, in UTC, as 2026-12-31T10:00:00.000Z
  at TEXT NOT NULL,
  -- extract, embed, search, agents or chat
  stage TEXT NOT NULL,
  agent TEXT NOT NULL,
  model TEXT NOT NULL,
  -- local is a model on this computer, remote any other address
  place TEXT NOT NULL CHECK (place IN ('openrouter', 'local', 'remote')),
  source TEXT NOT NULL,
  -- The same for all calls that belong together, such as those for one question
  run TEXT NOT NULL,
  person_id INTEGER REFERENCES people (id) ON DELETE SET NULL,
  -- Messages read, or texts made searchable
  items INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  -- In dollars. Null if nobody said.
  cost REAL,
  ms INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('done', 'failed', 'stopped')),
  -- Why it failed, as one of the reasons in server/usage-log.ts. Not the message of the service, which can repeat what was sent.
  reason TEXT
);
CREATE INDEX model_calls_at ON model_calls (at);
CREATE INDEX model_calls_person ON model_calls (person_id) WHERE person_id IS NOT NULL;

-- What was known when counting began. Only totals, so there is no day or model. Never changes, and nothing in it is in model_calls.
CREATE TABLE usage_before (
  source TEXT PRIMARY KEY,
  jobs INTEGER NOT NULL DEFAULT 0,
  answers INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  -- Read for facts. What that cost was never kept.
  messages INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
INSERT INTO usage_before (source, jobs, tokens, cost)
  SELECT p.source, count(*), sum(j.tokens), sum(j.cost) FROM jobs j JOIN people p ON p.id = j.person_id WHERE j.tokens > 0 GROUP BY 1;
INSERT INTO usage_before (source, answers, tokens, cost)
  SELECT 'chat', count(*), sum(tokens), sum(cost) FROM chat_usage WHERE tokens > 0 HAVING count(*) > 0;
-- Nothing in the demo was read by a model.
INSERT INTO usage_before (source, messages)
  SELECT channel, count(*) FROM messages WHERE extracted_at IS NOT NULL AND EXISTS (SELECT 1 FROM facts WHERE origin NOT IN ('rule', 'demo')) GROUP BY 1
  ON CONFLICT (source) DO UPDATE SET messages = excluded.messages;

-- What a model may see of it: all the numbers, but not whom or which source they are about if you keep that away from AI.
CREATE VIEW ai_model_calls AS SELECT c.id, at, stage, agent, model, place, iif(c.source IN (SELECT source FROM ai_sources WHERE NOT allowed), 'private', c.source) AS source, run,
  (SELECT p.id FROM ai_people p WHERE p.id = c.person_id) AS person_id, items, input_tokens, output_tokens, cost, ms, status, reason FROM model_calls c;
CREATE VIEW ai_usage_before AS SELECT iif(source IN (SELECT source FROM ai_sources WHERE NOT allowed), 'private', source) AS source, jobs, answers, tokens, cost, messages FROM usage_before;
