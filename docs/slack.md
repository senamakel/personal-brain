# Slack

`pnpm ingest:slack` reads your own Slack: direct chats, and the channels and group chats you wrote in. You make a small Slack app for yourself that can only
read, and the command uses its token. It writes a private file that `pnpm ingest` then imports, never opens your brain's database, and talks to slack.com only.

## Connect

Once for each workspace:

1. `pnpm ingest:slack --manifest` prints a link. Open it, choose the workspace and press **Create**.
2. Press **Install to Workspace** and allow it. The app acts as you and sees what you see. It can't write, and nobody else sees it in a channel.
3. Under **OAuth & Permissions**, copy the **User OAuth Token**, which starts with `xoxp-`.
4. Paste it in the dashboard, under **Your data, Sources, Keys for Notion and Slack**, with any name for the workspace. Or put it into `.env`: `SLACK_TOKEN_WORK=xoxp-...`
5. `pnpm ingest:slack --check`

Only one user of a workspace can be read. Members may install apps unless an owner has switched on app approval, which is usual in companies. Then Slack offers to send a request instead. A free workspace
can have 10 apps. If this is your employer's workspace, ask whether you may keep a copy of it and let a model read it, also if Slack lets you. [Slack's API terms](https://slack.com/terms-of-service/api) restrict bulk exports too.

The [manifest](../server/slack/manifest.json) asks for `channels`, `groups`, `im` and `mpim` with `:read` and `:history`, `users:read` and `users:read.email`. To take the access away again,
delete the app on [api.slack.com/apps](https://api.slack.com/apps).

## Import

```sh
pnpm ingest:slack --dry-run     # read, but only count
pnpm ingest:slack               # write data/device/slack.jsonl
docker compose run --rm ingest data/device/slack.jsonl --no-llm
pnpm ingest:device --clean      # delete the file, and what was kept from Slack
```

Slack starts switched off for AI: no model reads any of it until you [switch it on](guide.md#keep-people-and-sources-away-from-ai) under **Sources**. Before you do, tag channels
that should never be read `#private` on the **Groups** page, and keep people away from AI under **People**.

| Option | |
| --- | --- |
| `--groups known` | the default: channels and group chats in which you wrote something, with what people you know wrote there and your own words in between. People you know are those you have a direct chat with, and your contacts |
| `--groups all` | everybody in every channel you are in |
| `--groups 15` | the default, and everybody in channels with up to 15 people |
| `--groups none` | direct chats only |
| `--since 2025-01-01` | leaves out older messages, and replies to them |
| `--choose` | writes `data/device/slack-chats.txt`: put a `-` in front of chats and channels to leave out. They are then not even read |
| `--fresh` | reads everything again |

The dry run also says what the other choices for `--groups` would bring.

Slack allows an app you made for yourself about 50 requests a minute, with up to 200 messages in each, and every thread takes one more. So the first run takes a while. You can stop it at any
time: what was read is kept in `data/device/slack-cache/`, and the next run goes on from there. Later runs read what is new and the 30 days before that again, and threads with a reply in the last 7 days. Edits and replies to
older messages need `--fresh`. After an update the first run can read everything once more: older versions could miss weeks when `--since` was used after a run without it. What Slack no longer shows is kept.

## What is imported

- **People** have their real name, title and email from their profile. If one of your contacts has exactly the same email, they get the name from there. The same name alone links nobody.
- **Workspaces** stay apart: each is an [account](guide.md#several-accounts-of-the-same-source), and somebody in two of them is two people. Channels are called `#general (Orbit)`.
- **Text** becomes Markdown. Mentions become names, or `@me`, and common emoji codes become emoji.
- **Threads** stay together: whatever a model reads has the replies right after the message they answer.

Left out, and counted by reason: bots, apps and Slackbot, joining and leaving, files, reactions, the texts of link previews, notes to yourself, one-time codes, and messages that are nothing but a password or key.
Inside a message, [passwords and keys](guide.md#privacy) are cut out before anything is written to the disk. So is a password that comes alone right after a message that announces it.
This knows common forms and will miss some.

From channels that are not imported, only who wrote when and how much is kept, never the text.

What you delete in Slack stays in the brain. On a free plan Slack only shows the last 90 days.

## Why not from the Slack app on this Mac

It keeps nearly nothing: a few recent messages for each channel you looked at. The rest is always fetched again. Your sign-in in the app or the browser could fetch it too, but this command never touches that,
and refuses such a token (`xoxc-`, `xoxd-`). A workspace export is for owners and admins, and on most plans has public channels only.
