# Getting started

The easy way is to let a coding agent do this with you: open [Claude Code](https://claude.com/claude-code) and paste the sentence from the [README](../README.md#get-started). This page is for doing it by hand.

## The demo

You need [Node.js](https://nodejs.org) 26 and [pnpm](https://pnpm.io). This starts a made-up network of 1,850
people. No account, no API key, nothing sent anywhere.

```sh
git clone https://github.com/tinyhumansai/superbrain.git
cd superbrain
pnpm install
pnpm demo      # http://localhost:5174
```

## Your own data

Stop the demo with Ctrl+C, then:

```sh
pnpm dev                        # http://localhost:5173
```

Open **Settings, Your AI** in the dashboard, choose where your AI runs, follow the steps there, and press **Check that it works**. Then, in another terminal:

```sh
pnpm ingest path/to/export      # add --no-llm to import without using a model
pnpm worker --once              # send in the agents
```

Everything on that page can also go into `.env`, see `.env.example`. [What is saved where](guide.md#settings)

## With Docker

Run `pnpm stack` for everything in Docker, with a private [Langfuse](https://langfuse.com) that keeps the text of every
model call. What the models did and cost is under Your data, Usage, with or without Docker.

## Where your data comes from

On a Mac, `pnpm ingest:device` reads WhatsApp, Messages, Contacts, Mail, Calendar, Reminders, calls and Apple Notes directly. [How that works](device.md)

For Gmail, Google Contacts, Google Chat, Google Keep and Google Drive, `pnpm ingest:google` reads a Google Takeout export. [How that works](google.md)

For Notion, `pnpm ingest:notion` reads its Mac app and, with a token of yours, the rest from its API. [How that works](notion.md)

For Slack, `pnpm ingest:slack` uses a token you make for yourself. [How that works](slack.md)

LinkedIn and Telegram give you an export to download. Pass it to `pnpm ingest`. The [guide](guide.md) says where to find each one.

You can add several accounts of the same app: give each import `--account-name Work`, or any name you like. The **Sources** page has the command for each app.

## Next

- [The docs of the app](app/README.md): every page explained, in plain words
- [Technical guide](guide.md): importing, the agents, privacy and costs in detail
- [Chat](chat.md): asking questions
- [MCP](mcp.md): connecting Claude
