-- Keys for the MCP server, through which an assistant such as Claude reads what models may see. See docs/mcp.md.
CREATE TABLE mcp_keys (
  id           INTEGER PRIMARY KEY AUTOINCREMENT, -- never used again, or a call under way could go on with another key's number
  name         TEXT NOT NULL,
  hash         BLOB NOT NULL UNIQUE,              -- SHA-256. The key itself is shown once and stored nowhere.
  may_ask      INTEGER NOT NULL DEFAULT 1,        -- whether it may use the tool "ask", which spends money
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT,
  calls        INTEGER NOT NULL DEFAULT 0
);

-- What the MCP server says about itself, for the dashboard. One row while it runs.
CREATE TABLE mcp_status (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  bind    TEXT NOT NULL,
  port    INTEGER NOT NULL,
  hosts   TEXT NOT NULL,   -- a JSON list
  seen_at INTEGER NOT NULL -- ms since 1970
);
