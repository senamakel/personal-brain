# How Superbrain works

This is the path of a message from one of your apps to a find on your dashboard. The [technical guide](guide.md) has the settings, and [Getting started](getting-started.md) the commands.

```mermaid
flowchart LR
  A[Your apps and exports] --> B[Clean]
  B --> C[Extract facts]
  C --> D[Matchmaker]
  C --> E[Follow-up]
  D --> F{Critic}
  E --> F
  F -->|backed by your messages| G[Insights]
  F -->|not good enough| H[Rejected]
```

## From a message to a find

1. **Import.** Your apps and exports are read on your computer into one SQLite file. Passwords, API keys, private keys, wallet recovery phrases and card numbers are cut out before anything is stored.
2. **Clean.** Plain code strips markup, code and signatures, so that a model later reads only what somebody wrote.
3. **Extract.** A small, cheap model picks out roles, needs, offers and plans. Each one stays tied to the message it came from.
4. **Match.** The matchmaker looks for two people who should meet, also if you know them from different apps.
5. **Follow up.** Another agent looks for loose ends, such as promises, and takes a second look at people you never answered. Both check what you wrote with the same person in your other apps.
6. **Doubt.** A critic rereads the evidence and turns down what it doesn't support. Only what passes becomes an insight.

Tell the agents what you are working on under **My world**. They use it to judge what is worth your time, never as evidence.

## What is worth more

Needs, offers and plans lose weight as they get older, and gain some if you wrote a lot with the person. Old ones are marked, and you can hide them. Nothing is deleted.

## Search and chat

`pnpm embed` makes chats, profiles and notes searchable by meaning, so "somebody who fixes boats" also finds a shipyard. The [chat](chat.md) uses that and the ordinary
search, links the people and messages behind each answer, and can suggest changes, which you confirm or not.

## What a model gets to see

- Only cleaned text, and only from sources and people you left on. New sources are off. [How to choose](guide.md#keep-people-and-sources-away-from-ai)
- On OpenRouter, only hosts that don't keep requests or train on them. With a local model nothing leaves your computer.
- Never a note tagged `#private`, or the title of a meeting that is marked private in your calendar.

Every model call is counted in your database, without its texts. The Usage page, under **Your data**, shows them by model, agent, app and more. The Docker setup adds a private [Langfuse](https://langfuse.com) on your computer, which keeps the texts too.

## Where things are

| Part | What it is |
| --- | --- |
| `server/` | Node.js, one SQLite database, and a GraphQL API on localhost |
| `server/ingest/`, `device/`, `google/`, `notion/`, `slack/` | The importers |
| `server/agents/` | The matchmaker, the follow-up agent and the critic |
| `server/chat/` | The chat |
| `server/mcp/` | The [MCP server](mcp.md), for Claude and other assistants |
| `server/settings.ts` | What you choose on the Settings page, kept in `~/.config/superbrain` |
| `src/` | The dashboard: React, and three.js for the galaxy |

## With your own agent

Everything is available over GraphQL at `http://localhost:4000/graphql`. Open the repository in a coding agent, and [AGENTS.md](../AGENTS.md) tells it how to search your
network and write back what it finds.
