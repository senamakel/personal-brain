# Changelog

## 0.0.2 (2026-12-31)

- A Settings page: choose the AI service, a model for each kind of work from a list with prices, and test them. Keys and Notion and Slack tokens can be pasted there
- Settings are kept in `~/.config/superbrain/config.json`, and `.env` still works
- Your own messages have a colour. Under Appearance you can change it, the text size, the colours of the galaxy and whether things move
- `pnpm ingest:notion --token <name>` for several Notion workspaces
- `pnpm worker --once --again <time>` has the agents look at everyone again, for when My world changed. It costs as much as the first time
- Lists, notes and tables scroll on their own while the title and filters of the page stay in place. On a phone the whole page still scrolls
- My world stacks its panels, so a long one leaves no gap below its neighbours
- Fixed: a note of My world that you make private is no longer sent with an earlier answer that quotes it, or during a running agent job
- Fixed: a big import can no longer end the API, and the chat says that the database is busy. An answer that was paid for waits for it
- Fixed: the chat can't suggest a private tag inside a list of tags, and its questions to the database keep columns with the same name
- `addMessages` refuses a time that isn't one and a channel that isn't the person's source
- `/graphql` no longer opens GraphiQL in a browser, because that page loads scripts from another website
- An older Node is named at the start, and an empty `LLM_API_KEY=` or `LLM_BASE_URL=` in `.env` counts as none

## 0.0.1 (2026-12-31)

The first release.

- The galaxy: everyone you know on one map, closer to you the sooner you last talked, with constellations of people who have something in common
- Imports from LinkedIn, Telegram, WhatsApp with groups, iMessage, Gmail, Apple Mail, Slack, Google Chat, contacts, calendar, reminders, calls, Notion, Apple Notes, Google Keep and Google Drive
- Several accounts per app, each with its own imports and progress
- Agents that find introductions, promises and people worth a second look, and a critic that turns down what your messages don't support
- Search by meaning, and a chat that answers from your own data and shows where it found it
- A notice in the dashboard when there is a newer version
- An MCP server for Claude and other assistants, off until you turn it on
- You choose what AI may read, per app and per person. New apps start switched off
- Passwords, keys and card numbers are cut out before anything is stored
