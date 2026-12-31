# Design

Who the dashboard is for, what they come to do, and the decisions that follow. Read this before you change a page.

The six people below are made up. They come from what the README promises and from using every page with the demo data, not from interviews.
Replace them when somebody has talked to real users.

## Who uses it

| | Comes to | Was in the way |
| --- | --- | --- |
| **Mira, raising a round.** Ten minutes each morning, between calls. | Know whom to write to today, and why, and be in that chat a second later. | The start page led with a map and totals. Insights sat beside it, without a way to write to the person. |
| **Tobias, who introduces people.** Runs a community, knows 3,000 people. | Match what one person needs with what another offers. | Needs and offers were under "Signals", away from the introductions made from them. |
| **Lea, a therapist who writes.** Uses it for her own contacts, and is careful. | Be sure what a model can read, and take one person out of it. | What AI reads was spread over Sources, People, a person and Settings. |
| **Sam, who was sent a link.** Not a programmer. An agent set it up. | Get the first app in and see something true about their own life. | An empty page with a command on it. Words such as pipeline, embed, MCP and token. |
| **Jun, who runs it at home.** Programs, watches cost, connects Claude. | See what ran, what failed and what it cost. | Nothing much. But these pages had the same weight in the menu as People. |
| **Rosa, on her way into a meeting.** Two minutes, one hand. | Who is this, what did we last say, what did I promise? | A person opened with a privacy switch and a field for tags. Needs and the conversation came below. |

## What follows

1. **Start with what to do.** Today lists what is worth doing, with the button that does it. Counts are not news.
2. **Nine places instead of twelve.** What people come for is on top: Today, Ask, People, Opportunities, My world, Map. What keeps it running is below: Your data, Settings and Docs. Pages that belong together are tabs of one place. Every old address still works.
3. **A person comes first, their settings last.** Who, how long ago, what they need, what you said. Then details, tags and AI. Whether AI may read them is always said at the top.
4. **Say it in words somebody would use.** "Reading your messages", not "Extract facts". The technical word may stand where Jun needs it to search the docs.
5. **An empty page says what to do next**, and which step you are at.
6. **Every find can be checked.** The reason stands with it, and the messages are one click away.
7. **One question, one answer, one button.** A page first says in one sentence how things are, then offers the one next step. What only an expert needs is closed, in a `More` with a title that says who it is for. A choice says what is good about it and what isn't, in words for somebody who never heard of a model.
8. **What needs the terminal is a sentence first.** `HowTo` gives a sentence to paste into a coding agent, and the command below it.
9. **Help is one click away.** The question mark at the top opens the chapter of the docs about the page you are on (`src/lib/help.ts`).

## Where things are

| Place | Tabs | Addresses |
| --- | --- | --- |
| Today | | `#/` |
| Ask | | `#/chat` |
| People | Everyone, Groups | `#/people`, `#/groups` |
| Opportunities | For you, Needs and offers | `#/insights`, `#/signals` |
| My world | Goals and tasks, Notes from apps | `#/world`, `#/notes` |
| Map | | `#/map`, on a phone only in the menu |
| Your data | Sources, Progress, Usage | `#/sources`, `#/pipelines`, `#/usage` |
| Settings | Your AI, Appearance, Assistants | `#/settings`, `#/appearance`, `#/mcp` |
| Docs | | `#/docs` |

## How it looks

The product's own picture is a galaxy in which people drift away from you as time passes. The design takes that one idea and uses it everywhere, instead of decorating with stars.

- **The orbit** (`src/components/orbit.tsx`) stands where other apps have initials in a square. You are the centre, and the person's dot is on a ring: the inner one for the last month, then half a year, three years, and the
  outermost for somebody you never wrote with. The dot has the colour of what they need, offer or plan. A list of people shows at a glance who is slipping away. It is always next to words that say the same.
- **Three themes**, under Settings, Appearance: Warm graphite, which you get first, Black and Plum. Their colours are in `src/index.css`, and everything else follows from them. The map stays black in all, like a window.
- **One accent**, `star` in the code (cream, starlight or lilac), marks where you are and the one main action of a page. Orange, green and pink are kept for needs, offers and plans, and red for what deletes.
- **Onest** for everything. It has Cyrillic, Turkish and Vietnamese letters, because names do too. Headings are large and set in medium weight, and size does the work that boxes did before.
- **Few boxes.** A list lies on the page with space between its rows. A surface is for something that floats or that you type in.
- Corners are rounded a little: 6px for controls, 12px for surfaces. Orbits are the only circles, next to radio buttons and switches.
- Motion only answers something you did.

Text has a contrast of at least 4.5 to 1 on every surface it is used on, and `src/lib/contrast.test.ts` checks it.
