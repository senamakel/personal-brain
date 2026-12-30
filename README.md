<div align="center">

# Superbrain

**The person you need is already in your phone. You just never wrote back.**

Superbrain reads your whole life: your chats, your mail, your meetings, the notes you never opened again.<br />
It remembers the deck you promised in June and the old friend who is hiring. Then its agents tell you who to write to today.

It lives on your computer and reads straight off it. Going through years of your life costs less than $10.<br />
Run the AI model at home too, and not a word ever leaves the house.

<img src="docs/assets/logos/linkedin.svg" alt="LinkedIn" title="LinkedIn" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/whatsapp.svg" alt="WhatsApp" title="WhatsApp" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/gmail.svg" alt="Gmail" title="Gmail" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/telegram.svg" alt="Telegram" title="Telegram" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/slack.svg" alt="Slack" title="Slack" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/notion.svg" alt="Notion" title="Notion" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/imessage.svg" alt="iMessage" title="iMessage" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/google-calendar.svg" alt="Google Calendar" title="Google Calendar" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/google-drive.svg" alt="Google Drive" title="Google Drive" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/apple-mail.svg" alt="Apple Mail" title="Apple Mail" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/apple-notes.svg" alt="Apple Notes" title="Apple Notes" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/apple-reminders.svg" alt="Apple Reminders" title="Apple Reminders" width="34" height="34" />&nbsp;&nbsp;
<img src="docs/assets/logos/calls.svg" alt="Calls" title="Calls" width="34" height="34" />&nbsp;&nbsp;

<p align="center">
 <img src="https://img.shields.io/badge/status-early%20beta-orange" alt="Early Beta" />
 <a href="https://github.com/tinyhumansai/superbrain/releases/latest"><img src="https://img.shields.io/github/v/release/tinyhumansai/superbrain?label=latest" alt="Latest Release" /></a>
 <a href="https://github.com/tinyhumansai/superbrain/actions/workflows/ci.yml"><img src="https://github.com/tinyhumansai/superbrain/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
 <a href="https://github.com/tinyhumansai/superbrain/stargazers"><img src="https://img.shields.io/github/stars/tinyhumansai/superbrain?style=flat" alt="GitHub Stars" /></a>
 <a href="./LICENSE"><img src="https://img.shields.io/github/license/tinyhumansai/superbrain" alt="License" /></a>
</p>

[Chat](#chat-with-your-own-data) · [See it](#see-it) · [Get started](#get-started) · [Your privacy](#your-data-stays-yours) · [How it works](docs/how-it-works.md) · [Roadmap](ROADMAP.md)

<br />

<img src="docs/assets/galaxy.webp" alt="A turning spiral galaxy where every star is a person. The logos of LinkedIn, WhatsApp, Gmail, Slack, Telegram, Notion and more go around the middle. Named constellations such as Investors and AI light up one after the other." width="940" />

<sub>Every star is someone you know, and you are the one in the middle. Everybody in these pictures is made up.</sub>

</div>

## You can't remember everyone

The investor you need might be sitting in a LinkedIn message you never answered. An old colleague may be hiring for exactly the job your friend is
looking for. You just can't remember ten years of conversations, and they are scattered over a dozen apps that don't talk to each other.

Superbrain puts them in one place and reads all of it for you. It comes back with a short list like this one:

> **90 · Introduce Ada to Bruno**<br />
> Ada is raising in March and Bruno is looking for developer tools companies.

The number says how much it's worth your time. Under every find are the messages it came from, so you can check before you write to anyone.
It also catches what slipped: the deck you promised in June, or a "sales pitch" from somebody you would have loved to meet.

## Chat with your own data

Ask it the way you would ask a friend who has read everything you ever wrote.

<img src="docs/assets/chat.webp" alt="The question who to talk to first about a seed round for a climate startup, answered with three people, the reason for each, and links to their messages" />

It looks through your chats, mail, meetings and notes, and gives you an answer with names in it. Each name opens that person, and links lead to the messages
behind the answer, so you can check. Then keep going: "Which of them did I talk to most?"

A few to start with:

- Who did I promise something and never got back to?
- Which investors have I not talked to for six months?
- Who could help me with a hospital pilot?

The answer in the picture cost a tenth of a cent. If you already live in Claude, you can [connect your Superbrain to it](docs/mcp.md) and ask from there.

## See it

### Everyone you know, on one map

<img src="docs/assets/overview.webp" alt="The overview: the galaxy with its constellations, the best insights next to it, and messages over time below." width="940" />

The sooner you last talked to someone, the closer they are to you. People with something in common form a constellation. If a star is orange, that
person needs something. Green means they offer something, and pink means they have plans.

### Fly to anyone

<img src="docs/assets/person.webp" alt="The camera has flown to one person. A panel shows what they offer, the insight about them and the conversation." width="940" />

You see what they need and what they offer, next to everything you ever wrote to each other. One click opens their LinkedIn profile or your WhatsApp
chat, and you carry on there.

### Who needs what, right now

<img src="docs/assets/signals.webp" alt="A table of needs, offers and plans, each with the person it came from." width="940" />

This is every need, offer and plan your contacts have mentioned, with the most promising ones on top. Old ones sink, because somebody who was hiring two years ago
probably isn't anymore.

## What it connects to

| | |
| --- | --- |
| Chats | WhatsApp with its groups, iMessage and SMS, Telegram, Slack, Google Chat |
| Mail | Gmail, Apple Mail |
| People | LinkedIn, Google Contacts, the contacts on your Mac and iCloud |
| Your days | Calendar, reminders and calls |
| Your notes | Notion, Apple Notes, Google Keep, Google Drive |

You can add several accounts of the same app, such as a private and a work Gmail. Some apps are read straight from your Mac. For others, such as LinkedIn and Gmail, you download your own data from them first. More are [on the way](ROADMAP.md).

## Get started

It takes no programming. Open [Claude Code](https://claude.com/claude-code), or another coding agent, and paste this:

```text
Read https://raw.githubusercontent.com/tinyhumansai/superbrain/main/llms.txt and set up Superbrain with me.
```

It walks you through everything, up to a dashboard with your own chats in it, and asks before anything costs money. If you'd rather look around first, ask it for
the demo with 1,850 made-up people. You can also [set it up yourself](docs/getting-started.md).

## Your data stays yours

Superbrain is for one person. It runs on your computer and keeps everything in a file there. We don't have a server, so we never see any of it.

The AI does need to read your messages to find anything in them. With the usual setup, those messages go only to providers that promise not to keep them or train on them.
If that is still too much, you can use a model that runs on your own computer, and then they never leave it.

- You choose which apps and which people AI may read. Every new app starts switched off.
- Anything you mark private is never sent to an AI.
- Passwords, keys and card numbers are cut out before anything is saved. The filter is good, but a password that looks like an ordinary word can slip through.
- Nothing that costs money starts by itself.
- Connecting Claude is up to you, and off until you turn it on. What Claude looks up then goes to Anthropic.

Small AI models make mistakes, so expect a few weak finds among the good ones.

## Read more

- [How it works](docs/how-it-works.md): what happens to a message, from your phone to a find
- [Getting started](docs/getting-started.md): the demo and the setup, step by step
- [Guide](docs/guide.md): everything else
- [Roadmap](ROADMAP.md): what is next

Superbrain is free and open source under the [GPL-3.0](LICENSE). Use it, change it and share it. If you pass on a changed version, that one has to stay open too.
If it finds you something good, [give it a star](https://github.com/tinyhumansai/superbrain).

## Contributing

Found something broken, or missing an app you use? [Open an issue](https://github.com/tinyhumansai/superbrain/issues). [AGENTS.md](AGENTS.md) explains the code, to you and to your coding agent. Never put real messages or names into an issue.

## Star history

<p align="center">
 <a href="https://www.star-history.com/#tinyhumansai/superbrain&type=date&legend=top-left">
 <picture>
 <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=tinyhumansai/superbrain&type=date&theme=dark&legend=top-left" />
 <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=tinyhumansai/superbrain&type=date&legend=top-left" />
 <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=tinyhumansai/superbrain&type=date&legend=top-left" />
 </picture>
 </a>
</p>

## Contributors

<a href="https://github.com/tinyhumansai/superbrain/graphs/contributors">
 <img src="https://contrib.rocks/image?repo=tinyhumansai/superbrain" alt="Superbrain contributors" />
</a>

<sub>The logos belong to their owners and only show where your data can come from. None of these companies has anything to do with Superbrain.</sub>
