import { createHash } from 'node:crypto'
import { emptyDeviceBatch } from '../device/types.ts'
import { estimateTokens } from '../documents/text.ts'
import { HIDDEN_SECRET, hideSecrets } from '../ingest/secrets.ts'
import { skip, type NoteIn } from '../ingest/sources/types.ts'
import { canonical } from '../mail/mailbox.ts'
import { bare, CODES, toMarkdown, type Block } from '../notion/blocks.ts'
import { EMAIL, MOST_CHARS } from '../notion/pages.ts'
import { namesSecretThing as namesSecret } from '../notion/under.ts'
import { isPrivate as hasPrivate } from '../props.ts'

// What notes from Keep and documents from Drive have in common. Whether a model may read them is not decided here: that is
// importNotes in server/ingest/notes.ts, the same for every app.

const NAMED = [
  /\.(?:env(?:\.\w+)?|pem|p12|pfx|p8|kdbx?|ppk|jks|keystore|otpauth\w*|asc|gpg|pgp|ovpn|1pux|1pif|opvault|agilekeychain|wallet|pub)$/i,
  /(?<!\p{L})(?:passwords?|passwort|passwörter|kennwörter|contraseñas?|credentials?|creds|logins|(?:recovery|back-?up|2fa|two-factor) (?:phrases?|codes?|keys?)|seed phrases?|mnemonics?|(?:private|api|access|ssh) keys?|secrets|id (?:rsa|dsa|ecdsa|ed25519)|htpasswd|lastpass|1password|bitwarden|dashlane|keepass)(?!\p{L})/iu,
]
/** Whether a file is called like one that keeps passwords or keys. */
export const namedCredentials = (path: string) => NAMED[0].test(path) || NAMED[1].test(path.replace(/[_\s.-]+/g, ' '))

/** Whether a text is mostly secrets: what is around them says which account they are for, so nothing of it is kept. */
function mostlySecrets(blocks: Block[], clean: string) {
  for (const b of blocks) {
    if (b.kind !== 'table') continue
    // A table with a column of passwords and one of what they are for
    for (const [y, row] of b.rows.entries())
      for (const [x, name] of row.entries()) if (namesSecret(bare(name)) && row.filter((c) => c.trim()).length > 1 && b.rows.slice(y + 1).filter((r) => r[x]?.trim()).length >= 3 && (row.length > 2 || (y === 0 && x > 0))) return true
  }
  const lines = clean.split('\n').filter((l) => l.trim())
  const hidden = clean.split(HIDDEN_SECRET).length - 1
  if (!hidden) return false
  const letters = clean.replaceAll(HIDDEN_SECRET, '').replace(/[^\p{L}]/gu, '').length
  return letters < 40 || (hidden >= 5 && lines.filter((l) => l.includes(HIDDEN_SECRET)).length >= lines.length / 3)
}

/**
 * The header of a table can come after a title, and then what is below "Password" is one too. And a table of two columns
 * often has no header at all: then the first row can be "Wifi password | ...".
 */
const hideColumns = (b: Block): Block => {
  if (b.kind !== 'table') return b
  const secret = new Set<number>()
  return { ...b, rows: b.rows.map((row, y) => {
    const out = row.map((c, x) => (c.trim() && (secret.has(x) || (y === 0 && x === 1 && row.length === 2 && namesSecret(bare(row[0])) && !namesSecret(bare(c)))) ? HIDDEN_SECRET : c))
    if (row.filter((c) => c.trim()).length > 2) row.forEach((c, x) => namesSecret(bare(c)) && secret.add(x))
    return out
  }) }
}

/** Plain text or Markdown as blocks, so that tables and lines such as "Password" are seen for what they are. */
export function textBlocks(text: string): Block[] {
  return text.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/).flatMap((part): Block[] => {
    const lines = part.split('\n').filter((l) => l.trim())
    if (!lines.length) return []
    if (lines.every((l) => l.includes(' | ') || /^\s*\|.*\|\s*$/.test(l))) {
      const rows = lines.filter((l) => !/^[\s:|-]+$/.test(l)).map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
      return rows.length ? [{ kind: 'table', rows, header: true }] : []
    }
    const heading = lines.length > 1 && lines.some((l) => namesSecret(bare(l)) || (l.length < 80 && CODES.test(l)))
    return heading ? lines.map((text) => ({ kind: 'text', text })) : [{ kind: 'text', text: part }]
  })
}

type Item = {
  /** What stays the same in every export. Only a hash of it is kept. */
  key: string
  title: string
  blocks: Block[]
  createdAt: Date
  editedAt: Date
  path?: string
  /** Email addresses that are not in the text */
  people?: string[]
  /** Whether it has a label "private". Left out if the app has no labels. */
  private?: boolean
}

/** Collects notes of one source, and says what was left out and why. */
export function collect(source: string, app: string, { since, own }: { since?: string; own: Set<string> }) {
  const batch = emptyDeviceBatch()
  const seen = new Map<string, NoteIn>()
  const linked = new Set<string>()
  const [n, now] = [(value: number) => value.toLocaleString('en'), Date.now()]
  let [hidden, tokens, cut] = [0, 0, 0]
  return {
    batch,
    /** Whether it was taken. */
    add({ key, title, blocks, createdAt, editedAt, path, people = [], private: isPrivate }: Item) {
      const leave = (reason: string) => (skip(batch, reason), false)
      const edited = new Date(Math.min(editedAt.getTime(), now)).toISOString()
      if (since && edited < since) return leave('not edited since --since')
      // Twice as much as is kept, so that no secret is cut in half and missed.
      const columns = blocks.map(hideColumns)
      const plain = hideSecrets(toMarkdown(columns).slice(0, 2 * MOST_CHARS))
      const name = title.replace(/\s+/g, ' ').trim()
      if (!plain && !name) return leave('empty')
      if (mostlySecrets(blocks, `${hideSecrets(name)}\n${plain}`)) return leave('passwords, keys or codes and hardly anything else')
      // A title such as "Wifi password" says what is below it. The note stays, so that importing again replaces one that was stored before this was known.
      const text = hideSecrets(toMarkdown(columns, name).slice(0, 2 * MOST_CHARS))
      const body = text.length > MOST_CHARS ? `${text.slice(0, MOST_CHARS)}\n\n(The rest is only in ${app})` : text
      const same = createHash('sha256').update(source === 'google-keep' ? `${name}\n${plain}` : plain).digest('hex')
      const twin = seen.get(same)
      if (twin) {
        // Private in one place is private: only one of them is kept.
        if (isPrivate || hasPrivate({ title: name, body, props: { path } })) twin.private = true
        return leave('the same text as another one')
      }
      if (text.length > MOST_CHARS) cut++
      hidden += body.split(HIDDEN_SECRET).length - 1
      tokens += estimateTokens(body)
      const mentions = [...new Set([...people, ...(body.match(EMAIL) ?? [])].map((e) => e.toLowerCase()))].filter((e) => !own.has(canonical(e))).slice(0, 200)
      for (const e of mentions) linked.add(e)
      const note: NoteIn = {
        // Short enough not to look like a key, which would be cut out.
        source, id: createHash('sha256').update(key).digest('hex').slice(0, 32), title: (hideSecrets(name) || 'Untitled').slice(0, 200), body,
        createdAt: new Date(Math.min(createdAt.getTime(), now)).toISOString(), editedAt: edited, ...(path && { path }), ...(mentions.length && { mentions }), ...(isPrivate !== undefined && { private: isPrivate }),
      }
      seen.set(same, note)
      batch.notes!.push(note)
      return true
    },
    done(...remarks: string[]) {
      const dates = batch.notes!.map((x) => x.editedAt!).sort()
      if (dates.length) batch.remarks = [
        ...remarks,
        `last edited from ${dates[0].slice(0, 10)} to ${dates.at(-1)!.slice(0, 10)}`,
        ...(cut ? [`${n(cut)} of them are longer than ${n(MOST_CHARS)} characters and only their start is kept`] : []),
        `${n(hidden)} passwords, keys and codes replaced with ${HIDDEN_SECRET}`,
        `${n(linked.size)} email addresses in them. Whoever in your brain has exactly that address gets linked`,
        `All of their text is about ${n(tokens)} tokens`,
      ]
      return batch
    },
  }
}
