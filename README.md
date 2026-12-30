# personal-brain

A personal brain to analyze everything about your life (contacts, messages, socials, etc.).

It stores your network in a local SQLite file, shows it as a 3D galaxy, and exposes
everything over GraphQL so agents can search it and write back what they find.

## Run it

Needs Node 24+ and pnpm.

```sh
pnpm install
pnpm dev    # UI on http://localhost:5173, GraphQL on http://localhost:4000/graphql
pnpm demo   # the same with a made-up network, on http://localhost:5174 (separate database)
```

In the galaxy, you are the star in the middle and the sooner you last talked to someone, the closer
they are. People with something in common share an arm, joined as a constellation: click its name to
light it up. Give someone a `topic: Climate` property to put them in a constellation of your own.
Amber people need something, green ones offer something and red ones have plans. Arcs are introductions
the agents suggest.
Stronger connections tend to sit closer to you. Click someone to fly to them.

`pnpm test` runs the API tests, `pnpm build` type-checks and bundles the UI.

## Ingest your data

```sh
pnpm ingest path/to/export
```

| Source | How to get it | Path to pass |
| --- | --- | --- |
| LinkedIn | Settings, Data privacy, Get a copy of your data | the unzipped folder |
| Telegram | Telegram Desktop, Settings, Advanced, Export Telegram data, JSON format | `result.json` |
| Anything else | convert it to the format in `server/ingest/sources/jsonl.ts` | a `.jsonl` file |

The stages are:

1. **Import** people and messages. Re-importing a newer export only adds what's new. Group chats are skipped, except LinkedIn messages other people sent.
2. **Rules** strip code, markup, blobs and common credential formats, then pull out emails, phone numbers and links.
3. **LLM** (`openai/gpt-oss-20b` by default) extracts roles, needs, offers, plans and so on, each linked to its message.

Stage 3 sends cleaned chat text to OpenRouter, restricted to hosts that don't retain or train
on it. Use `--no-llm` to skip it, or point it at a local model (see `.env.example`). Use
`--limit 5` to try a few requests first. If it stops partway, `pnpm ingest` continues.

## Find insights

```sh
pnpm worker --once     # work through the queue, then stop
pnpm worker            # keep running and pick up new jobs as you ingest
pnpm worker --enqueue  # also queue people the agents haven't looked at since their last messages
```

Ingesting a new need, offer or plan queues a job for that person. Three small LangChain agents work
through them:

- The **matchmaker** looks for someone who offers what they need, or needs what they offer.
- The **follow-up** agent looks for a promise you haven't kept, a question you never answered,
  or a plan with a date coming up.
- For people you never answered, the follow-up agent takes a **second look** instead: it skips the sales
  pitches and points out anyone worth a reply. Only people you have written to, or who passed the
  second look, are matched with others.
- The **critic** rereads the cited messages and rejects whatever they don't support. Only what
  it approves shows up under Insights.

The worker uses the same provider settings and privacy limits as stage 3, only sends cleaned text, and
keeps LangChain's tracing off. It costs money, so `pnpm dev` never starts it. With the default model a
job costs roughly $0.0003. Use `--limit 10` to try a few first, `--concurrency` to change how many run at
once and `--verbose` to see what the critic rejected. Set `AGENT_MODEL` to use a different model from the
ingest stage. Expect some weak insights: these are small models.

## Scopes, tags and your own notes

Each source (LinkedIn, Telegram and so on) is a **scope** of its own. The agents only compare people from the
same scope, and only read messages that came in through it.

People, insights and notes can carry any **properties** you like, with **tags** as a list among them. They are
stored as JSON, and importing a newer export keeps them. Tags are saved in lower case with dashes, so
`#Seed Round` becomes `seed-round`.

The **world** scope holds short notes about what you are working on: your job, goals and tasks. The worker
sends the open ones to the model along with each job, to judge what is worth your time. They never count as
evidence. Finished notes are left out, and so is any note tagged `#private` (or `#private/health`), or with
`#private` in its title or text. The tag only does this for notes, not for people or insights.

## Layout

- `server/`: GraphQL Yoga on top of Node's built-in SQLite. Tables are in `migrations/`, the pipeline in `ingest/`, the agents and their queue in `agents/`.
- `src/`: Vite, React, shadcn/ui, a Zustand store, and a three.js galaxy.
- `data/`: your database and raw exports. Gitignored. Set `BRAIN_DB` to use another path.

## Privacy

The API has no authentication, so it only listens on localhost. Keep exports in `data/`
and never commit them.

## Not built yet

A WhatsApp reader, and merging the same person across sources. You can also point any coding agent at
this repo; `AGENTS.md` tells it how to use the data.

## License

[GPL-3.0](LICENSE). Use it, change it, share it; if you distribute a modified version, it
has to stay open under the same license.
