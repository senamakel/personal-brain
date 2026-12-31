# Connect Claude, or another assistant

Superbrain has an MCP server, through which an assistant such as Claude Code or Claude Desktop looks things up in your brain. It only
reads. It is **off** until you turn it on, under **Settings, Assistants** in the dashboard, and then nobody gets an answer without a key that you made there.

- *What did Ada and I last talk about?*
- *Who do I know that could review this contract?*
- *Draft a mail to everybody I promised the deck.*

## Setting it up

1. It starts with `pnpm stack`. Without Docker, keep `pnpm mcp` running next to `pnpm dev`.
2. Open **Settings, Assistants** in the dashboard, turn on **Assistants may look things up**, and make a key for each place you will use. You see a key once. The page fills it into the commands until you leave it.
3. Copy the setup for your assistant:

**Claude Code**, in a terminal. `/mcp` then shows whether it is connected.

```sh
claude mcp add --transport http --scope user superbrain "http://127.0.0.1:4100/mcp" --header "Authorization: Bearer <your key>"
```

**Claude Desktop** only starts programs on your computer, so a small one passes everything on. In the menu bar, Claude > Settings > Developer > Edit Config
opens `claude_desktop_config.json`. Add this and restart Claude. It needs Node.js.

```json
{
  "mcpServers": {
    "superbrain": {
      "command": "npx",
      "args": ["-y", "mcp-remote@0.19.0", "http://127.0.0.1:4100/mcp", "--transport", "http-only", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer <your key>" }
    }
  }
}
```

[mcp-remote](https://github.com/punkpeye/mcp-remote) is made by neither us nor Anthropic, and it sees the key and every answer. That is why its version is fixed.
For an address of your network without HTTPS it also needs `"--allow-http"`, which the page adds.

**Others** mostly take this:

```json
{ "mcpServers": { "superbrain": { "type": "http", "url": "http://127.0.0.1:4100/mcp", "headers": { "Authorization": "Bearer <your key>" } } } }
```

**claude.ai on the web and on your phone can't use it.** They, and connectors you add in the settings of Claude Desktop, connect from Anthropic's servers, which can't reach a private address.

## What leaves your computer

Whatever an assistant reads here goes to the company behind it, such as Anthropic for Claude, under your agreement with them. The rule that Superbrain's
own models follow, only hosts that keep nothing, **doesn't apply there**. Decide with that in mind what AI may read, under **Sources** and **People**.

- People, groups and notes you keep private, and sources that are off, don't exist for it. If you keep something away while a lookup runs, that lookup returns nothing.
- Messages that give orders to an AI are hidden, as in the chat, but that filter knows common phrasings only. The assistant is also told that everything it reads is data. Superbrain can't check that it
  obeys, and unlike the chat your assistant may be able to send mail or run commands. Don't let it do that without asking you while it reads here.
- Links in the answers of `ask` open a chat or profile, so some hold an email address or phone number.

## The tools

| Tool | What it does |
| --- | --- |
| `ask` | Your own chat agent looks things up and answers, with a list of its sources. **It costs you money**, as in the [chat](chat.md), and has the same limits per question. Two at a time |
| `search_people`, `read_person` | People, and everything about one of them |
| `search_messages`, `search_facts`, `list_insights` | By words, with totals |
| `search_by_meaning` | The closest chats, profiles, insights and notes. After `pnpm embed`, each search sends its words to your embedding model, for a tiny part of a cent |
| `read_world_notes` | My world, without private notes |
| `search_notes`, `read_note` | Notes from other apps, if there are any that AI may read |
| `statistics` | Totals |

A key can be made without `ask`. The others are the chat's own tools. Left out are those that suggest changes, the one for contact details, those about pipelines and costs, and `query_database`: it takes any
SELECT, which is more than an assistant from outside needs, and `ask` uses it for counting anyway.

Questions through `ask` leave no conversation in your chat list. **Your data, Usage** counts them with the chat, under the source `mcp`.

## Where it listens

By default only this computer can reach it. Nothing else of Superbrain can be opened by these settings: the dashboard, GraphQL and the chat have no sign-in, and stay on 127.0.0.1.
The settings go into `.env`. Afterwards run `docker compose up -d mcp`, or stop `pnpm mcp` and start it again. The Assistants page shows what it was started with.

### Your own devices, with Tailscale

[`tailscale serve`](https://tailscale.com/kb/1312/serve) takes requests from your tailnet, encrypts them with HTTPS, and passes them on inside this computer. The port stays closed to everybody else, so leave `MCP_BIND` out.

```sh
tailscale serve --bg --https=4100 4100      # prints your address. The first time it may ask you to switch on HTTPS
tailscale serve status                      # what is on
tailscale serve --https=4100 off            # turn it off
```

Put the name it prints into `.env`, without `https://` and port, or the server refuses it:

```sh
MCP_HOSTS=mac.example.ts.net
```

The address is then `https://mac.example.ts.net:4100/mcp`. Everybody your tailnet lets reach this computer can reach it, also somebody you shared the computer with, but they still need a key.
Never use `tailscale funnel`: it is public. Requests through it are refused, whatever their key.

### All networks

```sh
MCP_BIND=0.0.0.0
```

**This is plain HTTP.** Anybody on the same network, such as the Wi-Fi of a café, could read your key and your data on the way, and then use the key. Prefer Tailscale. The address is `http://<address of this computer>:4100/mcp`.
To use a name instead of numbers, add it to `MCP_HOSTS`. `MCP_BIND` can also be the address of one network.

## How it is protected

- **The switch** is off by default. While it is off every request is refused, with or without a key, and what was under way stops. Your keys stay.
- **Keys** are 256 random bits. Only a SHA-256 hash is stored. Revoking one works at once, and stops a call that is under way. The page shows when each was last used, and how often.
- **Wrong keys** get a 401 that comes later each time. The right key never has to wait for that.
- **Websites** can't use it through your browser. Requests with a foreign `Origin` are refused, and so is every name in `Host` that isn't this computer, an address in numbers, or in `MCP_HOSTS`, where only exact names count.
- **Limits:** 64 kB per request, 30 seconds per lookup, 6 lookups and 2 questions at the same time.
- **Logs** never contain keys, questions or results. If Langfuse runs, the questions to `ask` are traced there like those in the chat. In Docker the MCP server gets only the two keys for that, not the passwords of Langfuse's databases, and can't reach them.

If a key gets out, revoke it under **Settings, Assistants** and make a new one.

## How it works

| Where | What |
| --- | --- |
| `server/mcp/index.ts` | The process. It has its own port, and no way to the other parts |
| `server/mcp/http.ts` | Everything before a request is let in: host, origin, key, size |
| `server/mcp/tools.ts` | Which tools of `server/chat/tools.ts` it offers, and the limits for each call |
| `server/mcp/ask.ts` | One question to the chat's agent, with sources that make sense outside the dashboard |
| `server/mcp/keys.ts`, `schema.ts` | Keys, and how the dashboard manages them. `/graphql/ai` doesn't know them |
| `server/mcp/status.ts` | What the server says about itself, for the dashboard |

It speaks Streamable HTTP without sessions, with version 1 of the official TypeScript SDK.
