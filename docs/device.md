# Data on this Mac

`pnpm ingest:device` reads apps on your Mac and writes a private file that `pnpm ingest` imports. It runs on the Mac
itself, not in Docker, which can't see these folders. It uses no network and never opens your brain's database.

```sh
pnpm ingest:device --list                         # what is there, and can it be read
pnpm ingest:device contacts whatsapp --dry-run    # only count, write nothing
pnpm ingest:device contacts whatsapp              # write data/device/contacts.jsonl and whatsapp.jsonl
docker compose run --rm ingest data/device/contacts.jsonl --no-llm   # without Docker: pnpm ingest ... --no-llm
pnpm ingest:device --clean                        # delete the exported files
```

Everything it prints is a count, a date range or a size, never a name or a text. `--no-llm` imports without sending
anything to a model. A source that is new stays off for AI until you [switch it on](guide.md#keep-people-and-sources-away-from-ai) under **Sources**,
where you see how many messages and tokens that is. After that, `pnpm ingest` and `pnpm embed` send its cleaned messages.

## Permission

macOS protects these folders. Switch on **System Settings > Privacy & Security > Full Disk Access** for your terminal app,
quit it completely and open it again. A running tmux server keeps the old permissions, so use a new window outside tmux.
You can switch it off again after the export.

## What is read

| Source | From (in `~/Library`) | Imported | Left out |
| --- | --- | --- | --- |
| `contacts` | `Application Support/AddressBook` and its `Sources` | name, company, role, phone numbers, emails | your own card, postal addresses, birthdays, notes, photos, relatives, links, groups |
| `whatsapp` | `Group Containers/group.net.whatsapp.WhatsApp.shared`: `ChatStorage`, `ContactsV2`, `LID`, `Biz/Biz` | text and captions in direct chats, and in groups what you and people you know wrote | media, calls, reactions, deleted messages, channels, status, bots, hidden chats |
| `imessage` | `Messages/chat.db` | text in direct chats | companies and short numbers, spam, unknown numbers you never answered, reactions, deleted messages |
| `apple-mail` | `Mail`: the index and the mails | text of mails with people, see [Mail](google.md) | newsletters, notifications, spam, trash, attached files, what is in your Gmail export |
| `apple-notes` | `Group Containers/group.com.apple.notes/NoteStore.sqlite` | text of your own notes | locked and deleted notes, notes shared with others, attachments, drawings, tables |
| `calendar` | `Group Containers/group.com.apple.calendar/Calendar.sqlitedb` | title, time and guests of meetings | places, links, passcodes, descriptions; events without guests, that you declined or that were cancelled; subscribed, holiday and birthday calendars; other people's meetings in calendars they share with you |
| `reminders` | `Group Containers/group.com.apple.reminders/Container_v1/Stores` | title, text and due day of open reminders | finished ones (`--completed` adds them), deleted ones, shared lists, attachments |
| `calls` | `Application Support/CallHistoryDB/CallHistory.storedata` | time, length and direction of calls with people you know | other numbers, which are only counted; hidden numbers, calls with several people |
| `notion` | `Application Support/Notion/notion.db` | pages you wrote in, with the properties of database rows | see [Notion](notion.md), which also gets what the app doesn't have |

Birthdays stay out because the only place for them, a person's properties, is sent to models.
None of these databases is encrypted, so no key is needed.

**Telegram** can only be found, not read. The Mac app encrypts its database with a key that is itself locked with one in the
Keychain, and macOS gives that one only to Telegram's own programs, without a question you could say yes to. Export from
Telegram Desktop as JSON instead (see the [guide](guide.md)). The ids are the ones Telegram uses, so exports don't add duplicates.

**Slack** has its own command, `pnpm ingest:slack`, because its app keeps nearly nothing on this Mac: see [Slack](slack.md).

`--list` also shows if iCloud Drive, LINE and Signal are there. They are not imported.

## Options

- `--choose` writes `data/device/whatsapp-chats.txt`, with the names of your chats. Put a `-` in front of the ones to leave out.
  Every later export respects it, and new chats are included. It doesn't remove what is already in the brain.
- `--since 2025-01-01` leaves out older messages, meetings and calls, and notes not changed since. A repeating meeting counts by its latest or next time.
- `--completed` also exports finished reminders.
- `--shared` and `--people` are for [Notion](notion.md).
- `--groups known` is the default for WhatsApp: see [Groups](#groups). `none` leaves groups out, `all` takes every member of every group,
  and a number takes every member of groups up to that size. For Messages the default is `none`. A smaller choice later doesn't remove what is already in the brain.
- `--country DE` is for phone numbers written without a country code. Without it they are not used, because the same
  number can exist in two countries.

## Every day

```sh
pnpm daily                            # now: export, import and delete the files, for every source imported before
pnpm daily --install --at 09:00       # every day, with launchd. Add the options you want, such as --wide or --ai
pnpm daily --status
pnpm daily --uninstall
```

It needs a running Superbrain, in Docker or not, and writes totals to `data/daily.log`. Nothing goes to a model without `--ai`, which then runs `pnpm ingest` and
`pnpm embed` and costs money. The agents never run by themselves. Use `--wide` if you exported mail with it. `--country` can't be given: if you need it, keep exporting contacts by hand.
Notion comes from its app on this Mac, without the API.

launchd doesn't have the permission of your terminal, so Full Disk Access is needed for the `node` that `--install` names. That holds for every script run with this Node.

## Who becomes a person

Everyone you have a direct chat with, everyone in your contacts, and people from your contacts who write in a group with you.
A group of 500 is not 500 people you know, so the others in it don't become people.

Each source stays a scope of its own, and nobody is merged across sources. If a chat has exactly the same phone number or email as one
contact, the chat gets that contact's name, company and role. If only the full name is the same, both stay as they are and the pair is written to
`data/device/<source>-maybe-same.json` for you to look at.

## Whose data it is

Apple Mail and Notion can have several [accounts](guide.md#several-accounts-of-the-same-source), and the export tells them apart. WhatsApp's messages mostly have your number. Everything else exists once on a Mac.
To add WhatsApp from another Mac, export it there and import the file with `--account` and that number.

## Names

The first of these that has a name wins, and the brain remembers which it was (`Person.nameSource`):

1. a name you typed in the dashboard (`user`). No import changes it.
2. your contacts (`contacts`), then the names WhatsApp has from your phone (`whatsapp-contacts`)
3. the name a business gave itself in WhatsApp (`business`)
4. the name people gave themselves (`profile`)
5. a contact card with that number that somebody sent you (`card`)

Messages has no names of its own. It gets them from your contacts, or from WhatsApp for exactly the same number, but not from cards.

Somebody without any name is "Unknown" and a short code (`none`), because names go to models and phone numbers must not. The dashboard shows
you the number instead (`Person.displayName`). The number itself is a `phone` fact. In WhatsApp messages, a mention of a number becomes `@` and the name, `@me` or `@someone`.

## Groups

A group message is stored with its group and whoever wrote it. It isn't addressed to you, so it never counts as a message with that person, as last
contact or as having written to them, and the follow-up agent never sees it. Your own messages are there for context where people you know write too.
The fact extractor, the matchmaker, the chat and the search documents do read them, always marked as from a group.

The **Groups** page lists them with their number of members. Tag a group `#private` and no model reads it any more; facts found in it before
are hidden from them too.

## Meetings and calls

They are not messages, so they are in a table of their own (`events`, explained in `server/migrations/011_events.sql`). Import them last:
they are linked to whoever is in the brain with **exactly** the same email address or phone number, in every source. If two people in one
source have it, neither is linked. After importing another source, import `calendar.jsonl` and `calls.jsonl` again to link its people too.

- **What counts as contact.** A meeting does if you and the other person both accepted (or invited), it has a time, and there are at most
  8 of you. A call does if somebody answered. Everything else is shown with the person, but doesn't change when you were last in contact.
  Invitations with more than 20 guests are kept without them.
- **New people** only come from meetings that count, and only with a name: from the invitation, your contacts or, if you met more than once, their address
  (`ada.example@…` becomes "Ada Example"). The rest are only counted. A call never adds anybody.
- **Repeating meetings** are stored once, with their latest and next time. The next one counts once its time has come. A date that was moved is an event of its own.
- **Last contact**, the order of the people list and the distance in the galaxy use the latest message, meeting or call. "People I've written to", and what
  decides whether an agent looks at somebody, are still only about messages. Importing meetings starts no agent.
- A coming meeting that was called off disappears with the next import. Past ones stay.

## Notes and reminders in the dashboard

They have a page that My world and Sources link to. Nothing of them is among your goals and tasks unless you copy it there.
The copy is private, unless you choose to let the agents read it. A reminder you finish in the app is finished here after the next import, and so is one you delete there. If you open it again in the app, it opens here too, unless you finished it here.

## Running it again

Every export is complete, and importing it adds only what is new. Edited messages and notes replace the old text; what was found in
an old message is forgotten and it is read again. Better names replace worse ones, never the other way round. If WhatsApp shows that an id
and a phone number are the same person, the two become one, with the messages, facts, tags, notes and insights of both. What you delete in an app stays in the brain. A phone number or address that
is no longer on somebody's card in Contacts is no longer theirs here either. A chat you left out with `--choose` stays out when WhatsApp gives it another id. WhatsApp's ids can change if you
sign out and in again on this Mac.

## What never reaches a model

- **What you switched off.** Notes, reminders, meetings and calls follow the switch of their source like everything else, and start off. See [Keep people and sources away from AI](guide.md#keep-people-and-sources-away-from-ai).
- **Private notes and reminders**: those tagged `#private` in the app or with it in their text, and those you keep away from AI on the **Notes** page. A tag you take off in the app is gone here after the next import.
  A note or reminder that you lock or share after it came in stays as it was, but no model reads it any more, until it is open again and you import again.
  If a version of the app stores its tags in a way this command doesn't know, new notes stay private and the command says so.
- **Titles of private meetings.** If Calendar is on, a model that looks somebody up sees the dates and titles of your latest meetings with them. Of an event you marked private in your calendar it only gets the date.
- **One-time codes and automatic bank messages** are not exported. If they come in through another source, cleaning leaves them empty for everything that
  feeds a model. This knows common wordings in several languages and will miss some.
- **Phone numbers and emails** are facts of kinds that the agents and documents skip. A message in which somebody writes a number is still a message.

## How the originals stay untouched

The apps' files are only copied, never opened as a database: no lock, no write, whatever the app is doing. The copy goes to a new folder in
`data/device/` that only you can open, is made again if the app wrote in the middle, and is deleted when the command ends. If a crash leaves
one behind, the next run deletes it. If an app update changes its tables, the command stops and says so rather than import nonsense.
