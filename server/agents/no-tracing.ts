/**
 * LangChain uploads every prompt to LangSmith if the right variables happen to be set in your
 * shell. These are private chats, so remove them all. Deleting matters: LangChain treats
 * even LANGCHAIN_TRACING=false as on.
 */
export function disableTracing(env = process.env) {
  for (const name of Object.keys(env)) if (/^LANG(?:SMITH|CHAIN|GRAPH)_/.test(name)) delete env[name]
}

// Runs on import, so importing this first covers anything LangChain reads while loading.
disableTracing()
