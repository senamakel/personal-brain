# Mail, and data from Google

Two commands read mail, and both only write a private file that `pnpm ingest` then imports:

- `pnpm ingest:google` reads Gmail, Google Contacts and Google Chat from a [Google Takeout](https://takeout.google.com) export.
- `pnpm ingest:device apple-mail` reads Mail on this Mac, see also [Data on this Mac](device.md).

They run on the Mac itself, not in Docker, use no network and never open your database.

Gmail, Google Contacts, Google Chat and Apple Mail are four sources, and each one starts switched off for AI. No model reads anything of them until you
[switch it on](guide.md#keep-people-and-sources-away-from-ai) under **Sources**. Passwords, keys and card numbers are cut out before anything is written to a file or stored.

## Google Takeout

Choose Mail, Contacts and Google Chat, download all files and leave them as they are in one folder. Mail over 2 GB comes as a separate `.mbox` file.

```sh
pnpm ingest:google path/to/folder --dry-run          # only count, write nothing
pnpm ingest:google path/to/folder                    # write data/device/<source>.jsonl
docker compose run --rm ingest data/device/gmail.jsonl --no-llm   # and the same for google-contacts and google-chat
pnpm ingest:device --clean                           # delete the exported files
```

Name sources to read only those: `pnpm ingest:google path/to/folder gmail`. The zips are read in place and nothing is unpacked to the disk. Everything else in
them (Drive, Photos, Fit, Chrome, Maps, My Activity and so on) is not opened. Takeout has no list of its files, so a missing one can't be noticed: compare with Google's download page.

| Option | |
| --- | --- |
| `--since 2025-01-01` | leaves out older messages |
| `--choose` | writes `data/device/gmail-chats.txt`: put a `-` in front of people to leave out |
| `--answered` | only mail with people you wrote to yourself |
| `--groups known` | also mail to more than ten people, what people you wrote to sent to mailing lists, and Google Chat groups with what people you know wrote there. `all` or a number of members takes more people from chat groups. The default is `none` |
| `--wide` | also shared addresses such as `support@`, mail that only looks automatic, and addresses Google saved by itself |
| `--me me@old.example` | another address of your own. Those you send from are found without it |
| `--country DE` | where phone numbers without a country code are from |

`--since`, `--choose`, `--answered`, `--groups`, `--wide` and `--country` work for `apple-mail` too.

## Which mail is imported

Mail with people. Left out, and counted by reason:

- spam, trash, drafts, calendar invitations, encrypted mail
- newsletters, mailing lists, automatic answers and notifications, by their headers (`List-Unsubscribe`, `List-Id`, `Precedence`, `Auto-Submitted`, `Feedback-ID`) and no-reply addresses
- shared addresses such as `info@`
- if you never wrote to the sender: what Gmail sorted as promotion, update or the like, what mentions unsubscribing, what repeats the same subject or text, and senders who only ever start new conversations
- security codes, passwords, bank and identity details, health

There is no list of companies. A person who only ever wrote through a newsletter tool is missed, and a sales mail typed by hand gets in.

Only what somebody wrote is kept: no quoted replies, forwarded mails, signatures, legal footers or long tracking links. Attached files are only counted. The subject is kept on the mail that starts a conversation.

## Who becomes a person

Whoever you wrote to, and people who wrote to you personally. Being on copy is not enough.

- A mail belongs to who wrote it, also with several people on it. It then says "also to 2 others".
- Yours belongs to the one it is for: the only one, the one you answer, or the only one in To. Otherwise it is left out.
- Your own addresses are those you send from. A group address is never a person, unless it is one of yours.

People are looked up in Google Contacts and the contacts on this Mac by exactly the same address, and get the name from there. If only the full name is the same, the pair is written
to `data/device/<source>-maybe-same.json` and nothing is linked. Every source stays a scope of its own, so somebody can be in several.

## Running it again

Your own addresses are kept in `data/device/my-addresses.txt`, and you can add more there. With both Gmail and Apple Mail, run Google, then Apple Mail, then Google once more:
only then does each know your addresses in the other, and you don't become a contact of yourself.

Every mail has an id made from its Message-ID, so importing again adds only what is new. `pnpm ingest:google` also writes `data/device/gmail-ids.txt`, with nothing but hashes,
and `apple-mail` leaves out what is in it. So do Google first. `--clean` keeps that file.

A mail that is already imported is never changed, also not when a newer version cleans it better.

## Limits

- The rules for sensitive mail know common wordings in a few languages and will miss some. Look at the people with `--choose` before you let a model read anything.
- Google Chat exports have dates in the language of the account, and only English ones can be read.
- Google's contacts file seems to stop at 1,000 entries. Those in a group, which are all that you saved, are still complete.
- Mail only has what it downloaded to this Mac.
