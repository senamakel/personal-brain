import type { GraphPerson } from '@/lib/api'
import { ago, toDate } from '@/lib/format'
import { inTouch } from '@/lib/galaxy'

const DAY = 86_400_000
/** How many days ago the last contact may be to still be on each ring, from the inside. Beyond them all is the outermost. */
export const RINGS = [30, 182, 3 * 365]
export const OUTERMOST = RINGS.length

export type Contacted = Pick<GraphPerson, 'lastContactAt' | 'talkedTo' | 'meetingCount' | 'callCount'>

const daysSince = (at: string, now: number) => (now - toDate(at).getTime()) / DAY

/** The ring somebody is on, 0 for the last month. Somebody you never answered is on the outermost, however often they write, as in the galaxy. */
export function ringOf(person: Contacted, now = Date.now()) {
  if (!person.lastContactAt || !inTouch(person as GraphPerson)) return OUTERMOST
  const days = daysSince(person.lastContactAt, now)
  // A date that can't be read is no reason to call them close.
  if (Number.isNaN(days)) return OUTERMOST
  const ring = RINGS.findIndex((most) => days <= most)
  return ring === -1 ? OUTERMOST : ring
}

/** The same in words. */
export function distanceOf(person: Contacted) {
  if (!person.lastContactAt) return 'No contact yet'
  return inTouch(person as GraphPerson) ? `Last contact ${ago(person.lastContactAt)}` : `Wrote to you ${ago(person.lastContactAt)}, and you never wrote back`
}

/** With fewer messages nobody can say that there was something to lose. */
const ENOUGH = 8
const QUIET = [60, 2 * 365]
/** People you used to talk to and haven't for a while, the closest first. After two years it isn't drifting anymore. */
export const drifting = (people: GraphPerson[], limit = 5, now = Date.now()) =>
  people
    .filter((p) => !p.isMe && p.lastContactAt && p.messageCount >= ENOUGH && inTouch(p))
    .filter((p) => {
      const days = daysSince(p.lastContactAt!, now)
      return days >= QUIET[0] && days <= QUIET[1]
    })
    .sort((a, b) => b.messageCount - a.messageCount || Number(a.id) - Number(b.id))
    .slice(0, limit)
