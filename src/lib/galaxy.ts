import type { GraphPerson, Topic } from '@/lib/api'
import { toDate } from '@/lib/format'

/**
 * Where everyone goes. The order of distance from you is the order in which you last talked, in messages, on the
 * phone or in a meeting.
 * People you never answered are further out than anyone you did, and those without any messages
 * form the halo. Everyone in a topic shares one spiral arm, which is their constellation.
 */
export type Star = { id: string; index: number; x: number; y: number; z: number; place: 'me' | 'talked' | 'heard' | 'quiet'; topic: string | null }
export type Constellation = { name: string; people: string[]; lines: [Star, Star][]; label: Point; color: string }
/** A source, with people or else only notes */
export type Network = { source: string; count: number; notes: boolean }
export type Planet = Network & { at: Point }
export type Ring = { radius: number; label: string }
export type Galaxy = { stars: Star[]; byId: Map<string, Star>; constellations: Constellation[]; rings: Ring[] }
type Point = { x: number; y: number; z: number }

/** How far out the people who wrote to you reach. The halo is around that. */
export const EDGE = 100
const TALKED = [13, 75]
const HEARD = [81, EDGE]
const HALO = [104, 160]
const BRIGHTEST = 11
const DAY = 86_400_000
const RINGS: [number, string][] = [[30, '1 month ago'], [182, '6 months ago'], [365, '1 year ago'], [3 * 365, '3 years ago'], [6 * 365, '6 years ago']]

/** The colour of the people in each constellation. None is close to the orange, green and pink of needs, offers and plans. */
const HUES = ['#3d9bff', '#b45cff', '#22d3ee', '#f08cff', '#6366ff', '#e8e05a', '#8ad4ff', '#d0a8ff', '#1fa2c4']
export const armColor = (i: number) => HUES[i % HUES.length]

/** Between 0 and 1, always the same for the same person, so nobody jumps around between visits. */
export function chance(id: string, salt: number) {
  let h = 2166136261 ^ salt
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export const twist = (radius: number) => 1.25 * Math.log(radius / TALKED[0])
const at = (radius: number, angle: number, y = 0): Point => ({ x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

const ORBIT = 50
/** The sources go around you like planets, a little above the stars, biggest first. */
export const orbit = (networks: Network[]): Planet[] =>
  networks.map((n, i) => ({ ...n, at: at(ORBIT, ((i + 0.5) / networks.length) * Math.PI * 2, 6) }))

/** Joins the stars with the shortest lines that connect them all. */
function join(stars: Star[]) {
  const lines: [Star, Star][] = []
  const inside = stars.slice(0, 1)
  const left = stars.slice(1)
  while (left.length) {
    let best: [Star, Star] = [inside[0], left[0]]
    for (const a of inside) for (const b of left) if (distance(a, b) < distance(...best)) best = [a, b]
    lines.push(best)
    inside.push(best[1])
    left.splice(left.indexOf(best[1]), 1)
  }
  return lines
}

/** Both sides took part: you wrote to them, met them or spoke on the phone. */
export const inTouch = (p: GraphPerson) => p.talkedTo || p.meetingCount + p.callCount > 0

export function layOut(people: GraphPerson[], topics: Topic[], now = Date.now()): Galaxy {
  const ids = new Set(people.map((p) => p.id))
  const shown = topics.map((t) => ({ name: t.name, people: t.people.filter((id) => ids.has(id)) })).filter((t) => t.people.length)
  // Bigger topics get wider arms, but not so much that the small ones disappear.
  const share = shown.map((t) => Math.sqrt(t.people.length))
  const total = share.reduce((a, b) => a + b, 0)
  const arms = new Map<string, { name: string; angle: number; width: number }>()
  const angles: number[] = []
  let from = 0
  shown.forEach((t, i) => {
    const width = (share[i] / total) * Math.PI * 2
    angles.push(from + width / 2)
    for (const id of t.people) arms.set(id, { name: t.name, angle: from + width / 2, width })
    from += width
  })

  const time = (p: GraphPerson) => (p.lastContactAt ? toDate(p.lastContactAt).getTime() : 0)
  const newest = (a: GraphPerson, b: GraphPerson) => time(b) - time(a)
  const others = people.filter((p) => !p.isMe)
  const talked = others.filter(inTouch).sort(newest)
  const heard = others.filter((p) => !inTouch(p) && p.lastMessageAt).sort(newest)
  const rank = new Map([...talked.entries(), ...heard.entries()].map(([i, p]) => [p.id, i]))
  // The square root keeps the crowd equally dense everywhere.
  const spread = ([min, max]: number[], part: number) => min + (max - min) * Math.sqrt(part)

  const stars = people.map((p, index): Star => {
    if (p.isMe) return { id: p.id, index, x: 0, y: 0, z: 0, place: 'me', topic: null }
    const place = inTouch(p) ? 'talked' : p.lastMessageAt ? 'heard' : 'quiet'
    const radius =
      place === 'talked' ? spread(TALKED, (rank.get(p.id)! + 0.5) / talked.length)
      : place === 'heard' ? spread(HEARD, (rank.get(p.id)! + 0.5) / heard.length)
      : spread(HALO, chance(p.id, 1))
    const arm = arms.get(p.id)
    const lean = chance(p.id, 2) + chance(p.id, 3) - 1
    const angle = arm ? arm.angle + twist(radius) + lean * arm.width * 0.42 : chance(p.id, 2) * Math.PI * 2
    const height = (chance(p.id, 4) + chance(p.id, 5) - 1) * (place === 'quiet' ? 26 : 4 + 9 * Math.exp(-radius / 25))
    return { id: p.id, index, ...at(radius, angle, height), place, topic: arm?.name ?? null }
  })
  const byId = new Map(stars.map((s) => [s.id, s]))

  const constellations = shown.map((t, i): Constellation => {
    // The people you talked to most, as long as they aren't on top of each other.
    const picked: Star[] = []
    const members = t.people.map((id) => byId.get(id)!).filter((s) => s.place === 'talked')
    members.sort((a, b) => people[b.index].messageCount - people[a.index].messageCount)
    for (const s of members) if (picked.length < BRIGHTEST && picked.every((o) => distance(o, s) > 8)) picked.push(s)
    return { ...t, color: armColor(i), lines: join(picked), label: at(EDGE * 0.88, angles[i] + twist(EDGE * 0.88), 5) }
  })

  const rings: Ring[] = []
  for (const [days, label] of RINGS) {
    const newer = talked.filter((p) => time(p) > now - days * DAY).length
    const radius = spread(TALKED, newer / Math.max(talked.length, 1))
    if (newer > 0 && newer < talked.length && radius - (rings.at(-1)?.radius ?? TALKED[0]) > 9) rings.push({ radius, label })
  }
  if (heard.length) rings.push({ radius: (TALKED[1] + HEARD[0]) / 2, label: 'You never wrote back' })
  return { stars, byId, constellations, rings }
}
