<div align="center">

# Superbrain

**Your network is a galaxy. There is gold hidden in it.**

Superbrain reads the messages you forgot about, maps everyone you know,<br />
and sends small AI agents to find the intros, promises and people worth your time.

[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-ffffff?style=flat-square&labelColor=000000)](LICENSE)
[![Node 24+](https://img.shields.io/badge/node-24%2B-00dc82?style=flat-square&labelColor=000000)](https://nodejs.org)
[![Database: local SQLite](https://img.shields.io/badge/database-local%20SQLite-ffa800?style=flat-square&labelColor=000000)](#your-data-stays-yours)
[![Models: bring your own](https://img.shields.io/badge/models-bring%20your%20own-ff2e63?style=flat-square&labelColor=000000)](docs/guide.md)

[See it](#see-it) · [Try it in a minute](#try-it-in-a-minute) · [How it works](#how-it-works) · [Your data](#your-data-stays-yours) · [Guide](docs/guide.md)

<br />

<img src="docs/assets/galaxy.webp" alt="A turning spiral galaxy where every star is a person. The logos of LinkedIn, WhatsApp, Gmail, Slack, Telegram, Notion and more go around the middle. Named constellations such as Investors and AI light up one after the other." width="940" />

<sub>Every star is someone you know, and you are the one in the middle. Everybody in these pictures is made up.</sub>

</div>

## Let Claude set it up

Open [Claude Code](https://claude.com/claude-code), or another coding agent, and paste this:

```text
Read https://raw.githubusercontent.com/tinyhumansai/superbrain/main/llms.txt and set up Superbrain with me.
```

It goes with you from an empty folder to a dashboard with your own chats in it, and asks before anything costs money.
This is a single-user dashboard: it runs on your computer, for you alone. [Read the instructions](https://raw.githubusercontent.com/tinyhumansai/superbrain/main/llms.txt)
it gets, or do it [by hand](#try-it-in-a-minute).

## Your whole life, in one place, on your computer

WhatsApp, Gmail, iMessage, your calendar, Notion, LinkedIn. You are spread over a dozen apps, and none of them talks to the others.
Superbrain brings them together into one personal superbrain. **Importing happens locally:** it reads the apps on your Mac and the exports you
download, straight into one SQLite file on your computer. No cloud account, and nobody in between.

| Works today | Landing next |
| --- | --- |
| **WhatsApp**, groups included | **Granola** meeting notes |
| **iMessage** and SMS | |
| **Contacts** on your Mac and iCloud | |
| **Gmail**, Google Contacts and Google Chat | |
| **Google Keep** and the documents in **Google Drive** | |
| **Apple Mail** | |
| **Calendar** on your Mac, with the Google calendars synced to it | |
| **Reminders** and **calls** on your Mac | |
| **Apple Notes** | |
| **Notion** | |
| **Slack**, with [a token of your own](docs/slack.md) | |
| **LinkedIn** and **Telegram** exports | |
| Anything you can turn into JSONL | |

Passwords, API keys, private keys and wallet recovery phrases are cut out on the way in, before anything is stored.

## What it finds

You have talked to thousands of people. Somewhere in there:

- somebody **needs** exactly what somebody else you know **offers**
- you **promised** something in June and never sent it
- a message you took for a sales pitch came from a person you **would have loved to meet**

Superbrain goes through all of it, and brings back a short list. Each find is scored and comes with the
messages behind it, so you can check it before you act on it.

> **90 · Introduce Ada to Bruno**<br />
> Ada is raising in March and Bruno is looking for developer tools companies.

## See it

### A map you can read

<img src="docs/assets/overview.webp" alt="The overview: the galaxy with its constellations, the best insights next to it, and messages over time below." width="940" />

The sooner you last talked to someone, the closer they are. People with something in common form a
constellation. Orange needs something, green offers something, pink has plans.

### Fly to anyone

<img src="docs/assets/person.webp" alt="The camera has flown to one person. A panel shows what they offer, the insight about them and the conversation." width="940" />

What they need, what they offer, what the agents found, and every word you exchanged. One click opens their LinkedIn profile, your
WhatsApp chat or your mails, so you can carry on there. Add `#tags` and any
`key: value` you like.

### Every need, offer and plan, in one list

<img src="docs/assets/signals.webp" alt="A table of needs, offers and plans, each with the person it came from." width="940" />

Pulled out of your chats and linked to who said it. People you never wrote to stay hidden until you ask.

### Ask it anything

"Who did I promise something?" "Which investors have I not talked to for six months?" The chat looks it up in your
own data, links the people and messages behind every answer, and lights them up in the galaxy. It can suggest changes,
but nothing is saved until you confirm. [How the chat works](docs/chat.md)

## Try it in a minute

You need [Node.js](https://nodejs.org) 24+ and [pnpm](https://pnpm.io). This starts a made-up network of 1,850
people. No account, no API key, nothing sent anywhere.

```sh
git clone https://github.com/tinyhumansai/superbrain.git
cd superbrain
pnpm install
pnpm demo      # http://localhost:5174
```

Then bring your own:

```sh
cp .env.example .env            # add your OpenRouter key, or point it at a local model
pnpm ingest path/to/export      # add --no-llm to import without using a model
pnpm worker --once              # send in the agents
pnpm dev                        # http://localhost:5173
```

Or run `pnpm stack` for everything in Docker, with a private [Langfuse](https://langfuse.com) that records every
model call and a Usage page that adds up the cost.

You can add several accounts of the same source, such as two Gmail addresses. [How that works](docs/guide.md#several-accounts-of-the-same-source)

On a Mac, `pnpm ingest:device` reads WhatsApp, Messages, Contacts, Mail, Calendar, Reminders, calls and Apple Notes directly. [How that works](docs/device.md)
For Gmail, Google Contacts, Google Chat, Google Keep and Google Drive, `pnpm ingest:google` reads a Google Takeout export. [How that works](docs/google.md)
For Notion, `pnpm ingest:notion` reads its Mac app and, with a token of yours, the rest from its API. [How that works](docs/notion.md)

## How it works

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

1. **Clean.** Plain code strips markup, code, passwords and keys before any model sees a message.
2. **Extract.** A small, cheap model picks out roles, needs, offers and plans, each tied to the message it came from.
3. **Match.** The matchmaker looks for two people who should meet.
4. **Follow up.** Another agent looks for loose ends, and takes a second look at people you never answered.
5. **Doubt.** A critic rereads the evidence and turns down what it doesn't support.

Small models make mistakes, so expect some weak finds among the good ones. Tell the agents what you are working on
under **My world**, and they use it to judge what is worth your time.

## Your data stays yours

- Your messages live in one SQLite file on your computer. The app only listens on localhost. Only the [MCP server](docs/mcp.md), which needs a key, can be opened to a network, if you choose to.
- Cleaned messages do go to a model when you run the AI steps. On OpenRouter, only to hosts that don't keep them or
  train on them. Use a local model and they never leave your computer.
- You decide what AI may read, per source and per person. A new source is off until you switch it on. [How it works](docs/guide.md#keep-people-and-sources-away-from-ai)
- Notes tagged `#private` are never sent to a model, and neither is the title of a meeting marked private in your calendar.
- Nothing that costs money starts by itself.

Passwords, API keys, private keys, wallet recovery phrases and card numbers are cut out before anything is stored. A password that looks like a normal word, and isn't called one, can still slip through.
The [guide](docs/guide.md) has the details.

## Connect Claude to it

Let Claude Code, Claude Desktop or another assistant look things up in your brain over MCP. It can only read, sees nothing you keep away from AI, and
needs a key that you make on the **MCP** page. By default only this computer can reach it. Your other devices can too, through Tailscale. What the assistant
reads goes to the company behind it. [How to set it up](docs/mcp.md)

## Point your own agent at it

Everything is available over GraphQL at `http://localhost:4000/graphql`. Open the repository in a coding agent:
[AGENTS.md](AGENTS.md) tells it how to search your network and write back what it finds.

## License

[GPL-3.0](LICENSE). Use it, change it, share it. If you distribute a modified version, it has to stay open under the
same license.
