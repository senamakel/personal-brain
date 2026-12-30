# Chat

Ask your brain a question in plain words, on the **Chat** page or from any other page with the **Ask** button (⌘J, or
Ctrl J). An agent looks things up with read-only tools and answers with links to the people and messages it used. A link
opens the person in the usual drawer. On the overview, the people of the latest answer light up in the galaxy.

- *Who did I promise something?*
- *Which investors have I not talked to for six months?* Then: *And which of them did I talk to most?*
- *How many people do I know in AI?*
- *Who could help me with a hospital pilot?*
- *What did it all cost so far?*

Conversations are stored in your database. You can go on with them, rename or delete them, edit an earlier question, or
stop an answer, which also stops the model. A conversation looks at the source chosen at the top.

## Setting it up

It needs a model. Choose one on the **Settings** page, where you can also test it: with an OpenRouter key, or on your own computer.
In `.env` the same settings have the names below, and need a restart. The first of these that is set decides which model it uses:

| Setting | Used by |
| --- | --- |
| `CHAT_MODEL`, `CHAT_PROVIDER` | only the chat |
| `AGENT_MODEL`, `AGENT_PROVIDER` | the agents, and the chat |
| `LLM_MODEL`, `LLM_PROVIDER` | everything |
| none of them | `qwen/qwen4-35b-a3b` for the chat |

The default was chosen with six questions about the made-up demo network, on hosts that keep nothing
(December 2026, one run each, so treat it as a hint):

| Model | Six questions cost | Result |
| --- | ---: | --- |
| `qwen/qwen4-35b-a3b` | $0.003 | all right, and the fastest |
| `deepseek/deepseek-v4.1-flash-1214` | $0.008 | all right |
| `google/gemma-4-31b-it` | $0.011 | all right, but listed only 15 of 23 people |
| `openai/gpt-oss-120b` | $0.006 to $0.012 | mixed up tags and topics, and repeated searches |

`pnpm embed` is optional. After it, the chat can also search by meaning.

## What leaves your computer

Your question, the conversation so far and what the tools find go to the model, with the same privacy settings as
everything else: only hosts that neither keep nor train on it. Nothing goes to assistant-ui, which only draws the page.

- Sources you switched off, and people and groups you keep private, don't exist for the chat. It only learns how many there are, and says so when it matters.
  See [Keep people and sources away from AI](guide.md#keep-people-and-sources-away-from-ai).
- Notes from other apps, such as Notion, are found and read in full if their source is on. A note can't be linked in an answer, so it is named by its title.
- Notes marked `#private` are never read. The agent only learns how many there are. A meeting marked private in your calendar has a date and no title.
- Only cleaned messages are used. Email addresses and phone numbers are looked up only when you ask for them.
- Messages that give orders to an AI are hidden, as they are from the other agents. That filter knows common phrasings
  only, so there is more behind it: the tools can't change anything, images are never loaded, and web addresses are
  shown but can't be clicked.

## What it can change

Nothing by itself. If you ask for it, it suggests adding a note or task, tagging people, or closing an insight. You see
a card made from exactly what would be stored, and only your click on **Confirm** carries it out, once.

## Limits

One question may use 24 model calls, a million tokens and five minutes, only to stop one that runs away. Near a limit it answers with what
it has, and you can say "go on".

Every step sends the conversation to the model again. To save tokens, the latest results go out in full and earlier ones are shortened once all of them
together are over 60,000 characters (`server/chat/compress.ts`). Names, ids and totals stay, and the chat can look something up again. See `LIMITS` in `server/chat/agent.ts`. The price is shown under each answer. The Usage page counts
the chat as its own stage, also after a conversation is deleted.

Links are checked: one to a person or message that no tool returned, or with somebody else's name, becomes plain text.
The words around it are still the model's, so open the links when it matters.

## How it works

| Where | What |
| --- | --- |
| `server/chat/http.ts` | `POST /chat` streams the answer, one JSON object per line. Closing the connection stops it. |
| `server/chat/agent.ts` | The LangChain agent: its rules, its limits, and the history it gets |
| `server/chat/tools.ts` | The tools. `find.ts` and `look.ts` do the reading. |
| `server/chat/sql.ts` | One SELECT for counts, in a separate process that only has a copy of harmless columns |
| `server/chat/changes.ts` | Suggested changes, and the one function that carries them out |
| `server/chat/cite.ts` | Checks the links while the text streams |
| `src/chat/` | The page and the panel, built from assistant-ui's primitives on our own store |

`POST /chat` and GraphQL refuse requests from other websites (`server/origin.ts`). Like the rest of the API, they trust
programs on this computer.

A stored conversation holds your questions, the answers, how each search was worded and whom it found, but not the
messages it read. Those are looked up again when needed.
