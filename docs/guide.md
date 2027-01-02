# Technical guide

Every setting, command and rule, for people who are at home in a terminal. The docs for everybody are in [docs/app](app/README.md), and in the dashboard under **Docs**.

## Run it

Needs Node 26 and pnpm.

```sh
pnpm install
pnpm dev    # UI on http://localhost:5555, GraphQL on http://localhost:4000/graphql
pnpm mcp    # lets Claude and others read it, see mcp.md
pnpm demo   # the same with a made-up network, on http://localhost:5174 (separate database)
```

The dashboard opens on **Today**: what is worth doing now, with a button to write to the person, what people told you, and who is drifting away. Why each page is the way it is, is in [Design](design.md).

**Map**, below My world in the menu, shows everyone as a galaxy. The logos around you are your sources: click one to see only its people, or its notes if it has no people.
You are the star in the middle and the sooner you last talked to someone, the closer
they are. People with something in common share an arm, joined as a constellation: click its name to
light it up. Give someone a `topic: Climate` property to put them in a constellation of your own.
Orange people need something, green ones offer something and pink ones have plans. Arcs are introductions
the agents suggest.
Click someone to fly to them.

### Everything in Docker, with Langfuse

```sh
pnpm stack   # the same UI and API, plus a private Langfuse that records every model call
```

This needs Docker Desktop with about 3 GB of free memory, and downloads about 4 GB the first time. It creates
`.env.langfuse.local` with random passwords, builds the image, and waits until everything is healthy. From then on
`docker compose up` works too. Edits to `server/` and `src/` still reload by themselves; run `pnpm stack` again after
changing `package.json` or `vite.config.ts`.

```sh
docker compose run --rm ingest data/path/to/export   # exports have to be in data/
docker compose run --rm worker --once                # both take the options described below
docker compose logs -f api web
docker compose stop
```

Langfuse is on http://localhost:3300. Sign in as `me@brain.local` with the password in `.env.langfuse.local`.
`pnpm stack` also writes `.env.langfuse-mcp.local`, with only the keys the MCP server needs to record its calls. After updating from an older version, run it once:
until then `docker compose up` works, but questions to `ask` over MCP are not recorded.
`docker compose down -v` deletes its traces, and never touches `data/`. If a port is taken, set `WEB_PORT`, `API_PORT` or
`LANGFUSE_PORT` in `.env`.

**Use your database from one side at a time.** Both setups use `data/brain.db`, and SQLite's locks don't work between
macOS and Docker, so opening it from both at once can corrupt it. The app refuses to: whichever starts second
stops with a message. Other programs don't know about this, so don't open the file with `sqlite3` or a database viewer
while Docker is running. To switch:

```sh
# to Docker: stop "pnpm dev" with Ctrl-C, then
pnpm stack
# and back
docker compose stop api web mcp
pnpm dev
```

After that, Langfuse keeps running, and `pnpm worker` and `pnpm ingest` on the host send their
traces to it as well.

`pnpm test` runs the API tests, `pnpm build` type-checks and bundles the UI.

## Settings

**Settings, Your AI** has the AI service and its key and, under **For experts**, any other service and a model for each kind of work. **Settings, Appearance** has how the dashboard looks. The tokens for Notion and Slack are under **Your data, Sources**, at the end of the page.
A change is saved at once and works right away, also for the MCP server and the commands you run afterwards.

- On OpenRouter it only offers models that can do the job on a host that keeps nothing, with their prices. **Test** sends one made-up sentence and costs a fraction of a cent.
- For a model on your own computer, start Ollama or LM Studio first. The list then shows the models you have there.
- Each service keeps its own models and key, so a key never goes to another service when you switch.
- Another model for search by meaning has to read everything once more with `pnpm embed`, which costs money.

All of it is in `~/.config/superbrain/config.json`, outside of this folder, and only your user can read it. The keys in it are not encrypted. It has the same names as `.env`, and wins
where both say something. `SUPERBRAIN_CONFIG` is another path for it, and with Docker `SUPERBRAIN_CONFIG_DIR` another folder. Ports and `MCP_BIND` stay in `.env`.

## Update

The sidebar says when there is a newer version. Then, in the folder of Superbrain:

```sh
git pull
pnpm install
pnpm stack    # or pnpm dev, after stopping the one that runs
```

Your data stays where it is, and the database is brought up to date by itself. For a big step, copy `data/` first, while nothing is running.

## Ingest your data

```sh
pnpm ingest path/to/export
```

| Source | How to get it | Path to pass |
| --- | --- | --- |
| LinkedIn | Settings, Data privacy, Get a copy of your data | the unzipped folder |
| Telegram | Telegram Desktop, Settings, Advanced, Export Telegram data, JSON format | `result.json` |
| Contacts, WhatsApp, Messages, Mail, Apple Notes, Calendar, Reminders and calls on this Mac | `pnpm ingest:device`, see [Data on this Mac](device.md) | `data/device/<source>.jsonl` |
| Gmail, Google Contacts, Google Chat, Google Keep and Google Drive | `pnpm ingest:google path/to/takeout`, see [Mail and Google](google.md) | `data/device/<source>.jsonl` |
| Notion | `pnpm ingest:notion` or, without its API, `pnpm ingest:device notion`, see [Notion](notion.md) | `data/device/notion.jsonl` |
| Slack | `pnpm ingest:slack`, with a small read-only Slack app you make yourself, see [Slack](slack.md) | `data/device/slack.jsonl` |
| Anything else | convert it to the format in `server/ingest/sources/jsonl.ts` | a `.jsonl` file |

The stages are:

1. **Import** people and messages. Re-importing a newer export only adds what's new. Group chats are skipped, except LinkedIn messages other people sent there (kept as a group, not as a chat with you), [WhatsApp groups](device.md#groups) and [Slack channels](slack.md#import).
2. **Rules** turn HTML into Markdown, strip code, signatures and blobs, then pull out emails, phone numbers and links.
3. **LLM** (`openai/gpt-oss-20b` by default) extracts roles, needs, offers, plans and so on, each linked to its message.

Stage 3 only reads sources you let it read, and **a source that comes in for the first time is off**. Look at the numbers and
switch it on under **Sources**, then run `pnpm ingest` again. See [Keep people and sources away from AI](#keep-people-and-sources-away-from-ai).

It sends cleaned chat text to OpenRouter, restricted to hosts that don't retain or train
on it. Use `--no-llm` to skip it, or point it at a local model (see `.env.example`). `--dry-run` shows what would be
sent and what is skipped and why, `--source whatsapp` reads only that source, and `--limit 5` tries a few requests first.
If it stops partway, `pnpm ingest` continues.

### See what is in there

If the key, the credit or the model is wrong, stage 3 stops at once, and the next run goes on from there. If the model refuses a chat, it is
cut in halves until everything else in it is read. Without a usable answer, which costs money too, it is only cut twice. What is left counts as failed and stays pending. A run tries it again after a day, then after a week,
and after that only if the message is edited or you change `LLM_MODEL`. The cost it prints includes answers that could not be used.

The **Sources** page lists everything that has been imported: how many people, messages, notes, facts and insights each source
gave you, the period its messages cover, when it was last imported, and how much of it a model has read. Messages too short to be
worth sending to one count as read. The numbers open the matching page with that source selected.

Every `pnpm ingest path/to/export` is recorded under **Import history**, with the file's name (never its folder), what it added, and
what went wrong if it failed. Imports from before this was recorded are shown as unknown. People you add by hand
and your notes in My world are not a source, so they are listed on a line of their own.

### Several accounts of the same source

You can have two Gmail addresses, three Telegram accounts, and so on. Import each like the first: an account has its own imports, progress and counts under
**Progress** and **Sources**, and somebody you know through two of them is still one person whose messages say which account they came through.

| Source | How the account is known |
| --- | --- |
| Telegram | a full export has your user id in it. An export of a single chat doesn't: add `--account 123456789` |
| Gmail and the rest of a Takeout | your address, found in the mail or in Google Chat. For a Takeout without either, add `--account me@example.com` |
| Apple Mail | your address in each account of Mail, all in one export |
| LinkedIn | the end of your profile address |
| WhatsApp | your number, if the messages have it. Otherwise `--account +491510000000` |
| Slack, Notion | the workspace |
| Contacts, Messages, Calendar, Reminders, Calls, Apple Notes | this Mac has one of each |

`--account` always wins over what the file says, and `--account-name Work` gives the account a name, which you can change under **Sources**. If a file doesn't say
whose it is and it could be another account's, the import stops and asks for `--account`. The same mail in two mailboxes is stored once, and so are messages of a WhatsApp group that both of your numbers are in.

**What was imported before there were accounts** is one account per source, without an address. Say once whose it is, under **Sources** or here:

```sh
docker compose run --rm ingest --name-account google me@example.com     # everything from Takeout. Or only one: gmail, google-keep ...
docker compose run --rm ingest --name-account telegram 123456789        # user_id under personal_information in a full export
```

The next import then finds its old messages again and adds only what is new. Naming reads and sends nothing, and nothing is read by a model twice. Until then an import that says
whose it is stops, because nobody could tell whether it is the same account. Slack, Notion and Apple Mail find their own by themselves. A wrong one is corrected with
`--name-account gmail right@example.com --account wrong@example.com`.

Your addresses, numbers and ids never go to a model. It only gets the name you gave an account, or "account 2", and a name with an address or a long number in it doesn't go either. The switch
"My AI may read this" is for the whole source.

### Passwords and keys

Before anything is stored, `server/ingest/secrets.ts` replaces passwords, API keys and tokens, private keys, wallet recovery phrases, PINs, card
numbers and sign-in links with `[secret]`, and keeps the rest of the message. That goes for every source, and for the files the device export writes.
When in doubt it hides. What it can't recognise is a password that looks like a normal word and that nobody calls a password.

To apply newer rules to what is already in the database, back it up, stop the app, and run `docker compose run --rm scrub --dry-run`, then the same without
`--dry-run`. Without Docker it is `pnpm scrub`. If it says that something else is using the database, stop that and run it again. Older backups and the requests already recorded in Langfuse keep what they had.

## Keep people and sources away from AI

There is one rule for everything that talks to a model: fact extraction, embeddings, the agents and their critic, the chat with
all its tools, the search bar, `pnpm person`, `/graphql/ai` and so also the traces in Langfuse. A model sees something about a person
only if their source is switched on **and** you don't keep them private.

- **Sources** has a switch for each source, "My AI may read this", with the messages and rough cost of what a model would get. That is counted
  on your computer. Turning it on asks first. It sends nothing by itself: the next `pnpm ingest`, `pnpm embed` or `pnpm worker` does, and the chat
  can look things up in it from then on. Turning it off works at once.
- **People** is for going through your chats: choose a source, sort by messages, tick rows and press **Keep away from AI**. Shift and
  a click ticks everything in between, and so do shift and the arrow keys. What you ticked stays ticked when you turn the page. The filter **Kept away from AI**
  shows everybody you marked, to undo it.
- The panel of a person has the same switch, **Keep away from AI**. The tag `#private` on a person does the same.
- A WhatsApp **group** tagged `#private` is kept away as a whole. What a private person wrote in any other group is left out of it.
- **Meetings and calls** follow the switches of Calendar and Calls. If they are on, a model that looks somebody up gets dates, counts and titles. A meeting marked private in your calendar has no title for it, on any of its dates.
  A meeting with only private people is left out, and one with others counts for the others.
- **Notes and reminders** from other apps follow the switch of their app. If it is on, models can read all of them in full: `pnpm embed` sends the open ones, and the chat, the agents and `pnpm person` see those that mention somebody or fit a question.
  Private ones stay out: tagged `#private` in the app or with that in their text, or kept away with the switch on a note on the **Notes** page. No facts about people are extracted from notes.
- **Notes imported by an older version** were all tagged `#private`. That tag is gone where it is certain that only the import put it there. Notes from Apple Notes and Reminders stay private until
  you import them once more, because the older version didn't look whether they are tagged in the app. **Sources** shows how many. Whatever has another tag next to it, or was tagged by you, stays private.

What happens when you keep someone private, in one step, also while something is running:

- Their documents and vectors are deleted, and so are the facts a model wrote about them. What simple rules found on this computer stays, such as an email address.
- Waiting jobs about somebody private are dropped, those of a source wait until it is on again. A running one stops before its next request and stores nothing, and so does an answer in the chat.
- Insights that involve or cite them stay visible to you, but no model reads them again. Earlier chat answers are left out of the conversation the model gets, because they can be about anyone.
- Their full name is replaced with `[private]` in what others wrote, in your notes and in your questions.
- You still see and find them everywhere in the dashboard. The chat knows how many people are private, never who, and can't change it.
- If they turn up again in another source, with the same phone number, email address or full name, they are private there from the start.
  For somebody who is there already, the dashboard points it out and lets you add them.

**What was sent to a model earlier can't be called back**, and old traces in your own Langfuse stay until you delete them there. If you change your mind, their messages are read again,
which costs a little. Not covered: a date that an agent wrote into an insight while the calendar was on, a first name or nickname alone, and what others say about somebody without the full name. A name also stays if someone
the models may read has the same one. To be sure about a chat, keep that chat private too.

**A database from before this existed:** LinkedIn, WhatsApp, Messages and Contacts start switched on, and so does any other source a model has
already read. Everything else is off, like every source you import from now on. Calendar, Calls and Reminders are off in any case. People who were tagged `#private` are private.

**Which hosts:** every request to OpenRouter asks for zero data retention and no training (`zdr`, `data_collection: deny`). This is added in one place,
`server/ai/model-fetch.ts`, and no setting turns it off. A model on this computer in `LLM_BASE_URL` is fine as well. For any other address
the terminal and the Sources page show a warning, because nobody here can promise what that service does.

## Search by meaning

```sh
pnpm embed --dry-run   # how many documents, tokens and dollars. Sends nothing.
pnpm embed --limit 50  # try a few
pnpm embed             # everything new or changed, newest first within each source
```

Word search misses "looking for venture money" when somebody wrote "raising a seed round". This finds it, in other languages too.

`pnpm ingest` writes your chats, people, insights, open world notes and open notes from other apps as short Markdown **documents**, on this computer.
`pnpm embed` sends them to an embedding model and stores the numbers it returns. Every batch is saved as it arrives, so you can stop it
and run it again. After that, the search bar, the `search` query and the agents find things by meaning as well as by words.
`pnpm person Ada` prints one person as Markdown.

What leaves your computer:

- The documents, with the same provider settings as the other models: only hosts that don't retain or train on them. Email addresses,
  phone numbers and credentials are taken out first. That is done with patterns, so an unusual spelling can slip through.
  Tags and properties of people are included.
- Nothing from a source that is switched off or about [somebody you keep private](#keep-people-and-sources-away-from-ai). `--source linkedin` sends only that source.
- **What you type in the search bar**, once you have run `pnpm embed`. Before that, or without a key, search stays on this computer.
- Never a note that is private or finished, or from an app that is switched off. If a note becomes one of these, its document and vector are deleted at once.

The default is `qwen/qwen3-embedding-8b`. Set `EMBED_MODEL` for another one from [OpenRouter's list](https://openrouter.ai/api/v1/embeddings/models);
all documents are then embedded again, because vectors of different models can't be compared. If you set `LLM_BASE_URL`, documents go
there too, unless you set `EMBED_BASE_URL`. `.env.example` has the settings for a local model. In Docker: `docker compose run --rm embed`.

## Find insights

```sh
pnpm worker --once     # work through the queue, then stop
pnpm worker            # keep running and pick up new jobs as you ingest
pnpm worker --enqueue  # also queue people the agents haven't looked at since their last messages
pnpm worker --once --again 2027-01-15T09:00Z  # everyone again, after My world changed
```

Ingesting a new need, offer or plan queues a job for that person. Three small LangChain agents work
through them:

- The **matchmaker** looks for someone who offers what they need, or needs what they offer, in every source that is on.
- The **follow-up** agent looks for a promise you haven't kept, a question you never answered,
  or a plan with a date coming up.
- For people you never answered, the follow-up agent takes a **second look** instead: it skips the sales
  pitches and points out anyone worth a reply. Only people you have written to, or who passed the
  second look, are matched with others.
- The **critic** rereads the cited messages and rejects whatever they don't support. Only what
  it approves shows up on **Today** and under **Opportunities**.

All of them also see the latest messages, meetings and calls with the same person in your other sources, matched by exactly the same phone number, email address or full name.
A question you answered by mail is then no loose end on LinkedIn. Nobody is merged, and two people with the same full name can be taken for one here.

Agents and critic never see email addresses or phone numbers, in messages as well as in names, roles and your notes. A title or text with a link, web address or phone
number in it is not accepted as an insight. Somebody who passes the second look is queued for the matchmaker right away if there is something to match,
unless you dismiss that insight first.

A wrong key, no credit left or an unknown model stops the worker at once, and its jobs go back in the queue. If the service only refuses
one chat, for example because a filter flags it, that job fails and the others go on. A worker that waits for jobs uses what you change
on the Settings page from its next job on. If you switch a source off, its jobs wait until it is on again.

The worker uses the same provider settings and privacy limits as stage 3, only sends cleaned text, and
keeps LangChain's own tracing off. It costs money, so neither `pnpm dev` nor `pnpm stack` ever starts it. With the default model a
job costs roughly $0.0003. Use `--limit 10` to try a few first, `--concurrency` to change how many run at
once and `--verbose` to see what the critic rejected. `--dry-run` shows how many jobs wait and what is skipped, and
`--source` works on people from one source. `--again` looks at everybody once more, which costs as much as the first time: what it finds again gets a new text and score,
and nothing is deleted or comes back that you dismissed. Set `AGENT_MODEL` to use a different model from the
ingest stage. Expect some weak insights: these are small models.

## What it costs

The **Usage** page, under **Your data**, shows every model call: how many, tokens, cost, time and failures, by model, agent, stage, place (this computer or
the internet), source and person. Click a name to see only that. It needs nothing else: `server/usage-log.ts` writes each call into the table
`model_calls` as it ends, from every process, and keeps numbers only, never a prompt, an answer or the message of an error. A call that can't be
written because the database is busy waits and is written later. `usage_before` has the totals from before that table existed.
In GraphQL that is `modelUsage(range, filter)` and `modelCalls(range, filter, sort)`.

[Langfuse](https://langfuse.com) is an extra of the Docker setup that keeps the full prompts and answers too. The end of the page says whether it runs, and links to it.
`usage(range)` still reads its numbers.

Traces contain your chats, so they are only sent to this computer. To use a Langfuse elsewhere, set `BRAIN_LANGFUSE_URL`
and its two keys (see `.env.langfuse.local`), and `BRAIN_LANGFUSE_ALLOW_REMOTE=yes`.

## Scopes, tags and your own notes

Each source (LinkedIn, Telegram and so on) is a **scope** of its own. The agents only compare people from the
same scope, and only read messages that came in through it.

People, insights and notes can carry any **properties** you like, with **tags** as a list among them. They are
stored as JSON, and importing a newer export keeps them. Tags are saved in lower case with dashes, so
`#Seed Round` becomes `seed-round`.

The **world** scope holds short notes about what you are working on: your job, goals and tasks. The worker
sends the open ones to the model along with each job, to judge what is worth your time. They never count as
evidence. Finished notes are left out, and so is any note tagged `#private` (or `#private/health`), or with
`#private` in its title or text. On a person or a group the tag [keeps them away from AI](#keep-people-and-sources-away-from-ai). On an insight it does nothing.

## Layout

- `server/`: GraphQL Yoga on top of Node's built-in SQLite. Tables are in `migrations/`, the pipeline in `ingest/`, the agents and their queue in `agents/`, documents and vectors in `documents/`.
- `src/`: Vite, React, shadcn/ui, a Zustand store, and a three.js galaxy.
- `compose.yaml`: the app and Langfuse in Docker. `scripts/stack.ts` starts it.
- `data/`: your database and raw exports. Gitignored. Set `BRAIN_DB` to use another path.

## Privacy

The API has no authentication, so it only listens on localhost. Only the MCP server can be opened to a network, and it needs a key, see [mcp.md](mcp.md). Langfuse also only listens on localhost, with its telemetry and sign-up off. Keep exports in `data/`
and never commit them.

While the dashboard is open, the API asks GitHub twice a day which version is the newest. It sends nothing about you or your data, though GitHub sees your IP address, as with any request. You can switch that off under **Settings, Appearance**, or with `UPDATE_CHECK=off` in `.env`.

While you are on the page Your AI, it asks OpenRouter which models there are, without your key. If you chose another service, it asks that one, with your key for it.

## Not built yet

Merging the same person across sources. You can also point any coding agent at
this repo; `AGENTS.md` tells it how to use the data.
