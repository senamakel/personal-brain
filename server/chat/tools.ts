import type { ClientTool } from '@langchain/core/tools'
import { tool } from 'langchain'
import { z } from 'zod'
import { deep, forAi, hideNames } from '../ai/access.ts'
import type { Db } from '../db.ts'
import { propose, type Change } from './changes.ts'
import { nothingSeen, remember, type Seen } from './cite.ts'
import { squeeze } from './compress.ts'
import { findFacts, findMessages, findPeople, findRelated, hasDocuments, hidePlanted } from './find.ts'
import { contactDetails, costs, findInsights, findNotes, pipelineStatus, readNote, readNotes, readPerson, statistics } from './look.ts'
import { sourceLabel } from '../documents/build.ts'
import { runSql } from './sql.ts'
import { keepPeople, type Part } from './store.ts'

export type ToolContext = {
  db: Db
  today: Date
  signal: AbortSignal
  /** The answer being written, which suggested changes belong to. Null if there is no conversation: then nothing can be suggested. */
  answerId: number | null
  seen: Seen
  onStart: (step: { id: string; args: object; summary: string }) => void
  onDone: (part: Extract<Part, { type: 'tool' | 'change' }>) => void
}

const FACT_KINDS = ['need', 'offer', 'plan', 'role', 'company', 'location', 'skill', 'interest', 'relationship'] as const
const MAX_CHANGES = 5

const id = z.number().int().positive()
const date = z.string().regex(/^\d{4}-\d\d-\d\d$/, 'Write dates as YYYY-MM-DD')
const source = z.string().optional().describe('Only this source, such as "linkedin". Leave out for all.')
const limit = (most: number) => z.number().int().min(1).max(most).optional().describe(`How many to list, ${most} at most. Totals always count all.`)
const about = z.string().optional()

const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`
const people = (n: number) => some(n, 'person', 'people')
/** Puts the parts of a filter that are there into words. */
const says = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(', ')
const quoted = (text?: string) => text && `"${text}"`
const from = (source?: string) => source && `from ${sourceLabel(source)}`

/** SQLite calls both columns of "SELECT a.name, b.name" just "name", and in an object the second would replace the first. */
export function distinct(columns: string[]) {
  const used = new Set(columns)
  return columns.map((name, i) => {
    if (columns.indexOf(name) === i) return name
    let n = 2
    while (used.has(`${name}_${n}`)) n++
    used.add(`${name}_${n}`)
    return `${name}_${n}`
  })
}

/** The tools, for one answer. All of them only read, except the last three, which store a suggestion for you to confirm. */
export function chatTools(ctx: ToolContext): ClientTool[] {
  const { today } = ctx
  // Can't see anyone you keep private, nor a source that is switched off. Only suggestions are written to ctx.db.
  const db = forAi(ctx.db)
  // Without any, the model isn't told of tools that would find nothing.
  const hasNotes = db.prepare("SELECT 1 FROM ai_notes WHERE scope <> 'world' LIMIT 1").get() !== undefined
  let changes = 0
  /** Suggestions whose card has yet to be shown, after the step that made it */
  const prepared: number[] = []

  /**
   * `label` says in plain words what is being looked up, and `found` what came back. The model gets the result as
   * JSON, so that a message can't pretend to be anything else.
   */
  function define<T extends z.ZodRawShape, R>(spec: {
    name: string
    description: string
    shape: T
    label: (args: z.output<z.ZodObject<T>>) => string
    run: (args: z.output<z.ZodObject<T>>) => R | Promise<R>
    found: (result: R) => string
  }) {
    const call = async (args: any, config: any) => {
      const callId: string = config?.toolCall?.id ?? crypto.randomUUID()
      const label = spec.label(args)
      const step = { type: 'tool' as const, id: callId, name: spec.name, args }
      ctx.onStart({ ...step, summary: label })
      try {
        const result = deep(hidePlanted(await spec.run(args)), hideNames(ctx.db))
        ctx.signal.throwIfAborted()
        const here = nothingSeen()
        remember(here, result)
        remember(ctx.seen, result)
        ctx.onDone({ ...step, summary: says(label, spec.found(result)), people: keepPeople(here) })
        for (const change of prepared.splice(0)) ctx.onDone({ type: 'change', id: change })
        return JSON.stringify(squeeze(result))
      } catch (err) {
        if (ctx.signal.aborted) throw err
        ctx.onDone({ ...step, summary: `${label}, which didn't work`, failed: true, people: [] })
        // The model reads this and can try something else.
        return JSON.stringify({ error: err instanceof Error ? err.message : String(err) })
      }
    }
    return tool(call, { name: spec.name, description: spec.description, schema: z.object(spec.shape) }) as unknown as ClientTool
  }

  const suggest = (change: Change) => {
    if (ctx.answerId === null) throw new Error('Nothing can be suggested here')
    if (++changes > MAX_CHANGES) throw new Error('That is enough suggestions for one answer')
    prepared.push(propose(ctx.db, ctx.answerId, change, db))
    return { status: 'Not done yet. The user now sees a card with exactly this change and has to confirm it there. Say so, and never say that it is done.' }
  }

  return [
    define({
      name: 'search_people',
      description:
        'Find and count people. All filters have to fit. "total" counts everyone who fits, also when the list is cut off, so it answers "how many". "about" looks in names, roles, companies, topics, tags and facts, and is the widest; "topic" is one of the topics that statistics lists. For "not talked to since", use talked_to: true with last_contact_before.',
      shape: {
        about: about.describe('Words that all have to fit, like "climate" or "hospital buyer"'),
        name: z.string().optional(),
        role: z.string().optional().describe('In their job title. Most people have none stored, so prefer "about" or "topic".'),
        company: z.string().optional(),
        topic: z.string().optional(),
        tag: z.string().optional(),
        source,
        talked_to: z.boolean().optional().describe('true: the user has written to them. false: never.'),
        has_fact: z.enum(FACT_KINDS).optional().describe('Only people with a fact of this kind'),
        last_contact_before: date.optional().describe('Last message, from either side, before this day'),
        last_contact_after: date.optional(),
        sort: z.enum(['recent', 'oldest', 'messages', 'name']).optional().describe('By last contact, number of messages or name'),
        limit: limit(50),
      },
      label: (a) =>
        `Searched people: ${says(quoted(a.about), a.name && `named ${a.name}`, a.role && `role ${a.role}`, a.company && `at ${a.company}`, a.topic, a.tag && `#${a.tag.replace(/^#/, '')}`, a.has_fact && `with a ${a.has_fact}`, from(a.source),
          a.talked_to === true && 'you wrote to', a.talked_to === false && 'you never wrote to', a.last_contact_before && `last contact before ${a.last_contact_before}`, a.last_contact_after && `last contact since ${a.last_contact_after}`) || 'everyone'}`,
      run: ({ limit, ...filter }) => {
        const found = findPeople(db, today, filter, limit)
        const narrow = filter.topic || filter.tag || filter.role || filter.company
        return { ...found, ...(!found.total && narrow && { hint: `Nobody fits all of this. Before you say so, try about: ${JSON.stringify(narrow)}, which also looks in topics, tags, jobs and facts.` }) }
      },
      found: (r) => `${r.total.toLocaleString('en')} found`,
    }),
    define({
      name: 'read_person',
      description: 'Everything about one person: role, tags, facts, insights, whom they know, and the latest messages, oldest first. Use "before" to read further back.',
      shape: { person_id: id, messages: z.number().int().min(1).max(60).optional().describe('How many, 25 if left out'), before: date.optional() },
      label: () => 'Read a person',
      run: ({ person_id, ...options }) => readPerson(db, today, person_id, options) ?? { error: 'There is no person with this id' },
      found: (r) => (r && 'name' in r ? `${r.name}, ${some(r.messages_shown, 'message')}` : 'nobody has that id'),
    }),
    define({
      name: 'search_messages',
      description:
        'Find and count messages. It matches words, not meaning, so give several phrasings in any_of. Each one is a few words that all have to be in the message, or an exact phrase in double quotes. Leave any_of out to list messages by date. "next_message" shows how the chat went on. "written_to_a_group" means that it was said to a whole group, not to the user.',
      shape: {
        any_of: z.array(z.string()).max(12).optional().describe('Like ["hospital pilot", "\\"will send\\""]'),
        promises: z.boolean().optional().describe('true instead of any_of: messages in which the user seems to promise something, in English'),
        person_id: id.optional(),
        source,
        from_user: z.boolean().optional().describe('true: written by the user. false: by the other person.'),
        after: date.optional(),
        before: date.optional(),
        sort: z.enum(['best', 'newest', 'oldest']).optional(),
        limit: limit(40),
      },
      label: (a) =>
        `Searched messages: ${says(a.promises && 'your promises', a.any_of?.map((q) => q.replaceAll('"', '')).join(' / '), a.person_id !== undefined && 'one chat', a.from_user === true && 'written by you', a.from_user === false && 'written by them', from(a.source), a.after && `since ${a.after}`, a.before && `before ${a.before}`) || 'the latest'}`,
      run: ({ limit, ...filter }) => findMessages(db, today, filter, limit),
      found: (r) => `${r.total.toLocaleString('en')} found`,
    }),
    ...(hasDocuments(db) ? [define({
      name: 'search_by_meaning',
      description:
        'Find the chats, profiles, insights and notes that are closest in meaning, whatever words they use. Best for "who could help with ...", "what was said about ..." and for whatever the word searches miss. It always returns the closest, even if nothing really fits, so read them. It can\'t count.',
      shape: { query: z.string().min(2).max(300).describe('A short description of what to look for'), person_id: id.optional(), source, limit: limit(15) },
      label: (a) => `Searched by meaning: ${says(a.query, a.person_id !== undefined && 'one person', from(a.source))}`,
      run: ({ query, person_id, source, limit }) => findRelated(db, today, { query, person: person_id, scope: source }, limit),
      found: (r) => `read the closest ${r.shown}`,
    })] : []),
    define({
      name: 'search_facts',
      description:
        'Find and count short facts that were taken from messages: what people need, offer or plan, their skills, interests, places and so on. Newest first. Those with probably_out_of_date are old: say so if you use them. A small model found them, so check the message when it matters.',
      shape: { kinds: z.array(z.enum(FACT_KINDS)).optional(), about: about.describe('Words that all have to fit'), person_id: id.optional(), source, talked_to: z.boolean().optional(), after: date.optional(), limit: limit(50) },
      label: (a) => `Searched facts: ${says(a.kinds?.map((k) => `${k}s`).join(' and '), quoted(a.about), a.person_id !== undefined && 'one person', from(a.source), a.after && `since ${a.after}`) || 'all'}`,
      run: ({ limit, ...filter }) => findFacts(db, today, filter, limit),
      found: (r) => `${r.total.toLocaleString('en')} found`,
    }),
    define({
      name: 'list_insights',
      description:
        'What the agents found, with the messages behind it: introductions (found_by "matchmaker"), promises and open questions ("follow-up") and people worth a second look ("second-look"). The best come first.',
      shape: { status: z.enum(['open', 'done', 'dismissed', 'any']).optional().describe('open if left out'), about, person_id: id.optional(), source, found_by: z.string().optional(), limit: limit(30) },
      label: (a) => `Looked through insights: ${says(a.status ?? 'open', quoted(a.about), a.found_by, from(a.source))}`,
      run: ({ limit, ...filter }) => findInsights(db, today, filter, limit),
      found: (r) => `${r.total.toLocaleString('en')} found`,
    }),
    define({
      name: 'read_world_notes',
      description: "The user's own notes about their job, goals and tasks. Private ones are only counted.",
      shape: { include_done: z.boolean().optional() },
      label: () => 'Read your notes',
      run: ({ include_done }) => readNotes(db, include_done ?? false),
      found: (r) => says(some(r.total, 'note'), r.private_notes_you_cannot_see > 0 && `${r.private_notes_you_cannot_see} private and not read`),
    }),
    ...(hasNotes ? [define({
      name: 'search_notes',
      description:
        "Find and count the user's notes, pages and reminders from other apps, such as Notion or Apple Notes. All words have to be in one note. Leave about out to list the latest. person_id finds those that mention somebody by email address. Read a note with read_note before you rely on it.",
      shape: { about: about.describe('Words that all have to fit'), source, person_id: id.optional(), after: date.optional().describe('Last edited since this day'), before: date.optional(), limit: limit(30) },
      label: (a) => `Searched your notes: ${says(quoted(a.about), a.person_id !== undefined && 'about one person', from(a.source), a.after && `since ${a.after}`, a.before && `before ${a.before}`) || 'the latest'}`,
      run: ({ limit, ...filter }) => findNotes(db, filter, limit),
      found: (r) => `${r.total.toLocaleString('en')} found`,
    }), define({
      name: 'read_note',
      description: 'The text of one note from another app. A long one comes in parts: ask again with from set to continue_from.',
      shape: { note_id: id, from: z.number().int().min(0).optional() },
      label: () => 'Read a note',
      run: ({ note_id, from }) => readNote(db, note_id, from) ?? { error: 'There is no note with this id' },
      found: (r) => ('title' in r ? r.title : 'there is none with that id'),
    })] : []),
    define({
      name: 'statistics',
      description: 'Totals for the whole brain or one source: people, messages by year and month, topics, tags, facts and insights.',
      shape: { source },
      label: (a) => `Counted ${a.source ? `everything from ${sourceLabel(a.source)}` : 'everything'}`,
      run: ({ source }) => statistics(db, source ?? null),
      found: (r) => `${people(r.people)}, ${some(r.messages, 'message')}`,
    }),
    define({
      name: 'query_database',
      description: `One read-only SQLite SELECT, for counts, rankings and comparisons the other tools can't do. At most 100 rows come back, so count in SQL. No message texts, texts of notes or contact details. Tables:
people(id, name, role, company, source, topic, messages, messages_from_user, talked_to, first_contact, last_contact)
messages(id, person_id, source, from_user, sent_at, account), only chats with one person. account is which of the user's own accounts it came through, NULL if the source has only one
group_messages(id, group_name, person_id, source, from_user, sent_at, account), what was written in groups. That is not contact with anybody.
meetings_and_calls(person_id, kind, source, at, title), kind is meeting or call, and at when it last took place. A repeating meeting is one row. Only what has happened. Calls and private meetings have no title.
notes(id, app, kind, title, created_at, edited_at, due, done), from other apps such as Notion. kind is note or task
note_people(note_id, person_id), who is mentioned in one
facts(id, person_id, kind, value, message_id, sent_at)
tags(person_id, tag)
insights(id, title, body, score, created_by, created_at, status), insight_people(insight_id, person_id)
connections(person_a, person_b, strength)
jobs(person_id, kind, status, tokens, cost, updated_at)
Dates are ISO 8601 text in UTC. role and company are often NULL. To cite people, select their id as person_id and their name as name.`,
      shape: { sql: z.string().max(3_000), purpose: z.string().max(80).describe('What it finds out, in a few plain words') },
      label: (a) => `Asked the database: ${a.purpose}`,
      run: async ({ sql }) => {
        const { columns, rows, cut_off } = await runSql(db, sql, ctx.signal)
        const names = distinct(columns)
        return { cut_off, ...(cut_off && { warning: 'There are more rows. Count with SQL, not by hand.' }), rows: rows.map((r) => Object.fromEntries(r.map((v, i) => [names[i], v]))) }
      },
      found: (r) => some(r.rows.length, 'row') + (r.cut_off ? ' and more' : ''),
    }),
    define({
      name: 'pipeline_status',
      description: 'How far each source has been imported, cleaned, read for facts and looked through by the agents, and which jobs failed.',
      shape: {},
      label: () => 'Checked the pipelines',
      run: () => pipelineStatus(db),
      found: (r) => some(r.sources.filter((s) => s.status === 'active').length, 'active source'),
    }),
    define({
      name: 'usage_and_cost',
      description: 'What the models were used for and what it cost, by stage, agent, model and place. Use ALL for "in total" or "so far".',
      shape: { range: z.enum(['DAY', 'WEEK', 'MONTH', 'ALL']) },
      label: () => 'Added up the costs',
      run: ({ range }) => costs(db, range),
      found: (r) => r.period,
    }),
    define({
      name: 'contact_details',
      description: 'Email addresses, phone numbers and links of people. Only when the user asks for them.',
      shape: { person_ids: z.array(id).min(1).max(20) },
      label: () => 'Looked up contact details',
      run: ({ person_ids }) => contactDetails(db, person_ids),
      found: (r) => r.people.map((p) => (p as { name?: string }).name).join(', '),
    }),
    ...(ctx.answerId === null ? [] : [define({
      name: 'suggest_note',
      description: 'Suggest adding a task, goal or note to "My world". Only when the user asks for it.',
      shape: { kind: z.enum(['task', 'goal', 'note']), title: z.string().min(1).max(200), body: z.string().max(2_000).optional(), tags: z.array(z.string().max(50)).max(10).optional() },
      label: () => 'Prepared a note',
      run: ({ body = '', tags = [], ...note }) => suggest({ kind: 'add_note', args: { ...note, body, tags } }),
      found: () => 'waiting for you',
    }),
    define({
      name: 'suggest_tags',
      description: 'Suggest adding tags to one or more people. Only when the user asks for it.',
      shape: { person_ids: z.array(id).min(1).max(50), tags: z.array(z.string().max(50)).min(1).max(5) },
      label: () => 'Prepared tags',
      run: ({ person_ids, tags }) => {
        // An id the model made up could belong to anyone.
        if (person_ids.some((p) => !ctx.seen.people.has(p))) throw new Error('Search for these people first, and use the person_id from there')
        return suggest({ kind: 'tag_people', args: { person_ids, tags } })
      },
      found: () => 'waiting for you',
    }),
    define({
      name: 'suggest_insight_status',
      description: 'Suggest marking an insight as done or dismissing it. Only when the user asks for it.',
      shape: { insight_id: id, status: z.enum(['done', 'dismissed']) },
      label: () => 'Prepared a change to an insight',
      run: (args) => suggest({ kind: 'set_insight_status', args }),
      found: () => 'waiting for you',
    })]),
  ]
}
