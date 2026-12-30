import { join } from 'node:path'
import { skip, type EventIn } from '../../ingest/sources/types.ts'
import { cleanName, nameFromEmail, toHandle } from '../people.ts'
import { around, fromWallClock, type Unit } from '../repeats.ts'
import { DeviceError, openCopy, requireColumns } from '../snapshot.ts'
import { checkDates, emptyDeviceBatch, fromApple, type DeviceSource } from '../types.ts'
import { readMyEmails } from './contacts.ts'

const FILE = 'Library/Group Containers/group.com.apple.calendar/Calendar.sqlitedb'
const TABLES = {
  CalendarItem: ['ROWID', 'summary', 'start_date', 'start_tz', 'end_date', 'all_day', 'calendar_id', 'orig_item_id', 'orig_date', 'organizer_id', 'self_attendee_id', 'status', 'privacy_level', 'unique_identifier', 'hidden', 'entity_type'],
  Participant: ['ROWID', 'entity_type', 'type', 'status', 'identity_id', 'owner_id', 'email', 'phone_number', 'is_self'],
  Identity: ['display_name'],
  Calendar: ['ROWID', 'store_id', 'self_identity_email', 'owner_identity_email', 'sharing_status'],
  Store: ['ROWID', 'type', 'disabled'],
  Recurrence: ['owner_id', 'frequency', 'interval', 'count', 'end_date', 'specifier'],
  ExceptionDate: ['owner_id', 'date'],
}
const EVENT = 2
const CANCELLED = 3
/** On this Mac, Exchange, CalDAV (Google and iCloud) and MobileMe. Not subscriptions, birthdays or what Siri found in other apps. */
const ACCOUNTS = [0, 1, 2, 3]
const ORGANIZER = 8
/** The same order as in iCalendar: 0 no answer, 1 accepted, 2 declined, 3 maybe, 7 waiting. */
const ACCEPTED = 1
const DECLINED = 2
const ROOM = 2
const RESOURCE = 3
const UNITS: Record<number, Unit> = { 1: 'daily', 2: 'weekly', 3: 'monthly', 4: 'yearly' }
/** Up to eight around one table. You can be in a meeting of thirty without a word to most of them. */
export const MOST_MET = 7
/** From here on it is a mailing list, and says nothing about any of them. */
export const MOST_LINKED = 20

/** Rooms, shared calendars, mailing robots and assistants that write the minutes. */
const NOBODY = /@(?:resource|group)\.calendar\.google\.com$|^(?:no-?reply|do-?not-?reply|donotreply|notifications?|calendar(?:-\w+)?|invites?|bookings?|notetaker|assistant)@|@(?:fireflies|otter|read|fathom|calendly|cal|granola|tldv)\.(?:ai|com|video|so|io)$|@(?:[\w-]+\.)*(?:calendly|zoom|fathom)\.(?:com|us|video)$/i

type Item = {
  id: number; title: string | null; start: number; zone: string | null; end: number | null; allDay: number; origin: number | null; originDate: number | null; originUid: string | null
  organizer: number | null; self: number | null; status: number; privacy: number | null; uid: string; hidden: number; calendar: number; store: number; disabled: number
}
type Guest = { id: number; owner: number; organizes: number; type: number; status: number; email: string | null; phone: string | null; isSelf: number; name: string | null }

export const calendar: DeviceSource = {
  name: 'calendar',
  label: 'Calendar',
  paths: [FILE],
  survey(options) {
    const { db, close } = openCopy(join(options.home, FILE), options)
    try {
      requireColumns(db, 'Calendar', TABLES)
      const { n, calendars, first, last } = db.prepare(`SELECT count(*) AS n, count(DISTINCT calendar_id) AS calendars, min(start_date) AS first, max(start_date) AS last FROM CalendarItem WHERE start_date > 0 AND entity_type = ${EVENT}`).get() as { n: number; calendars: number; first: number; last: number }
      const { people } = db.prepare('SELECT count(DISTINCT lower(email)) AS people FROM Participant WHERE NOT is_self').get() as { people: number }
      return { people, items: `${n} events in ${calendars} calendars`, ...(n && { first: fromApple(first).toISOString(), last: fromApple(last).toISOString() }) }
    } finally {
      close()
    }
  },
  read(options) {
    const { book, now = Date.now(), zone: here = Intl.DateTimeFormat().resolvedOptions().timeZone } = options
    const batch = emptyDeviceBatch()
    const mine = readMyEmails(options)
    const { db, close } = openCopy(join(options.home, FILE), options)
    try {
      requireColumns(db, 'Calendar', TABLES)
      const all = <T>(sql: string) => db.prepare(sql).all() as T[]
      const byOwner = <T extends { owner: number }>(rows: T[]) => {
        const found = new Map<number, T[]>()
        for (const row of rows) found.set(row.owner, [...(found.get(row.owner) ?? []), row])
        return found
      }
      const guests = byOwner(all<Guest>(
        `SELECT p.ROWID AS id, p.owner_id AS owner, p.entity_type = ${ORGANIZER} AS organizes, p.type, p.status, p.email, p.phone_number AS phone, p.is_self AS isSelf, i.display_name AS name
         FROM Participant p LEFT JOIN Identity i ON i.ROWID = p.identity_id ORDER BY p.ROWID`,
      ))
      const rules = byOwner(all<{ owner: number; unit: number; every: number; count: number | null; until: number | null; specifier: string | null }>(
        'SELECT owner_id AS owner, frequency AS unit, interval AS every, count, end_date AS until, specifier FROM Recurrence',
      ))
      const exceptions = byOwner(all<{ owner: number; date: number }>(
        'SELECT owner_id AS owner, date FROM ExceptionDate WHERE date IS NOT NULL UNION ALL SELECT orig_item_id, orig_date FROM CalendarItem WHERE orig_item_id > 0 AND orig_date IS NOT NULL',
      ))

      // Calendars that others share with you hold their meetings, and say "self" for their owner.
      const calendars = all<{ id: number; self: string | null; owner: string | null; shared: number | null }>('SELECT ROWID AS id, self_identity_email AS self, owner_identity_email AS owner, sharing_status AS shared FROM Calendar')
      const foreign = new Set(calendars.filter((c) => c.self && c.self.toLowerCase() !== c.owner?.toLowerCase()).map((c) => c.id))
      const handleOf = (g: Guest) => toHandle((g.email || g.phone || '').replace(/^(?:mailto|tel):/i, ''), options.country)
      const items = all<Item>(
        `SELECT i.ROWID AS id, i.summary AS title, i.start_date AS start, i.start_tz AS zone, i.end_date AS end, i.all_day AS allDay, i.orig_item_id AS origin, i.orig_date AS originDate, o.unique_identifier AS originUid,
           i.organizer_id AS organizer, i.self_attendee_id AS self, i.status, i.privacy_level AS privacy, i.unique_identifier AS uid, i.hidden, i.calendar_id AS calendar, s.type AS store, s.disabled
         FROM CalendarItem i JOIN Calendar c ON c.ROWID = i.calendar_id JOIN Store s ON s.ROWID = c.store_id LEFT JOIN CalendarItem o ON o.ROWID = i.orig_item_id AND i.orig_item_id > 0
         WHERE i.entity_type = ${EVENT} AND i.start_date IS NOT NULL AND i.unique_identifier IS NOT NULL ORDER BY i.ROWID`,
      )
      for (const c of calendars) if (!foreign.has(c.id)) mine.add(c.self?.toLowerCase() ?? '')
      for (const i of items) if (!foreign.has(i.calendar)) for (const g of guests.get(i.id) ?? []) if (g.isSelf || (g.id === i.self && !g.organizes)) mine.add(handleOf(g) ?? '')
      mine.delete('')

      const events = new Map<string, EventIn>()
      let unknownRules = 0
      // Yours first: the same meeting can also be in a calendar somebody shares with you.
      for (const i of [...items].sort((a, b) => Number(foreign.has(a.calendar)) - Number(foreign.has(b.calendar)))) {
        const list = guests.get(i.id) ?? []
        const me = list.filter((g) => mine.has(handleOf(g) ?? ''))
        const answer = me.find((g) => !g.organizes)?.status
        const organizing = me.some((g) => g.organizes)
        if (!ACCOUNTS.includes(i.store) || i.disabled) { skip(batch, 'in a birthday, holiday or other subscribed calendar'); continue }
        if (i.hidden) { skip(batch, 'hidden'); continue }
        if (i.status === CANCELLED) { skip(batch, 'cancelled'); continue }
        if (foreign.has(i.calendar) && !me.length) { skip(batch, "in somebody else's calendar, without you"); continue }
        if (answer === DECLINED) { skip(batch, 'you declined'); continue }

        const others = new Map<string, { name?: string; accepted: boolean; declined: boolean }>()
        for (const g of list) {
          const handle = handleOf(g)
          if (!handle || mine.has(handle) || g.type === ROOM || g.type === RESOURCE || NOBODY.test(handle)) continue
          const known = others.get(handle)
          others.set(handle, {
            name: cleanName(book?.find(handle)?.name) ?? cleanName(g.name) ?? known?.name,
            // Whoever invites is coming, unless they say otherwise as a guest.
            accepted: g.organizes ? (known?.accepted ?? true) : g.status === ACCEPTED,
            declined: !g.organizes && g.status === DECLINED,
          })
        }
        if (others.size === 0) { skip(batch, 'nobody else invited'); continue }

        // A floating time is the same on every clock, wherever you are.
        const zone = i.allDay ? 'UTC' : !i.zone || i.zone === '_float' ? here : i.zone
        const moment = (seconds: number) => {
          const at = fromApple(seconds).getTime()
          return i.zone === '_float' && !i.allDay ? fromWallClock(at, here) : at
        }
        const write = (at?: number) => (at === undefined ? undefined : i.allDay ? new Date(at).toISOString().slice(0, 10) : new Date(at).toISOString())
        const start = moment(i.start)
        const [rule] = rules.get(i.id) ?? []
        let repeats: Unit | undefined
        let times: { last?: number; next?: number } = {}
        if (rule) {
          repeats = UNITS[rule.unit]
          const found = repeats && around(start, zone, { unit: repeats, every: rule.every, until: rule.until ? moment(rule.until) : undefined, count: rule.count || undefined, specifier: rule.specifier }, (exceptions.get(i.id) ?? []).map((e) => moment(e.date)), now)
          if (!found) unknownRules++
          // Not knowing the rule, the first time is all we can be sure of.
          times = found ?? (start <= now ? { last: start } : { next: start })
          if (times.last === undefined && times.next === undefined) { skip(batch, 'every repeat was called off'); continue }
        }
        const latest = repeats ? times.next ?? times.last! : start
        if (options.since && new Date(latest).toISOString() < options.since) { skip(batch, 'older than --since'); continue }

        const uid = i.originUid ?? i.uid
        const id = i.originUid ? `${uid}/${new Date(moment(i.originDate ?? i.start)).toISOString()}` : uid
        if (events.has(id) && i.privacy) events.get(id)!.private = true
        if (events.has(id)) { skip(batch, 'the same event in another calendar'); continue }
        const going = organizing ? answer === undefined || answer === ACCEPTED : answer === ACCEPTED
        const small = others.size <= MOST_MET && !i.allDay
        if (others.size > MOST_LINKED) skip(batch, 'guest list of more than 20, kept without its guests')
        events.set(id, {
          source: 'calendar', id, kind: 'meeting', uid, title: (i.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || undefined,
          startsAt: write(start)!, endsAt: i.end === null ? undefined : write(moment(i.end)), allDay: Boolean(i.allDay),
          ...(repeats && { repeats, lastAt: write(times.last), nextAt: write(times.next) }),
          others: others.size, fromMe: organizing, private: Boolean(i.privacy),
          people: others.size > MOST_LINKED ? [] : [...others].filter(([, o]) => !o.declined).map(([handle, o]) => ({ handle, name: o.name, counts: small && going && o.accepted })),
        })
      }
      batch.events = [...events.values()]
      // Most guests come without a name. Those you met more than once are worth one made from their address.
      const met = new Map<string, number>()
      const each = function* () { for (const e of batch.events!) for (const p of e.people) yield { e, p } }
      for (const { e, p } of each()) if (p.counts) met.set(p.handle, (met.get(p.handle) ?? 0) + (e.repeats ? 2 : 1))
      for (const { p } of each()) if (!p.name && p.handle.includes('@') && (met.get(p.handle) ?? 0) > 1) p.name = nameFromEmail(p.handle)
      batch.complete = [{ source: 'calendar', from: new Date(Math.max(now, options.since ? Date.parse(options.since) : 0)).toISOString() }]
      if (unknownRules > Math.max(5, rules.size / 20)) throw new DeviceError(`${unknownRules} of ${rules.size} repeating events follow rules that this version doesn't know. Calendar probably stores them in a new way, so nothing was read.`)
      // Events can be years ahead, and some are typed in long before 2001.
      checkDates('Calendar', batch.events.map((e) => ({ sentAt: e.startsAt })), now + 30 * 365 * 86_400_000)
      return batch
    } finally {
      close()
    }
  },
}
