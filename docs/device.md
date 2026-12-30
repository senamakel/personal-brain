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
anything to a model. A later `pnpm ingest` or `pnpm embed` without it does send cleaned messages, so look at the dry run first:
it says how many and how many tokens.

## Permission

macOS protects these folders. Switch on **System Settings > Privacy & Security > Full Disk Access** for your terminal app,
quit it completely and open it again. A running tmux server keeps the old permissions, so use a new window outside tmux.
You can switch it off again after the export.

## What is read

| Source | From (in `~/Library`) | Imported | Left out |
| --- | --- | --- | --- |
| `contacts` | `Application Support/AddressBook` and its `Sources` | name, company, role, phone numbers, emails | your own card, postal addresses, birthdays, notes, photos, relatives, links, groups |
| `whatsapp` | `Group Containers/group.net.whatsapp.WhatsApp.shared`: `ChatStorage`, `ContactsV2`, `LID` | text and captions in direct chats | media, calls, reactions, deleted messages, channels, status, bots, hidden chats |
| `imessage` | `Messages/chat.db` | text in direct chats | companies and short numbers, spam, unknown numbers you never answered, reactions, deleted messages |
| `apple-mail` | `Mail`: the index and the mails | text of mails with people, see [Mail](google.md) | newsletters, notifications, spam, trash, attached files, what is in your Gmail export |
| `apple-notes` | `Group Containers/group.com.apple.notes/NoteStore.sqlite` | text of your own notes | locked and deleted notes, notes shared with others, attachments, drawings, tables |

Birthdays stay out because the only place for them, a person's properties, is sent to models.
None of these databases is encrypted, so no key is needed.

**Telegram** can only be found, not read. The Mac app encrypts its database with a key that is itself locked with one in the
Keychain, and macOS gives that one only to Telegram's own programs, without a question you could say yes to. Export from
Telegram Desktop as JSON instead (see the [guide](guide.md)). The ids are the ones Telegram uses, so exports don't add duplicates.

`--list` also counts Calendar, Reminders and Calls and shows if iCloud Drive, LINE and Signal are there. They are not imported.

## Options

- `--choose` writes `data/device/whatsapp-chats.txt`, with the names of your chats. Put a `-` in front of the ones to leave out.
  Every later export respects it, and new chats are included. It doesn't remove what is already in the brain.
- `--since 2025-01-01` leaves out older messages, and notes not changed since.
- `--groups` adds what people you know wrote in groups.
- `--country DE` is for phone numbers written without a country code. Without it they are not used, because the same
  number can exist in two countries.

## Who becomes a person

Everyone you have a direct chat with, and everyone in your contacts. A group of 500 is not 500 people you know, so groups are left
out. With `--groups` you get the messages of people you also have a direct chat with or in your contacts. Your own group
messages stay out, because they are not addressed to one person.

Each source stays a scope of its own, and nobody is merged. If a chat has exactly the same phone number or email as one
contact, the chat gets that contact's name, company and role. If only the full name is the same, both stay as they are and the pair is written to
`data/device/<source>-maybe-same.json` for you to look at. Somebody without a name becomes "Unknown" and a short code, because names go to models
and phone numbers must not. The number itself is a `phone` fact.

## Running it again

Every export is complete, and importing it adds only what is new. Edited messages and notes replace the old text; what was found in
an old message is forgotten and it is read again. What you delete in an app stays in the brain. WhatsApp's ids can change if you
sign out and in again on this Mac.

## What never reaches a model

- **Notes** are tagged `#private` as they are stored, in the scope `apple-notes`. The agents, the search documents and embeddings only use the
  `world` scope, so these notes stay out even if you remove the tag. The dashboard doesn't show their text yet; the `notes(scope: "apple-notes")` query does.
- **One-time codes and automatic bank messages** are not exported. If they come in through another source, cleaning leaves them empty for everything that
  feeds a model. This knows common wordings in several languages and will miss some.
- **Phone numbers and emails** are facts of kinds that the agents and documents skip. A message in which somebody writes a number is still a message.

## How the originals stay untouched

The apps' files are only copied, never opened as a database: no lock, no write, whatever the app is doing. The copy goes to a new folder in
`data/device/` that only you can open, is made again if the app wrote in the middle, and is deleted when the command ends. If a crash leaves
one behind, the next run deletes it. If an app update changes its tables, the command stops and says so rather than import nonsense.
