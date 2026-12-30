-- Whether the MCP server answers at all, set on the MCP page. Without a row it is off.
CREATE TABLE mcp_switch (
  id    INTEGER PRIMARY KEY CHECK (id = 1),
  is_on INTEGER NOT NULL CHECK (is_on IN (0, 1))
);
