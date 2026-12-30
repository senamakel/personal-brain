import type { Db } from './db.ts'

export type OpenIn = { app: string; label: string; url: string }
type Someone = { source: string; external_id: string | null; email: string | null; phone?: string | null; /** Your own address, for Gmail */ account?: string | null }

const PHONE = /^\+\d{6,15}$/
// Nothing that could add a subject, a copy or another address to the link.
const EMAIL = /^[^\s@?&#,;:/\\<>"%]+@[^\s@?&#,;:/\\<>"%]+$/

const mail = (address: string): OpenIn => ({ app: 'email', label: 'Write an email', url: `mailto:${address}` })
const text = (phone: string): OpenIn => ({ app: 'imessage', label: 'Open in Messages', url: `sms:${phone}` })

/** Where you can go on talking to somebody: their profile or your chat, in the app they are from. Null if there is no such address. */
export function openIn({ source, external_id: id, email, phone, account }: Someone): OpenIn | null {
  if (source === 'linkedin') return id && !/^\.*$/.test(id) ? { app: source, label: 'Open LinkedIn profile', url: `https://www.linkedin.com/in/${encodeURIComponent(id)}/` } : null
  if (source === 'whatsapp') return id && PHONE.test(id) ? { app: source, label: 'Open WhatsApp chat', url: `whatsapp://send?phone=${id.slice(1)}` } : null
  if (source === 'slack') {
    const [, team, user] = id?.match(/^(\w+):(\w+)$/) ?? []
    return user ? { app: source, label: 'Open in Slack', url: `slack://user?team=${team}&id=${user}` } : null
  }
  // Somebody signed in to several Google accounts would otherwise get whichever comes first.
  const mailbox = account && EMAIL.test(account) ? `?authuser=${encodeURIComponent(account)}` : ''
  if (source === 'gmail') return id && EMAIL.test(id) ? { app: source, label: 'Open mails in Gmail', url: `https://mail.google.com/mail/${mailbox}#search/${encodeURIComponent(`from:${id} OR to:${id}`)}` } : null
  if (source === 'imessage' && id && EMAIL.test(id)) return { app: source, label: 'Open in Messages', url: `imessage:${id}` }
  // An address or a number is all the others have.
  for (const known of [id, email, phone]) {
    if (known && EMAIL.test(known)) return mail(known)
    if (known && PHONE.test(known)) return text(known)
  }
  return null
}

/** The account of yours the latest mail with somebody came through, or else one that knows them. On a connection from forAi no account has an address. */
export const mailboxOf = (db: Db, person: number) =>
  db.prepare(`SELECT handle FROM accounts WHERE id = coalesce((SELECT account_id FROM direct_messages WHERE person_id = ?1 AND account_id IS NOT NULL ORDER BY sent_at DESC LIMIT 1),
    (SELECT min(account_id) FROM person_accounts WHERE person_id = ?1))`).get(person)?.handle as string | null | undefined

/**
 * The same for a row of "people". The number from their address book is only looked for if nothing else fits. The link holds your own address if you
 * give it as `account`, so never do that for anything a model reads.
 */
export function openInOf(db: Db, { id, source, external_id, email }: Omit<Someone, 'phone' | 'account'> & { id: number }, account?: string | null) {
  const known = { source, external_id, email, account }
  return openIn(known)
    ?? openIn({ ...known, phone: db.prepare("SELECT value FROM facts WHERE person_id = ? AND kind = 'phone' AND message_id IS NULL ORDER BY id LIMIT 1").get(id)?.value as string | undefined })
}
