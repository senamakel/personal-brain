# Changelog

## Unreleased

- A new design, made around what people come to do. See [Design](docs/design.md)
- The dashboard opens on Today: what is worth doing, with a button to write to the person, what people told you, who is drifting away, and your goals
- Seven places in the menu instead of twelve pages, with tabs. On a phone the main ones are at the bottom. All links from before still work
- A person opens with how long ago you talked, what they need and what you said. Tags and the AI switch come last, and the top always says whether AI may read them
- The galaxy is now People, Map
- Three themes under Settings, Appearance: Warm graphite, Black and Plum
- An empty brain says what to do next, step by step
- A Settings page: choose the AI service, a model for each kind of work from a list with prices, and test them. Keys and Notion and Slack tokens can be pasted there
- Settings are kept in `~/.config/superbrain/config.json`, and `.env` still works
- Your own messages have a colour. Under Appearance you can change it, the text size, the colours of the galaxy and whether things move
- `pnpm ingest:notion --token <name>` for several Notion workspaces
- Lists, notes and tables scroll on their own while the title and filters of the page stay in place. On a phone the whole page still scrolls
- My world stacks its panels, so a long one leaves no gap below its neighbours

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
