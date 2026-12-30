import { parseArgs } from 'node:util'
import { openDb } from '../db.ts'
import { findPeople, personMarkdown } from './person.ts'

const USAGE = `Usage: pnpm person <id or name> [--messages <n>]

Prints everything about one person as Markdown, with their latest messages (100 unless you say otherwise).`

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { messages: { type: 'string', default: '100' }, help: { type: 'boolean', short: 'h' } },
  })
  const who = positionals.join(' ').trim()
  const messages = Number(values.messages)
  if (values.help) console.log(USAGE)
  else if (!who) throw new Error(USAGE)
  else if (!(Number.isInteger(messages) && messages >= 0)) throw new Error('--messages must be a whole number')
  else {
    const db = openDb()
    const found = findPeople(db, who)
    if (found.length === 0) throw new Error(`Nobody found for "${who}". What this prints is made for AI models, so it leaves out people you keep away from AI, and sources that are switched off.`)
    // An id is exact. A name can fit several people.
    if (found.length > 1 && String(found[0].id) !== who)
      throw new Error(`Several people fit. Use an id:\n${found.map((p) => `  ${p.id}  ${p.name} (${p.source})`).join('\n')}`)
    console.log(personMarkdown(db, found[0].id, messages))
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
}
