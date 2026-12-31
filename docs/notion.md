# Notion

Your pages become notes that you can search and read in the dashboard, each with a link that opens it in Notion.
Notion starts switched off for AI: no model reads a page or learns whom it mentions until you [switch it on](guide.md#keep-people-and-sources-away-from-ai) under **Sources**. Then models can read every page in full, except private ones:
those with `#private` in the title or text, with "private" in a property called Tags or Labels, or that you keep away from AI on the **Notes** page. A page that is only for you in Notion, or in a section called Private, is not one of them.

```sh
pnpm ingest:device notion --dry-run    # from the Notion app on this Mac. Only counts, no network
pnpm ingest:device notion              # write data/device/notion.jsonl
pnpm ingest:notion --dry-run           # the same, and downloads what the app doesn't have
pnpm ingest:notion
docker compose run --rm ingest data/device/notion.jsonl --no-llm   # without Docker: pnpm ingest ... --no-llm
pnpm ingest:device --clean             # delete the exported file
```

The app only keeps pages it has shown or downloaded, so some are missing and others are there without all of their text. The dry run says how many.
`pnpm ingest:notion` fills those gaps. It writes everything into one file, so you only need one of the two.

## The API

1. Create an internal integration on [notion.so/profile/integrations](https://www.notion.so/profile/integrations) for your workspace. Under
   **Capabilities**, allow only **Read content** and **Read user information including email addresses**. You need to be an owner of the workspace.
2. Paste its secret in the dashboard, under **Your data, Sources, Keys for Notion and Slack**, or into `.env` as `NOTION_TOKEN=...`. Never paste it in a chat.
3. In Notion, open each page at the top of your sidebar, then **•••** > **Connections**, and add the integration. That includes all pages inside of it.
   It can't see anything else.

One integration is for one workspace. For another one, save its token with a name, import the first file, and run it again with `--token <name>`: each workspace is an [account](guide.md#several-accounts-of-the-same-source) of its own, with its name.

It makes at most three requests a second, at least one for each page and one for each list, toggle or table inside, so a thousand pages take six minutes at the very least.
Pages the app already has complete are not downloaded. `--since 2026-01-01` leaves out those not edited since then. Only `api.notion.com` is contacted, and nothing is changed there.
A page Notion refuses to give is marked as not complete, and the others still come. If Notion can't be reached any more, the command stops early, says how many pages are missing and keeps what it has. Run it again later.
If the app is not on this Mac, add `--me` with the email address you use in Notion, so that it knows which pages are yours.

## What is imported

- **Pages you created, last edited or wrote a line in.** From the API it only knows who created a page and who edited it last. `--shared` adds the pages of others. They are left out
  by default because in a shared workspace they are mostly other people's work, and there are many more of them.
- **Text**: headings, lists, to-dos, toggles, tables, code, quotes, callouts, synced blocks, links and mentions, as Markdown. Rows of a database start with their properties.
- **Meetings** recorded in Notion keep the notes and the summary, without the transcript.
- **Who is mentioned**: a person in your brain with exactly the same email address is linked to the page. If you import other people later, import Notion again to link them too.

Left out: the trash, templates, pages with nothing but a title, comments, and the content of files and pictures. So are databases that a program filled: at least 50
rows, and either nine in ten were made by an integration, or they came in dozens an hour with hardly any text. Formulas and sums only come through the API.

`--people` also adds people from databases that are clearly lists of contacts: at least half of the rows have a name and a valid email address, and hardly any address is there twice.
Only lists you worked on count, and nobody is added whose address is in your brain already. Without it you only see how many there would be. Models only see these people, like the pages, once you switch on Notion on the Sources page.

## Passwords and keys

They are replaced with `[secret]` before anything is written, as in [everything that is imported](guide.md#passwords-and-keys). In Notion often only the name of a column says what
something is, so everything in a column, row, property or line called "Password", "API key" or similar is hidden too, and so are lists of backup codes.
The same goes for what is on a page, in a toggle or below a heading with such a name. Ordinary sentences there stay.
A password in the middle of a text that nobody calls one can't be recognised.

## Importing again

It adds only new pages and updates those that were edited. An older copy never replaces a newer one, and a page with missing text never replaces a complete one.
What only Notion can show leaves a note in the text, and such a page still counts as complete.
What you delete in Notion stays in the brain. The app's database is only copied, and the copy is deleted when the command ends. Sign-in data, cookies and the Keychain are never read.
