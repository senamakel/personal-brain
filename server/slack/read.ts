import { HIDDEN_SECRET, hideSecrets } from '../ingest/secrets.ts'
import { isSensitive } from '../ingest/sensitive.ts'
import type { Groups } from '../device/types.ts'
import { isLocal, type Api } from './api.ts'
import { plainText } from './mrkdwn.ts'
import { isSound, safeId, type History, type Store, type Stored } from './store.ts'

export type User = { id: string; name?: string; title?: string; email?: string; bot: boolean }
export type Conversation = {
  id: string
  kind: 'im' | 'mpim' | 'channel'
  name?: string
  /** The other person, in a direct chat */
  user?: string
  /** People in it, without bots. Only known for conversations that are imported. */
  members?: string[]
  memberCount?: number
  iWrote: boolean
  /** Whether it is imported with these options. If not, it has no texts. */
  wanted: boolean
  messages: Stored[]
}
export type Workspace = { team: string; name: string; me: string; users: Map<string, User>; conversations: Conversation[]; notRead: Record<string, number> }

export type ReadOptions = {
  groups: Groups
  since?: string
  /** `${team}:${channel}` or `${team}:${person}` */
  without?: Set<string>
  /** Read everything again, instead of only what is new */
  fresh?: boolean
  progress?: (done: number, total: number, messages: number) => void
}

/** Old messages get replies and edits too, so the last weeks are always read again. */
const AGAIN_DAYS = 30
/** A reply that was edited changes nothing in the thread's first message, so these threads are read again too. Each is a request. */
const THREAD_DAYS = 7
const SLACKBOT = 'USLACKBOT'
const WRITTEN = new Set([undefined, 'thread_broadcast', 'me_message', 'file_share'])
/** Up to here everybody in a channel is counted. Beyond, nobody needs to know how many exactly. */
const MEMBER_PAGES = 10

/** Which conversations are imported. "all" and a number bring everybody, so those channels don't need a word from you. */
export function isWanted(c: Pick<Conversation, 'kind' | 'iWrote' | 'memberCount'>, groups: Groups) {
  if (c.kind === 'im') return true
  if (groups === 'none') return false
  return groups === 'all' || c.iWrote || (typeof groups === 'number' && (c.memberCount ?? Infinity) <= groups)
}

const SECRET = 'password, key or token'
const ANNOUNCED = /pass ?(?:word|code|phrase|wort)|passwd|\bpwd\b|\bpw\b|kennwort|credentials|\bcreds\b|\blogin\b|(?:api|access|secret|private)[ _-]?(?:key|token)|contraseña|mot de passe|senha|пароль|密码|\[secret\]/i
/** One word that is more than letters, no link and no mention. hideSecrets can't know, because it sees one message at a time. */
const couldBePassword = (text: string) => {
  const word = plainText(text).replace(/[*`~]+/g, '')
  return /^\S{6,}$/.test(word) && !/^(?:https?:|[@#:<])/.test(word) && /\d|[a-z][A-Z]|[!#$%^&*+=@]\S/.test(word)
}

/** Keeps what somebody wrote and drops the rest here, before anything is written to the disk. */
export function toStored(m: any): Stored {
  const at: Stored = { ts: String(m.ts), ...(m.user && { user: String(m.user) }) }
  if (m.thread_ts && m.thread_ts !== m.ts) at.thread = String(m.thread_ts)
  else if (m.reply_count) Object.assign(at, { replies: Number(m.reply_count), latest: m.latest_reply && String(m.latest_reply) })
  const text = typeof m.text === 'string' ? m.text.trim() : ''
  const plain = plainText(text)
  if (m.bot_id || m.subtype === 'bot_message' || m.user === SLACKBOT) at.out = 'from a bot or app'
  else if (!WRITTEN.has(m.subtype)) at.out = 'joined, left, renamed and other notices'
  else if (!m.user) at.out = 'nobody knows from whom'
  else if (!text) at.out = 'no text (files, calls)'
  else if (isSensitive(plain)) at.out = 'one-time code or bank message'
  else {
    const safe = hideSecrets(text)
    // Slack's markup can hide one. Then there is no telling where it is in the original, so all of it goes.
    if (!/\p{L}/u.test(safe.replaceAll(HIDDEN_SECRET, '')) && safe !== text || safe === text && hideSecrets(plain) !== plain) at.out = SECRET
    else Object.assign(at, { text: safe }, safe !== text && { hidden: true })
  }
  return at
}

const FEW_MINUTES = 10 * 60
/** "Here is the password:", and then the password alone in the next message or two. */
export function dropFollowingSecrets(messages: Stored[]) {
  const announced = new Map<string, { at: number; left: number }>()
  for (const m of messages) {
    const place = m.thread ?? ''
    const before = announced.get(place)
    if (m.text !== undefined && before && before.left-- > 0 && Number(m.ts) - before.at < FEW_MINUTES && couldBePassword(m.text)) {
      delete m.text
      m.out = SECRET
    }
    if (m.out === SECRET || (m.text !== undefined && ANNOUNCED.test(m.text))) {
      announced.set(place, { at: Number(m.ts), left: 3 })
      if (!m.thread) announced.set(m.ts, { at: Number(m.ts), left: 3 })
    }
  }
}

const inOrder = (messages: Iterable<Stored>) => [...messages].sort((a, b) => Number(a.ts) - Number(b.ts) || (a.ts < b.ts ? -1 : 1))

const toUser = (u: any): User => ({
  id: String(u.id), bot: Boolean(u.is_bot || u.is_workflow_bot || u.id === SLACKBOT),
  name: u.profile?.real_name || u.real_name || u.profile?.display_name || undefined, title: u.profile?.title || undefined, email: u.profile?.email || undefined,
})

async function readHistory(api: Api, store: Store, id: string, me: string, wants: (iWrote: boolean) => boolean, { since, fresh }: ReadOptions) {
  const old = fresh ? undefined : store.read(id)
  const recent = Date.now() / 1000 - THREAD_DAYS * 86_400
  // Older messages are missing if that run began later than this one.
  const covers = old && isSound(old) && (!old.since || (since !== undefined && old.since <= since))
  /** Goes on from what is known, or reads everything since `since`. Then `before` is only for what Slack doesn't show any more, as on a free plan after 90 days. */
  const read = async (known?: History, before?: History) => {
    const newest = known?.messages.at(-1)?.ts
    // From where it ended, even if --since is later: what is between would be missing for ever.
    const start = known ? known.since : since
    const from = Math.max(start ? Date.parse(start) / 1000 : 0, newest ? Number(newest) - AGAIN_DAYS * 86_400 : 0)
    const byTs = new Map((known?.messages ?? []).filter((m) => m.thread !== undefined || Number(m.ts) < from).map((m) => [m.ts, m]))
    const last = new Map((known?.messages ?? []).map((m) => [m.ts, m]))
    const threads: { ts: string; mine: boolean; followed: boolean }[] = []
    for await (const page of api.pages('conversations.history', { channel: id, oldest: from ? from.toFixed(6) : undefined, inclusive: 1 }))
      for (const m of page.messages ?? []) {
        const stored = toStored(m)
        byTs.set(stored.ts, stored)
        if (!stored.replies) continue
        const mine = Boolean(m.reply_users?.includes(me))
        // Nothing new in it. Without the texts there is no telling.
        if (known?.whole && last.get(stored.ts)?.latest === stored.latest && !(Number(stored.latest) > recent)) continue
        threads.push({ ts: stored.ts, mine, followed: Boolean(m.subscribed) })
      }
    if (before) {
      const first = from || [...byTs.keys()].reduce((least, ts) => Math.min(least, Number(ts)), Infinity)
      // A reply goes with the message it answers.
      for (const m of before.messages) if (Number(m.thread ?? m.ts) < first) byTs.set(m.ts, m)
    }
    const replies = async (ts: string) => {
      for (const [key, m] of byTs) if (m.thread === ts) byTs.delete(key)
      try {
        for await (const page of api.pages('conversations.replies', { channel: id, ts }))
          for (const m of page.messages ?? []) if (m.ts !== ts) byTs.set(String(m.ts), toStored(m))
      } catch (err) {
        // One thread that is gone is no reason to lose the whole channel.
        if (!isLocal(err)) throw err
      }
    }
    const wroteIn = () => threads.some((t) => t.mine) || [...byTs.values()].some((m) => m.user === me && !m.out)
    // Slack only names a few of those who replied. Threads you answered in are among those you follow.
    const read = new Set<string>()
    for (const t of threads) {
      if (!t.followed || wants(wroteIn())) continue
      await replies(t.ts)
      read.add(t.ts)
    }
    const iWrote = wroteIn()
    if (wants(iWrote)) for (const t of threads) if (!read.has(t.ts)) await replies(t.ts)
    return { iWrote, messages: inOrder(byTs.values()) }
  }

  let { iWrote, messages } = await (covers ? read(old) : read(undefined, old))
  const wanted = wants(iWrote)
  // It was not imported before, so its texts were not kept.
  const again = wanted && covers && !old.whole
  if (again) messages = (await read()).messages
  // Nor were those of what Slack doesn't show any more.
  if (wanted) dropFollowingSecrets(messages = messages.filter((m) => m.chars === undefined))
  // Other people's words that nobody asked for don't belong on the disk.
  else messages = messages.map(({ text, hidden, ...m }) => (text === undefined ? m : { ...m, chars: text.length }))
  store.write(id, { since: covers && !again ? old.since : since, whole: wanted, messages })
  return { iWrote, messages: since ? messages.filter((m) => Number(m.ts) >= Date.parse(since) / 1000) : messages }
}

/** Everything you can see in one workspace that the options ask for. Direct chats first. */
export async function readWorkspace(api: Api, storeOf: (team: string) => Store, options: ReadOptions, hello?: any): Promise<Workspace> {
  const { groups, without, progress } = options
  const { team_id, team: name, user_id: me } = hello ?? (await api.call('auth.test'))
  const team = safeId(team_id)
  const store = storeOf(team)
  const notRead: Record<string, number> = {}
  const skip = (reason: string) => (notRead[reason] = (notRead[reason] ?? 0) + 1)

  const users = new Map<string, User>()
  for await (const page of api.pages('users.list')) for (const u of page.members ?? []) users.set(u.id, toUser(u))
  /** People from other companies, in shared channels, are not in the list. */
  const lookUp = async (id: string) => {
    if (users.has(id)) return
    try {
      users.set(id, toUser((await api.call('users.info', { user: id })).user))
    } catch (err) {
      if (!isLocal(err)) throw err
      users.set(id, { id, bot: false })
    }
  }

  const found: any[] = []
  const types = groups === 'none' ? 'im' : 'im,mpim,private_channel,public_channel'
  for await (const page of api.pages('users.conversations', { types })) found.push(...(page.channels ?? []))
  const kindOf = (c: any): Conversation['kind'] => (c.is_im ? 'im' : c.is_mpim ? 'mpim' : 'channel')
  const rank = { im: 0, mpim: 1, channel: 2 }
  found.sort((a, b) => rank[kindOf(a)] - rank[kindOf(b)])

  const conversations: Conversation[] = []
  let count = 0
  for (const [i, c] of found.entries()) {
    progress?.(i, found.length, count)
    const id = safeId(c.id)
    const kind = kindOf(c)
    if (without?.has(`${team}:${kind === 'im' ? c.user : id}`)) {
      skip('chats you left out')
      continue
    }
    if (kind === 'im') {
      await lookUp(c.user)
      if (c.user === me || users.get(c.user)!.bot) {
        skip(c.user === me ? 'notes to yourself' : 'chats with a bot or app')
        continue
      }
    }
    try {
      let members: string[] | undefined
      let memberCount: number | undefined
      const countMembers = async () => {
        members = []
        let pages = 0
        for await (const page of api.pages('conversations.members', { channel: id }, 999)) {
          members.push(...page.members)
          if (++pages === MEMBER_PAGES && page.response_metadata?.next_cursor) return
        }
        members = members.filter((m) => !users.get(m)?.bot)
        memberCount = members.length
      }
      if (typeof groups === 'number' && kind !== 'im') await countMembers()
      const { iWrote, messages } = await readHistory(api, store, id, me, (iWrote) => isWanted({ kind, iWrote, memberCount }, groups), options)
      const wanted = isWanted({ kind, iWrote, memberCount }, groups)
      if (wanted && kind !== 'im' && !members) await countMembers()
      if (wanted) for (const user of new Set(messages.flatMap((m) => (m.user && !m.out ? [m.user] : [])))) await lookUp(user)
      conversations.push({ id, kind, name: c.name, user: c.user, members, memberCount, iWrote, wanted, messages })
      count += messages.length
    } catch (err) {
      if (!isLocal(err)) throw err
      skip('conversations Slack doesn\'t let you read')
    }
  }
  progress?.(found.length, found.length, count)
  return { team, name: String(name ?? 'Slack'), me, users, conversations, notRead }
}
