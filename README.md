<div align="center">

# Superbrain

**A personal, private, local superbrain that understands your whole life.**

Your chats, mail, meetings and notes, together in one place that only you can open.<br />
It runs on your computer, the code is open, and you decide what the AI gets to read.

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

[Your privacy](#private-from-the-start) · [Open source](#open-so-you-can-check) · [Chat](#ask-it-anything) · [See it](#see-it) · [Get started](#get-started) · [Roadmap](ROADMAP.md)

<br />

<img src="docs/assets/galaxy.webp" alt="A turning spiral galaxy where every star is a person. The logos of LinkedIn, WhatsApp, Gmail, Slack, Telegram, Notion and more go around the middle. Named constellations such as Investors and AI light up one after the other." width="940" />

<sub>Every star is someone you know, and you are the one in the middle. Everybody in these pictures is made up.</sub>

</div>

## Your life is worth understanding, and it's nobody else's business

An AI that knows your whole life could be the most useful thing you own. It could tell you who to call this week, what you promised in June, and which of your
friends is looking for exactly the person you met yesterday.

It would also hold everything you have ever said to anyone. You shouldn't have to hand that to a company to get the help, so Superbrain comes to your data instead.
It is a program on your own computer, and there is no account to make.

## Private from the start

- **It lives with you.** Everything is kept in one file on your computer. We don't run a server for it, so there is nothing for us to see, sell or lose.
- **Nobody else can get in.** The dashboard only answers on your own computer. It can't be opened from your network or the internet.
- **You decide what AI reads.** Every new app starts switched off. You turn on the ones you want, and you can keep any person or note out of it for good.
- **Your secrets are cut out.** Passwords, keys, recovery phrases and card numbers are removed before anything is saved.
- **It only looks.** It never writes to your apps or sends a message for you. The agents suggest, and you decide.
- **It doesn't report home.** There are no analytics. Its one question to the outside is whether GitHub has a newer version, and you can turn that off.

### Where the AI runs

This one is your choice. With a model on your own computer, such as one in [Ollama](https://ollama.com), nothing you import ever leaves it.

If your computer isn't strong enough, you can use a model in the cloud through OpenRouter. The parts the AI has to read are then sent out, but only to providers that
have agreed not to keep them or train on them. Superbrain refuses the others. Going through years of messages this way costs less than $10.

No filter is perfect: a password that looks like an ordinary word can slip through. And the file isn't encrypted by Superbrain, so turn on FileVault or whatever your
computer has for that. [Everything about privacy](docs/how-it-works.md#what-a-model-gets-to-see)

## Open, so you can check

You shouldn't have to take our word for any of this. All of the code is here, under the [GPL-3.0](LICENSE): you can read it, change it and share it, and anyone who passes on
a changed version has to keep it open too.

The promises above are also tested. Hundreds of tests run on every change, and they fail if a part of the server starts talking to somebody it shouldn't, or
if something you marked private could reach a model. A security scan runs alongside them. You can [see the results](https://github.com/tinyhumansai/superbrain/actions).

## Ask it anything

Ask the way you would ask a friend who has read everything you ever wrote, and who can keep a secret.

<img src="docs/assets/chat.webp" alt="The question who to talk to first about a seed round for a climate startup, answered with three people, the reason for each, and links to their messages" />

It looks through your chats, mail, meetings and notes, and answers with names. Each name opens that person, and links lead to the messages behind the answer, so you can
check. A few to start with:

- Who did I promise something and never got back to?
- Which investors have I not talked to for six months?
- Who could help me with a hospital pilot?

You can also [connect it to Claude](docs/mcp.md). That is off until you turn it on, it can only read, and what Claude looks up goes to Anthropic.

## See it

### It finds what you missed

> **90 · Introduce Ada to Bruno**<br />
> Ada is raising in March and Bruno is looking for developer tools companies.

Agents go through your conversations for people who should meet, promises you forgot and messages you should have answered. The number says how much it's worth your time.
A second agent checks every find against the messages and throws out what they don't support. Small models still make mistakes, so expect a few weak ones.

### Know what to do today

<img src="docs/assets/today.webp" alt="Today: three introductions worth making, each with a button to write to the person, next to people who are drifting away and your goals." width="940" />

The dashboard opens with what is worth your time, and a button that takes you to the right chat.

### Everyone you know, on one map

<img src="docs/assets/overview.webp" alt="The map: everyone you know as a galaxy with its constellations, and the logos of your apps around you." width="940" />

The sooner you last talked to someone, the closer they are to you. People with something in common form a constellation. If a star is orange, that
person needs something. Green means they offer something, and pink means they have plans.

### Fly to anyone

<img src="docs/assets/person.webp" alt="A person: how long ago you talked, what they need, the insight about them and the conversation." width="940" />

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

On a Mac, most of the apps on it are read straight from its disk, without signing in anywhere. From LinkedIn, Gmail and Telegram you download your own data and hand over the
file. Only Slack and the full Notion are asked directly, with a key that you make and that stays with you. You can add several accounts of the same app.

## Get started

It takes no programming. Open [Claude Code](https://claude.com/claude-code), or another coding agent, and paste this:

```text
Read https://raw.githubusercontent.com/tinyhumansai/superbrain/main/llms.txt and set up Superbrain with me.
```

It walks you through everything and asks before anything costs money. It is told to look at totals only, never at your messages. If you'd rather look around first, ask it for
the demo with 1,850 made-up people, which needs no key and sends nothing anywhere. You can also [set it up yourself](docs/getting-started.md).

## Read more

- [How it works](docs/how-it-works.md): what happens to a message, from your phone to a find
- [Docs](docs/app/README.md): every page explained in plain words. The app has them too, under Docs
- [Getting started](docs/getting-started.md): the demo and the setup, step by step
- [Guide](docs/guide.md): everything else
- [Roadmap](ROADMAP.md): what is next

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
