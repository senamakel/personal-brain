# Changelog

## Unreleased

- The dashboard is now on http://localhost:5555 instead of 5173, which many other programs use. In Docker, `WEB_PORT` in `.env` still changes it
- `pnpm daily --install` brings in what is new from the apps on your Mac and Slack every day, by itself. Your AI reads it only if you add `--ai`
- Better opportunities: two people can be introduced even if you know them from different apps, and a reply, meeting or call in another app counts before you are told to follow up. Sales pitches and old offers no longer make a match
- Fixed: one failed question to the database in the chat no longer ends the whole server
- Fixed: what a service writes in automatic mail is no longer taken for the job or company of a person. Such facts from before are removed at the next import
- Usage, under Your data, takes the place of Cost and shows everything your AI did: each helper, each model on the internet or on this computer, how much, how long and what it cost, what was used the most, what went wrong, and every single request. It works without Langfuse and Docker, and keeps only numbers. Counting begins with this version. Earlier requests are copied from Langfuse once, if you had it running, and the rest is one total
- Docs of the whole app in plain words, in the app under Docs and in [docs/app](docs/app/README.md). You can search them, and the question mark at the top opens the chapter about the page you are on
- Everything is easier to understand. Each page says in one sentence how things are and what comes next, and what only experts need is folded away
- Settings asks one question, where your AI should run, and leads you through it step by step. How the app looks has a tab of its own, and the keys for Notion and Slack are now under Sources
- What needs the terminal comes as a sentence you can paste into your coding agent, with the command below it
- Progress shows what comes next over all apps
- A new design, made around what people come to do. See [Design](docs/design.md)
- The dashboard opens on Today: what is worth doing, with a button to write to the person, what people told you, who is drifting away, and your goals
- Nine places in the menu instead of twelve pages, with tabs. On a phone the main ones are at the bottom. All links from before still work
- A person opens with how long ago you talked, what they need and what you said. Tags and the AI switch come last, and the top always says whether AI may read them
- The galaxy is now Map, below My world in the menu
- Three themes under Settings, Appearance: Warm graphite, Black and Plum
- An empty brain says what to do next, step by step
- Fixed: a note of My world that you make private is no longer sent with an earlier answer that quotes it, or during a running agent job
- Fixed: a big import can no longer end the API, and the chat says that the database is busy. An answer that was paid for waits for it
- Fixed: the chat can't suggest a private tag inside a list of tags, and its questions to the database keep columns with the same name
- Fixed: a few messages that the AI service refuses no longer keep all others from being read
- Fixed: a mail with a very long row of spaces or brackets no longer holds up an import
- `addMessages` refuses a time that isn't one and a channel that isn't the person's source
- `/graphql` no longer opens GraphiQL in a browser, because that page loads scripts from another website
- An older Node is named at the start, and an empty `LLM_API_KEY=` or `LLM_BASE_URL=` in `.env` counts as none

## 0.0.2 (2026-12-31)

- A Settings page: choose the AI service, a model for each kind of work from a list with prices, and test them. Keys and Notion and Slack tokens can be pasted there
- Settings are kept in `~/.config/superbrain/config.json`, and `.env` still works
- Your own messages have a colour. Under Appearance you can change it, the text size, the colours of the galaxy and whether things move
- `pnpm ingest:notion --token <name>` for several Notion workspaces
- `pnpm worker --once --again <time>` has the agents look at everyone again, for when My world changed. It costs as much as the first time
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
