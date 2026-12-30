# Changelog

## Unreleased

- A Settings page: choose the AI service, a model for each kind of work from a list with prices, and test them. Keys and Notion and Slack tokens can be pasted there
- Settings are kept in `~/.config/superbrain/config.json`, and `.env` still works
- Your own messages have a colour. Under Appearance you can change it, the text size, the colours of the galaxy and whether things move
- `pnpm ingest:notion --token <name>` for several Notion workspaces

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
