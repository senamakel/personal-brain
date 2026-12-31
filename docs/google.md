# Mail, and data from Google

Two commands read mail, and both only write a private file that `pnpm ingest` then imports:

- `pnpm ingest:google` reads Gmail, Google Contacts, Google Chat, Google Keep and Google Drive from a [Google Takeout](https://takeout.google.com) export.
- `pnpm ingest:device apple-mail` reads Mail on this Mac, see also [Data on this Mac](device.md).

They run on the Mac itself, not in Docker, use no network and never open your database.

Gmail, Google Contacts, Google Chat, Google Keep, Google Drive and Apple Mail are six sources, and each one starts switched off for AI. No model reads anything of them until you
[switch it on](guide.md#keep-people-and-sources-away-from-ai) under **Sources**.
Passwords, keys and card numbers are cut out before anything is written to a file or stored.

## Google Takeout

Choose Mail, Contacts, Google Chat, Keep and Drive, download all files and leave them as they are in one folder. Mail over 2 GB comes as a separate `.mbox` file.

```sh
pnpm ingest:google path/to/folder --dry-run          # only count, write nothing
pnpm ingest:google path/to/folder                    # write data/device/<source>.jsonl
docker compose run --rm ingest data/device/gmail.jsonl --no-llm   # and the same for each other file
pnpm ingest:device --clean                           # delete the exported files
```

Name sources to read only those: `pnpm ingest:google path/to/folder gmail`. The zips are read in place and nothing is unpacked to the disk. Everything else in
them is not opened, see [what else is in an export](#what-else-is-in-an-export). Takeout has no list of its files, so a missing one can't be noticed: compare with Google's download page.

| Option | |
| --- | --- |
| `--since 2025-01-01` | leaves out older messages, and notes and documents that were not edited since |
| `--choose` | writes `data/device/gmail-chats.txt`: put a `-` in front of people to leave out |
| `--answered` | only mail with people you wrote to yourself |
| `--groups known` | also mail to more than ten people, what people you wrote to sent to mailing lists, and Google Chat groups with what people you know wrote there. `all` or a number of members takes more people from chat groups. The default is `none` |
| `--wide` | also shared addresses such as `support@`, mail that only looks automatic, and addresses Google saved by itself |
| `--me me@old.example` | another address of your own. Those you send from are found without it, unless Gmail is in a language whose word for "Sent" isn't known |
| `--country DE` | where phone numbers without a country code are from |

`--since`, `--choose`, `--answered`, `--groups`, `--wide` and `--country` work for `apple-mail` too.

## Another Google account

Export it the same way, in a folder of its own, and import the files it writes: they say which account they are from, and importing never mixes the two. Import one account before you export the
next, because the files have the same names. A Takeout without Mail and Google Chat doesn't say whose it is, so add `--account me@example.com` to the import. For what you imported
with an older version, [say once whose it is](guide.md#several-accounts-of-the-same-source). A link to a person or mail opens Gmail in the account it came to, if you are signed in to it in the browser.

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

## Notes and documents

They show up under **Notes** in the dashboard, where you can keep single ones away from AI. Those with `#private` in the title or text stay away by themselves, and so do notes from Keep with a label "private".
The name of a folder in Drive doesn't count, unless it has `#private` in it. Whoever in your brain has exactly an email address that is in one gets linked to it. Nobody is added as a person.

**Google Keep** (`google-keep`): notes and lists with their labels, dates and links, archived ones too. What is in the trash stays out, and so do pictures, drawings and recordings.

**Google Drive** (`google-drive`): the text of files you own, with their folder and the day they were last changed.

| Read | What is kept |
| --- | --- |
| `.docx`, also your Google Docs | headings, paragraphs, lists, links and tables. No comments, footnotes, headers or pictures |
| `.xlsx`, also your Google Sheets, `.csv`, `.tsv` | of each sheet the first 50 rows and 20 columns, up to about 12,000 characters, and how many rows are missing. The first 20 sheets, and how many more there are |
| `.pptx`, also your Google Slides | the text on the first 500 slides, without speaker notes, and how many more there are |
| `.txt`, `.md`, `.html` | the text |

A document of more than 200,000 characters is cut there. Everything else is left out and counted by reason: pictures, video and sound, PDFs (reading them would take a large extra package), archives,
design files, databases and code, and other office formats. If you need one of those, save it as `.docx` or `.xlsx` in Drive first. The same text in two files is stored once, and stays private if one of the two is.

Files that keep passwords or keys are left out whole: those named like one (`.env`, `.pem`, `.kdbx`, "Passwords", "Recovery codes" and so on, or in a folder named like that, so "Password reset plan.docx" stays out
too), and those with hardly anything else in them, such as a table with a column of passwords. In all others, single passwords and keys are replaced with `[secret]`.
What is below a title, heading or line such as "Wifi password", "PIN" or "Backup codes" is hidden too, also in Keep. Ordinary sentences there stay.

The export has no links to the files or notes, so there is nothing to open them with.

## What else is in an export

These are not opened, because there is no text about people or your work in them:

- **Google Meet**: ids and times of calls, without who was in them. Recordings and transcripts are in Drive.
- **Groups**: members and settings of groups you own, no conversations.
- **Saved**: lists of links and places.
- **NotebookLM**: mostly copies of the files you gave it.
- Photos, YouTube, Maps, Fit, Chrome, My Activity, Pay, Wallet, Purchases, Play and the rest.

## Running it again

Your own addresses are kept in `data/device/my-addresses.txt`, and you can add more there. With both Gmail and Apple Mail, run Google, then Apple Mail, then Google once more:
only then does each know your addresses in the other, and you don't become a contact of yourself.

Every mail has an id made from its Message-ID, so importing again adds only what is new. `pnpm ingest:google` also writes `data/device/gmail-ids.txt`, with nothing but hashes and a part for each account,
and `apple-mail` leaves out what is in it. So do Google first. `--clean` keeps that file.

A contact is known by the first address or number. Somebody who only had a name and gets one stays the same person, unless two contacts have that name.

A note from Keep is known by when it was made, and a file from Drive by its folder and name. So importing a newer export updates their text, and what you changed about them here stays. A file you renamed or
moved in Drive comes in a second time, and what you deleted there stays here.

A mail that is already imported stays as it is, with one exception: versions before this one could cut off what somebody wrote after "Thanks!" or a line that sounded like a footer.
Export and import again, and those mails get back what is missing. Only they are read again by a model, and only if you import without `--no-llm`.

## Limits

- Dates of files from Drive have no time zone in the export and can be some hours off.
- In an export in another language, Drive is only found if its folder is called "Drive" or "Google Drive".
- Labels of Gmail are known in about twenty languages. In others no mail counts as sent: add `--me` with your address, and yours is told by that. Drafts and trash can't be told apart there.
  Without `--me` Gmail is left out with a message, and the rest of the export is still read.
- The rules for sensitive mail know common wordings in a few languages and will miss some. Look at the people with `--choose` before you let a model read anything.
- Google Chat exports have dates in the language of the account, and only English ones can be read.
- Google's contacts file seems to stop at 1,000 entries. Those in a group, which are all that you saved, are still complete.
- Mail only has what it downloaded to this Mac.
