import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'csv-parse/sync'
import { emptyBatch, skip, type Source } from './types.ts'

type Row = Record<string, string>

/** Reads a CSV, ignoring any notes LinkedIn puts above the header row. */
function readCsv(path: string, firstColumn: string): Row[] {
  if (!existsSync(path)) return []
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  const header = text.search(new RegExp(`^"?${firstColumn}"?,`, 'm'))
  if (header < 0) throw new Error(`${path}: no "${firstColumn}" column, is this a LinkedIn export?`)
  return parse(text.slice(header), { columns: true, relax_column_count: true, skip_empty_lines: true })
}

/** https://www.linkedin.com/in/Some-One/ -> some-one */
function profileId(url: string | undefined) {
  const slug = url?.match(/\/in\/([^/?#\s]+)/)?.[1]
  if (!slug) return undefined
  try {
    return decodeURIComponent(slug).toLowerCase()
  } catch {
    return slug.toLowerCase()
  }
}

/** Reads the folder you get from unzipping LinkedIn's "Get a copy of your data" export. */
export const linkedin: Source = {
  name: 'linkedin',
  detect: (path) => ['Connections.csv', 'messages.csv'].some((f) => existsSync(join(path, f))),
  read(path, options) {
    const batch = emptyBatch()
    const source = 'linkedin'

    for (const row of readCsv(join(path, 'Connections.csv'), 'First Name')) {
      const id = profileId(row['URL'])
      const name = `${row['First Name']} ${row['Last Name']}`.trim()
      if (!id || !name) {
        skip(batch, 'connection without a profile')
        continue
      }
      batch.people.push({
        source,
        id,
        name,
        company: row['Company'] || undefined,
        role: row['Position'] || undefined,
        email: row['Email Address'] || undefined,
      })
    }

    const [profile] = readCsv(join(path, 'Profile.csv'), 'First Name')
    const me = options.me ?? (profile && `${profile['First Name']} ${profile['Last Name']}`.trim())
    const rows = readCsv(join(path, 'messages.csv'), 'CONVERSATION ID')
    if (rows.length === 0) return batch

    if (!me) throw new Error('No Profile.csv in the export. Pass --me "Your Name" as shown on LinkedIn.')
    const isMe = (name: string) => name.trim().toLowerCase() === me.toLowerCase()
    if (!rows.some((r) => isMe(r['FROM']) || isMe(r['TO'])))
      throw new Error(`"${me}" is not in messages.csv. Pass --me with your name as shown there.`)

    // The address of your profile is only in the messages, as sender or as the only one who received something.
    const mine = profileId(rows.find((r) => isMe(r['FROM']) && profileId(r['SENDER PROFILE URL']))?.['SENDER PROFILE URL']
      ?? rows.find((r) => isMe(r['TO']) && profileId(r['RECIPIENT PROFILE URLS']))?.['RECIPIENT PROFILE URLS'])
    if (mine) batch.accounts = [{ source, handle: mine, name: me }]

    /** Conversations with more than one other person. Their messages say nothing about how close you are to whoever wrote them. */
    const inGroup = new Map<string, { name?: string; members: number; people: Set<string> }>()
    const recipientsOf = (row: Row) => (row['RECIPIENT PROFILE URLS'] ?? '').split(',').filter((u) => u.trim())
    for (const row of rows) {
      const recipients = recipientsOf(row)
      if (recipients.length < 2) continue
      const group = inGroup.get(row['CONVERSATION ID']) ?? { members: 0, people: new Set() }
      inGroup.set(row['CONVERSATION ID'], { name: row['CONVERSATION TITLE']?.trim() || group.name, members: Math.max(group.members, recipients.length + 1), people: group.people })
    }

    const known = new Set(batch.people.map((p) => p.id))
    for (const row of rows) {
      const body = row['CONTENT']?.trim()
      // Older messages can still have the name you had then.
      const fromMe = isMe(row['FROM']) || (mine !== undefined && profileId(row['SENDER PROFILE URL']) === mine)
      const recipients = recipientsOf(row)
      const group = inGroup.get(row['CONVERSATION ID'])
      const sentAt = new Date(row['DATE'].replace(' UTC', 'Z').replace(' ', 'T'))
      const id = profileId(fromMe ? recipients[0] : row['SENDER PROFILE URL'])

      if (row['FOLDER'] === 'SPAM') skip(batch, 'in the spam folder')
      else if (!body) skip(batch, 'empty')
      else if (fromMe && group) skip(batch, 'my message to a group')
      else if (!id) skip(batch, 'no profile (ads, deleted accounts)')
      else if (Number.isNaN(sentAt.getTime())) skip(batch, 'unreadable date')
      else {
        if (!known.has(id)) {
          known.add(id)
          batch.people.push({ source, id, name: (fromMe ? row['TO'] : row['FROM']).trim() || id })
        }
        // The export has no message ids, so derive one from the content. After a change of name it is another one, which importBatch knows.
        const hash = createHash('sha256')
          .update(JSON.stringify([row['CONVERSATION ID'], row['DATE'], row['FROM'], body]))
          .digest('hex')
        group?.people.add(id)
        batch.messages.push({ source, id: hash, personId: id, ...(group && { groupId: row['CONVERSATION ID'] }), fromMe, body, sentAt: sentAt.toISOString() })
      }
    }
    const groups = [...inGroup].filter(([, g]) => g.people.size)
    if (groups.length) batch.groups = groups.map(([id, g]) => ({ source, id, name: g.name ?? 'Group without a name', members: g.members, people: [...g.people] }))
    return batch
  },
}
