# How it works inside

For the curious, and for programmers. You don't need any of it to use the app.

## The way of a message

1. **Import.** An importer reads the file or app and brings it into one form: people, messages, groups, meetings and notes. Passwords and keys are cut out. Then it is stored.
2. **Tidy up.** Fixed rules remove markup, code and signatures.
3. **Read.** A small AI model picks out roles, needs, offers and plans. Each keeps a link to its message.
4. **Make findable.** Chats, people and notes become short documents. A model turns each into numbers, and texts with a similar meaning get similar numbers.
5. **Look for opportunities.** The matchmaker looks for people who should meet. The follow-up agent looks for loose ends.
6. **Doubt.** A critic reads the messages behind each find and rejects what they don't support. Only the rest is shown.

## The parts

| Part | What it is |
| --- | --- |
| Database | One SQLite file, `data/brain.db` |
| Server | Node.js with a GraphQL API that only this computer can reach |
| App | React. The map is drawn with three.js |
| Agents | LangChain, with tools that can only read |
| Worker | A program of its own that you start. It takes one job after the other |
| MCP server | Separate, for [assistants](assistants.md), with keys. The only part that can be opened to a network |
| Langfuse | Optional. Keeps the text of each request to a model, on your computer. The numbers on Usage don't need it |

## Rules that the code enforces

- Whatever a model gets is read through views in the database that leave out private people, groups, notes and apps that are switched off.
- Every request to a model goes through one place, which asks for companies that keep nothing.
- The agents and Ask can't write. Ask can only suggest, and you confirm.
- Messages are other people's words. Orders to an AI in them are hidden, and never followed on purpose.
- A key can be entered and never be read again.

## Read more

- [How Superbrain works](../how-it-works.md), with a diagram
- [Technical guide](../guide.md): every setting and option
- [Chat](../chat.md), [MCP](../mcp.md)
- [Apps on a Mac](../device.md), [Google](../google.md), [Notion](../notion.md), [Slack](../slack.md)
- [Design](../design.md): who it is for, and why it looks like this
- [AGENTS.md](../../AGENTS.md): how to use and change it with a coding agent
- [Roadmap](../../ROADMAP.md): what is planned

## Keep these docs right

They are in `docs/app`, one file for each chapter, and the app shows the same files. Whoever changes what the app does changes its chapter in the same commit. `src/lib/docs.test.ts` fails if a page has no chapter, a link leads nowhere, a command is missing in [Commands](commands.md), or a button that the docs name is gone.
