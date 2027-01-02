# Your apps

The page **Sources**, under **Your data**, lists the apps you brought in. Superbrain calls each of them a source.

## What a card tells you

- How many people and messages came from the app, and from when to when.
- When you last imported it.
- **My AI may read this**: the switch, what there is to read, and roughly what it costs. New apps begin switched off. See [Privacy](privacy.md).
- **Details**: the numbers, your accounts, and every import so far.

## Add an app

Click its name under **Add an app**. You get a sentence for your coding agent. If you prefer to do it yourself, the command is right below it.

| App | How it comes in |
| --- | --- |
| WhatsApp, Messages, Contacts, Apple Mail, Apple Notes, Calendar, Reminders, Calls | Read directly on your Mac. You have to allow it once, see below. [More](../device.md) |
| Gmail, Google Contacts, Google Chat, Google Keep, Google Drive | You ask Google for a copy of your data, called Takeout, and Superbrain reads it. [More](../google.md) |
| LinkedIn | In LinkedIn: Settings, Data privacy, **Get a copy of your data** |
| Telegram | In the program Telegram Desktop: Settings, Advanced, **Export Telegram data**, in the format JSON |
| Slack | You make a small key in Slack that can only read. [More](../slack.md) |
| Notion | You make a small key in Notion that can only read. [More](../notion.md) |

### Allow it on a Mac

Apple protects these apps, so your Mac refuses at first. Open **System Settings**, **Privacy & Security**, **Full Disk Access**, and switch on the program in which the commands run, such as Terminal. Quit that program completely and open it again. You can switch it off after the import.

### Keys for Notion and Slack

Both only let Superbrain in with a key that you make there. Paste it under **Keys for Notion and Slack**, at the end of the page. It stays on this computer and is only sent to the app it is for.

### A good order

Bring in people and chats first, and the calendar and calls last. Meetings are matched with people who are already there.

## Bring in what is new

Import the app again whenever you like: only what is new is added, and nothing is there twice. What you delete in an app stays in Superbrain.

### Every day, by itself

On a Mac, Superbrain can do this every day for the apps it reads directly, and for Slack. Tell your coding agent:

```
Set up the daily import of Superbrain with pnpm daily --install. Ask me whether my AI should also read what is new, because that costs money.
```

It only takes apps you imported before. Superbrain has to be running at that time. If the Mac sleeps, it happens when it wakes up, and if something goes wrong, you get a notification. Allow **Full Disk Access** for the program that the command names, as described above. Every program that runs with it can then read those apps too.

What comes from Google, LinkedIn and Telegram still needs a new file from you.

## Several accounts

Two Gmail addresses or three Telegram accounts are no problem. Import each like the first. If Superbrain can't tell whose a file is, it stops and asks.

If a card asks whose an account is, type your address or number once. It is needed to recognise the account next time, and no AI gets to see it.

## What is left out

- Pictures, videos, voice messages and attached files.
- Newsletters, notifications and spam in your mail.
- Passwords, keys, PINs, card numbers and sign-in links. They are replaced with `[secret]` before anything is stored. It recognises the usual forms, not every one.
- Members of big groups you don't know.
