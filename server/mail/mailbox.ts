import { createHash } from 'node:crypto'
import { nameFrom, type AddressBook } from '../device/people.ts'
import { checkDates, emptyDeviceBatch, type DeviceBatch, type Groups } from '../device/types.ts'
import { isSensitiveMail } from '../ingest/sensitive.ts'
import { skip } from '../ingest/sources/types.ts'
import type { Address, Mail } from './mime.ts'
import { letterText } from './reply.ts'

/** A mail to more people than this is an announcement, not a conversation. */
const MAX_PEOPLE = 10
/** So often has the same subject or the same start to come before it counts as written by a machine. */
const REPEATS = 3
/** So many mails from somebody who never answers anything are announcements, whatever they say. */
const ANNOUNCEMENTS = 10
const DAY_MS = 86_400_000

/** Which folder or label a mail is in, whatever the mail program calls it. */
export type Place = {
  leftOut?: 'spam' | 'trash' | 'draft'
  sent?: boolean
  /** The mail program sorted it under promotions, social, updates and the like. */
  automatic?: boolean
}

/**
 * The same for the same mail in every mail program, so that it can be recognised. The Message-ID itself often has the name of
 * a computer or company in it, so only its hash is kept.
 */
export function mailId(mail: Mail) {
  const id = /<([^<>]+)>/.exec(mail.get('message-id') ?? '')?.[1] ?? mail.get('message-id')
  const hash = (text: string) => createHash('sha256').update(text).digest('base64url').slice(0, 24)
  return id?.trim() ? hash(id.replace(/\s+/g, '')) : `x-${hash(['from', 'to', 'date', 'subject'].map((h) => mail.get(h) ?? '').join('\n'))}`
}

/** One spelling for an address. Gmail ignores dots and what comes after a plus sign. */
export function canonical(email: string) {
  const [local, domain] = [email.slice(0, email.lastIndexOf('@')), email.slice(email.lastIndexOf('@') + 1)]
  if (domain === 'gmail.com' || domain === 'googlemail.com') return `${local.replace(/\+.*/, '').replaceAll('.', '')}@gmail.com`
  return email
}

const NO_REPLY = /(?:^|[._+-])(?:no|do-?not|not?|never)[._-]?(?:reply|responder|respond|antwort(?:en)?)|noreply|donotreply|^(?:mailer-daemon|postmaster|bounces?|daemon|root|nobody|auto(?:mated|mailer|reply)?|system)(?:$|[._+-])|(?:^|[._+-])(?:notifications?|notify|alerts?|newsletters?|mailer|digest|unsubscribe|reminders?|robot|bot)(?:$|[._+-])/i
/** An address made for one conversation or one receiver, such as reply+a1b2c3d4e5@... Whoever wrote to it wrote to a program. */
const TOKEN = /[+=-][a-z0-9_=-]*(?:\d[a-z0-9]*){6,}|^[a-z]*(?:\d[a-z]*){12,}$|^[0-9a-f-]{20,}$|^.{45,}$/i
export const isMachine = (email: string) => NO_REPLY.test(local(email)) || TOKEN.test(local(email))
/** Shared by a team, so it isn't one person. */
const ROLE = /^(?:info|hello|hi|hey|contact|contacto?|kontakt|support|help(?:desk)?|service|customer[._-]?(?:service|care|support|success)|care|sales|billing|invoic(?:e|es|ing)|accounts?|accounting|payments?|receipts?|orders?|shipping|delivery|bookings?|reservations?|team|the[._-]?team|members?(?:hip)?|community|news|updates?|marketing|promo(?:tions?)?|offers?|deals?|events?|press|media|jobs|careers|recruit(?:ing|ment)|talent|hr|admin(?:istrator)?|office|legal|privacy|security|abuse|compliance|webmaster|feedback|survey|surveys|mail|email|e-?mails?|post|welcome|onboarding|verify|verification|confirm(?:ation)?s?|registration|register|login|account[._-]?\w*|enquir(?:y|ies)|inquir(?:y|ies)|rechnung(?:en)?|kundenservice|service[._-]\w+|statements?|e-?statements?|transactions?|tickets?|subscriptions?|store|shop)\d*$/i
const local = (email: string) => email.slice(0, email.lastIndexOf('@'))
export const isRole = (email: string) => ROLE.test(local(email).replace(/\+.*/, ''))

/** A return address made for this one mail, so that a program can see which ones could not be delivered. */
function hasTracedReturn(mail: Mail) {
  const path = /<([^<>]*)>/.exec(mail.get('return-path') ?? '')?.[1] ?? mail.get('return-path')?.trim()
  // Those that a forwarding service rewrote say nothing about the sender.
  if (!path || /\+caf_=|^srs\d?[=+-]|^prvs=/i.test(path)) return false
  return isMachine(path) || /=[\w.-]+\.\w+@/.test(path)
}

const ELSEWHERE = 'already in your Gmail export'
const BULK = 'newsletter or bulk mail'
const LIST = 'from a mailing list or group address (see --groups)'

/** The address of the list a mail came through, or an empty text if it doesn't say. Undefined for normal mail. */
function listOf(mail: Mail) {
  if (!mail.headers.has('list-id') && !mail.headers.has('list-post') && mail.get('precedence')?.trim().toLowerCase() !== 'list') return undefined
  const address = /<mailto:([^<>?]+)/i.exec(mail.get('list-post') ?? '')?.[1]
  return address ? canonical(address.trim().toLowerCase()) : ''
}

/** Why the headers say that no person wrote this, or undefined. True whoever sent it. */
function machineMade(mail: Mail) {
  const has = (name: string) => mail.headers.has(name)
  const precedence = mail.get('precedence')?.trim().toLowerCase()
  // Lists are looked at later, but what is bulk mail as well stays out.
  if (has('list-id') || has('list-post') || precedence === 'list') return has('feedback-id') || !has('x-google-group-id') && has('list-unsubscribe-post') ? BULK : undefined
  if (has('list-unsubscribe') || has('feedback-id') || has('x-campaign-id') || has('x-campaignid') || precedence === 'bulk') return BULK
  const auto = mail.get('auto-submitted')?.trim().toLowerCase()
  if ((auto && !/^no\b/.test(auto)) || has('x-autoreply') || has('x-autorespond') || precedence === 'junk' || precedence === 'auto_reply') return 'automatic answer or notification'
  if (/^\s*<\s*>/.test(mail.get('return-path') ?? '') || /^multipart\/report\b/i.test(mail.get('content-type') ?? '')) return 'automatic answer or notification'
  return undefined
}

const UNSUBSCRIBE = /\b(?:unsubscribe|opt[- ]out of|manage (?:your )?(?:email )?(?:preferences|notifications|subscriptions?)|email preferences|you(?:'re| are) receiving this|you received this (?:e-?mail|message) because|this is an automat(?:ed|ic)|do not reply to this|abmelden|abbestellen|automatisch (?:erstellt|generiert)|se désabonner|darse de baja|cancelar inscrição|disiscriviti|отписаться)\b/i
/** Without numbers and prefixes, so that "Order 123 shipped" and "Order 456 shipped" are the same. */
const shape = (text: string) => text.toLowerCase().replace(/^(?:(?:re|fwd?|aw|wg|sv|tr|rv|antw)\s*:\s*)+/, '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 60)
const IS_REPLY = /^\s*(?:re|aw|sv|antw|rv|res|回复|答复|回覆|ответ|ynt|odp|vs)\s*(?:\[\d+\])?\s*[:：]/i
const IS_FORWARD = /^\s*(?:fwd?|wg|tr|enc|i|rv|转发|轉寄|пересл)\s*[:：]/i

type Found = {
  id: string
  from: Address
  /** Everyone it went to, in To and Cc, once each. */
  to: Address[]
  /** How many of them are in To and not in Cc. They come first. */
  direct: number
  subject: string
  /** Whether it starts a conversation, so that its subject is worth keeping. */
  opens: boolean
  parent?: string
  sent: boolean
  sentAt: Date
  text: string
  sensitive: boolean
  /** Older versions kept less of its text. */
  repair: boolean
  /** The address of the mailing list it came through. */
  list?: string
  /** Which of your accounts it was in, as `add` got it. */
  account: string
  /** Why it may be automatic. Doesn't count for somebody you wrote to. */
  doubt?: string
}

export type MailOptions = {
  book?: AddressBook
  /** ISO 8601. */
  since?: string
  /** Also mail with more than ten people on it, and what people you wrote to sent to mailing lists. */
  groups?: Groups
  /** Only people you wrote to yourself. */
  answered?: boolean
  /** Also shared addresses such as support@, and people whose mail looks automatic. */
  wide?: boolean
  /** Addresses you left out. */
  without?: Set<string>
  /** More addresses of your own. */
  me?: string[]
}

/** So many mails of one person have to end with the same line, and so large a share of them, before it counts as a signature. */
const SAME_END = 5
const SAME_END_SHARE = 0.2
const END_LINES = 10

/** Cuts the lines somebody ends most mails with. Mail programs don't mark every signature as one. */
function cutSameEnds(mails: Found[]) {
  const bySender = new Map<string, Found[]>()
  for (const m of mails) bySender.set(canonical(m.from.email), [...(bySender.get(canonical(m.from.email)) ?? []), m])
  const ends = new Map<Found, string>()
  for (const own of bySender.values()) {
    if (own.length < SAME_END) continue
    const lines = new Map<string, number>()
    for (const m of own) for (const l of new Set(m.text.split('\n').slice(-END_LINES).map((l) => l.trim()).filter(Boolean))) count(lines, l)
    const same = (l: string) => !l.trim() || (lines.get(l.trim())! >= Math.max(SAME_END, own.length * SAME_END_SHARE))
    for (const m of own) {
      const text = m.text.split('\n')
      let end = text.length
      while (end > 0 && text.length - end < END_LINES && same(text[end - 1])) end--
      // "Thanks!" every time is still an answer.
      if (end > 0 && end < text.length) ends.set(m, text.slice(0, end).join('\n').trimEnd())
    }
  }
  return ends
}

const count = (counts: Map<string, number>, key: string) => counts.set(key, (counts.get(key) ?? 0) + 1)

/**
 * Collects mails from any mail program and decides whom they are a conversation with. First everything is read, because only then
 * is it known who you wrote to.
 */
export class Mailbox {
  readonly #found: Found[] = []
  readonly #seen = new Set<string>()
  readonly #own = new Map<string, number>()
  /** Where mail was delivered to. Not only yours: also the lists you are on. */
  readonly #delivered = new Set<string>()
  /** Per account, how often mail in it was delivered to an address, and how often it was sent from one, as they are written there. */
  readonly #addresses = new Map<string, { delivered: Map<string, number>; sent: Map<string, number> }>()
  /** Addresses that are a list or a group of people. */
  readonly #lists = new Set<string>()
  readonly #authors = new Map<string, string>()
  readonly #elsewhere?: ReadonlySet<string>
  /** Whom the mails went to that you sent and another export has. */
  readonly #sentElsewhere: string[][] = []
  readonly skipped: Record<string, number> = {}
  /** Kinds of files, by the first half of their type. */
  readonly attachments: Record<string, number> = {}
  total = 0

  /** Takes the ids of mails that another export already has. */
  constructor(elsewhere?: ReadonlySet<string>) {
    this.#elsewhere = elsewhere
  }

  /** Hashes of every mail that was seen, also of those left out. */
  get ids(): ReadonlySet<string> {
    return this.#seen
  }

  #skip(reason: string) {
    this.skipped[reason] = (this.skipped[reason] ?? 0) + 1
  }

  /** Throws nothing: a broken mail is counted and left out. */
  add(mail: Mail, receivedAt: Date, place: Place, account = '') {
    this.total++
    const id = mailId(mail)
    if (this.#seen.has(id)) return this.#skip('the same mail again')
    this.#seen.add(id)
    const elsewhere = this.#elsewhere?.has(id) === true
    if (place.leftOut) return this.#skip(elsewhere ? ELSEWHERE : { spam: 'spam', trash: 'in the trash', draft: 'draft' }[place.leftOut])
    const [from] = mail.addresses('from')
    if (!from) return this.#skip(elsewhere ? ELSEWHERE : 'no readable sender')
    if (!this.#addresses.has(account)) this.#addresses.set(account, { delivered: new Map(), sent: new Map() })
    const addresses = this.#addresses.get(account)!
    if (place.sent) {
      count(this.#own, canonical(from.email))
      count(addresses.sent, from.email.toLowerCase())
    }
    for (const a of mail.addresses('delivered-to')) {
      this.#delivered.add(canonical(a.email))
      count(addresses.delivered, a.email.toLowerCase())
    }
    this.#authors.set(id, canonical(from.email))
    const list = listOf(mail)
    if (list) this.#lists.add(list)
    // Not taken in twice, but it still says which addresses are yours and whom you write to.
    if (elsewhere) {
      if (place.sent) this.#sentElsewhere.push([...mail.addresses('to'), ...mail.addresses('cc')].map((a) => canonical(a.email)))
      return this.#skip(ELSEWHERE)
    }
    const machine = machineMade(mail)
    if (machine) return this.#skip(machine)
    if (isMachine(from.email) && !place.sent) return this.#skip('from an address nobody reads (no-reply)')

    if (list !== undefined && isRole(from.email) && !place.sent) return this.#skip(LIST)

    const body = mail.body()
    if (body.types.has('text/calendar') || body.types.has('application/ics')) return this.#skip('calendar invitation')
    if (body.types.has('multipart/encrypted') || body.types.has('application/pkcs7-mime') || body.types.has('application/x-pkcs7-mime')) return this.#skip('encrypted')
    const letter = letterText(body)
    const subject = mail.text('subject')
    // What a mail program sends when you click its "Unsubscribe".
    if (place.sent && (/^\W*unsubscribe\b/i.test(subject) || (letter.text.length < 200 && /\bunsubscribe\b/i.test(letter.text)))) return this.#skip('from you to an automatic address')
    if (!letter.text) return this.#skip(letter.forwarded || IS_FORWARD.test(subject) ? 'only forwarded something' : 'no text of its own')

    const direct = mail.addresses('to')
    const seen = new Set<string>()
    const to = [...direct, ...mail.addresses('cc')].filter((a) => !seen.has(canonical(a.email)) && seen.add(canonical(a.email)))
    const parent = /<[^<>]+>/.exec(mail.get('in-reply-to') ?? '')?.[0] ?? /<[^<>]+>\s*$/.exec(mail.get('references') ?? '')?.[0]
    const whole = `${body.plain ?? ''}\n${body.html ?? ''}`
    const doubt = place.automatic ? 'sorted as promotion, update or the like'
      : hasTracedReturn(mail) || UNSUBSCRIBE.test(whole.slice(0, 300_000)) ? 'looks automatic, and you never wrote to them'
      : undefined
    const written = new Date(mail.get('date') ?? '')
    // The date is up to the sender's computer. If it is far from when the mail came in, that one is right.
    const sentAt = Math.abs(written.getTime() - receivedAt.getTime()) < 7 * DAY_MS ? written : Number.isNaN(receivedAt.getTime()) ? written : receivedAt
    if (Number.isNaN(sentAt.getTime())) return this.#skip('unreadable date')
    for (const type of body.attachments) {
      const kind = type.split('/')[0]
      this.attachments[kind] = (this.attachments[kind] ?? 0) + 1
    }
    this.#found.push({
      id, from, to, direct: Math.min(direct.length, to.length), subject, opens: !parent && !IS_REPLY.test(subject),
      parent: parent && createHash('sha256').update(parent.slice(1, -1).replace(/\s+/g, '')).digest('base64url').slice(0, 24),
      sent: place.sent === true, sentAt, text: letter.text, doubt, list, account,
      repair: letter.kept, sensitive: isSensitiveMail(`${subject}\n${letter.text}`),
    })
  }

  /** Your own addresses: those on mail you sent, unless it is hardly ever and nothing ever arrives there, such as on a mail somebody else sent for you. */
  own(more: string[] = []) {
    const most = Math.max(0, ...this.#own.values())
    const sure = [...this.#own].filter(([address, n]) => n >= Math.min(5, most) || this.#delivered.has(address)).map(([address]) => address)
    return new Set([...sure, ...more.map((e) => canonical(e.trim().toLowerCase()))])
  }

  /**
   * The address of an account: the one of yours that its mail is delivered to, because you can also send from another one. If the mail doesn't
   * say, the one you send from most. Undefined if nothing in it is from or to you.
   */
  handleOf(account = '', more: string[] = []) {
    const own = this.own(more)
    const { delivered, sent } = this.#addresses.get(account) ?? { delivered: new Map<string, number>(), sent: new Map<string, number>() }
    const total = (counts: Map<string, number>, key: string) => [...counts].reduce((sum, [address, n]) => sum + (canonical(address) === key ? n : 0), 0)
    const mine = [...new Set([...delivered.keys(), ...sent.keys()].map(canonical))].filter((a) => own.has(a))
    const [best] = mine.map((key) => ({ key, delivered: total(delivered, key), sent: total(sent, key) })).sort((a, b) => b.delivered - a.delivered || b.sent - a.sent)
    // As it is written most, because Google wants to have the dots where they are.
    return best && [...delivered, ...sent].filter(([a]) => canonical(a) === best.key && !a.includes('+')).sort((a, b) => b[1] - a[1])[0]?.[0]
  }

  toBatch(app: string, source: string, options: MailOptions = {}): DeviceBatch {
    const { book, since, answered, wide, without } = options
    const groups = (options.groups ?? 'none') !== 'none'
    const batch = emptyDeviceBatch()
    batch.skipped = { ...this.skipped }
    const own = this.own(options.me)
    const isOwn = (a: Address) => own.has(canonical(a.email))
    const mine = (m: Found) => m.sent || isOwn(m.from)

    const wroteTo = new Set<string>()
    const shapes = new Map<string, number>()
    const opened = new Map<string, number>()
    const answers = new Set<string>()
    for (const to of this.#sentElsewhere) if (new Set(to).size <= MAX_PEOPLE) for (const a of to) if (!isMachine(a) && !this.#lists.has(a)) wroteTo.add(a)
    for (const m of this.#found) {
      if (mine(m)) {
        if (m.to.length <= MAX_PEOPLE) for (const a of m.to) if (!isMachine(a.email) && !this.#lists.has(canonical(a.email))) wroteTo.add(canonical(a.email))
      } else {
        const from = canonical(m.from.email)
        if (m.opens) {
          count(opened, from)
          count(shapes, `${from}\n${shape(m.subject)}`)
        } else answers.add(from)
        count(shapes, `${from}\n\n${shape(m.text)}`)
      }
    }

    /** By the name they use themselves most often, not the one somebody else has for them. */
    const names = new Map<string, Map<string, number>>()
    const nameOf = (a: Address, weight: number) => {
      if (!a.name || a.name.includes('@')) return
      const key = canonical(a.email)
      const known = names.get(key) ?? new Map<string, number>()
      names.set(key, known.set(a.name, (known.get(a.name) ?? 0) + weight))
    }

    /** Whom a mail is a conversation with, or why it is not one. */
    const partner = (m: Found): { with: Address } | { reason: string } => {
      const others = m.to.filter((a) => !isOwn(a))
      if (mine(m)) {
        if (!others.length) return { reason: 'from you to yourself' }
        if (m.to.length > MAX_PEOPLE && !groups) return { reason: 'to more than ten people (see --groups)' }
        const people = others.filter((a) => !this.#lists.has(canonical(a.email)))
        if (!people.length) return { reason: 'from you to a mailing list or group address' }
        // Written to one person, whoever else gets a copy: the only one, the one who is answered, or the only one in To.
        const answeredTo = m.parent && this.#authors.get(m.parent)
        const first = m.to.slice(0, m.direct).filter((a) => people.includes(a))
        const to = people.length === 1 ? people[0] : people.find((a) => canonical(a.email) === answeredTo) ?? (first.length === 1 ? first[0] : undefined)
        if (!to) return { reason: 'from you to several people at once' }
        if (isMachine(to.email)) return { reason: 'from you to an automatic address' }
        if (!wide && isRole(to.email)) return { reason: 'with a shared address like support@ (see --wide)' }
        return { with: to }
      }
      const from = canonical(m.from.email)
      const known = wroteTo.has(from)
      // An address of your own can be a group too, such as you@company, and then every mail to it comes through a list.
      const viaList = m.list !== undefined && !own.has(m.list)
      if (this.#lists.has(from) || (viaList && !(groups && known))) return { reason: LIST }
      if (!wide && isRole(from)) return { reason: 'with a shared address like support@ (see --wide)' }
      if (!known) {
        if (answered) return { reason: 'from somebody you never wrote to (--answered)' }
        if (!wide && m.doubt) return { reason: m.doubt }
        if (!wide && opened.get(from)! >= ANNOUNCEMENTS && !answers.has(from)) return { reason: 'looks automatic, and you never wrote to them' }
        if (!wide && (shapes.get(`${from}\n${shape(m.subject)}`)! >= REPEATS || shapes.get(`${from}\n\n${shape(m.text)}`)! >= REPEATS)) return { reason: 'looks automatic, and you never wrote to them' }
        if (others.length === m.to.length) return { reason: 'not addressed to you, by somebody you never wrote to' }
      }
      if (m.to.length > MAX_PEOPLE && !(groups && known)) return { reason: 'to more than ten people (see --groups)' }
      return { with: m.from }
    }

    const ends = cutSameEnds(this.#found)
    const kept: { m: Found; id: string; others: number }[] = []
    const handles = new Map([...this.#addresses.keys()].map((key) => [key, this.handleOf(key, options.me) ?? (key || undefined)]))
    const totals = new Map<string, number>()
    const emails = new Map<string, string>()
    for (const m of this.#found) {
      nameOf(m.from, 100)
      for (const a of m.to) nameOf(a, 1)
      const found = partner(m)
      if ('reason' in found) {
        skip(batch, found.reason)
        continue
      }
      const id = canonical(found.with.email)
      count(totals, id)
      if (without?.has(id)) skip(batch, 'in a chat you left out')
      else if (m.sensitive) skip(batch, 'security code, bank, health or other sensitive mail')
      else if (since && m.sentAt.toISOString() < since) skip(batch, 'older than --since')
      else {
        if (!emails.has(id)) emails.set(id, found.with.email)
        kept.push({ m, id, others: m.to.filter((a) => !isOwn(a) && canonical(a.email) !== id).length })
      }
    }

    const nameFor = (id: string) => {
      const said = [...(names.get(id) ?? [])].sort((a, b) => b[1] - a[1]).map(([name]) => name)
      const contact = book?.find(id)
      return nameFrom(id, contact && { name: contact.name, nameSource: 'contacts' }, ...said.map((name) => ({ name, nameSource: 'profile' as const })))
    }
    for (const [id, email] of emails) {
      const contact = book?.find(id) ?? book?.find(email)
      const named = nameFor(id)
      batch.people.push({ source, id, ...named, company: contact?.company, role: contact?.role, email, phones: [], emails: [...new Set([email, id])] })
      const maybe = contact || named.nameSource === 'none' ? undefined : book?.maybe(named.name)
      if (maybe) batch.maybeSame.push({ id, contact: maybe.id, name: named.name })
    }
    const used = [...new Set(kept.map(({ m }) => handles.get(m.account)))]
    batch.accounts = used.flatMap((handle) => (handle ? [{ source, handle }] : []))
    for (const { m, id, others } of kept) {
      // Only what the mail itself says goes into its text, so that it is the same in every export.
      const head = [m.opens && m.subject ? `Subject: ${m.subject.slice(0, 300)}` : '', others ? `(also to ${others} ${others === 1 ? 'other person' : 'others'})` : ''].filter(Boolean).join('\n')
      batch.messages.push({ source, id: m.id, personId: id, fromMe: mine(m), body: [head, ends.get(m) ?? m.text].filter(Boolean).join('\n\n'), sentAt: m.sentAt.toISOString(), ...(m.repair && { repair: true }), ...(used.length > 1 && { account: handles.get(m.account) }) })
    }
    batch.chats = [...totals].map(([id, messages]) => ({ id, name: nameFor(id).name, group: false, messages }))
    batch.own = [...own]
    checkDates(app, batch.messages)
    return batch
  }
}
