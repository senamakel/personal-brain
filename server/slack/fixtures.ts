import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

// A made-up Slack with made-up people, on this computer, for the tests. Nothing here was copied from a real workspace.

export const TOKEN = 'xoxp-1111111111-made-up'
export const TOKEN_2 = 'xoxp-2222222222-made-up'
const SCOPES = 'identify,channels:history,channels:read,groups:history,groups:read,im:history,im:read,mpim:history,mpim:read,users:read,users:read.email'

type Message = Record<string, any>
export type Team = {
  team_id: string
  team: string
  user_id: string
  scopes?: string
  users: Record<string, any>[]
  /** Only users.info knows them */
  strangers?: Record<string, any>[]
  channels: Record<string, any>[]
  members: Record<string, string[]>
  /** Replies have a thread_ts of another message. */
  messages: Record<string, Message[]>
}

const START = Date.parse('2026-03-01T10:00:00Z') / 1000
/** Minutes after the start, as Slack writes it */
export const ts = (minute: number) => `${START + minute * 60}.000100`
export const say = (minute: number, user: string, text: string, more: Message = {}): Message => ({ type: 'message', ts: ts(minute), user, text, ...more })
const person = (id: string, real_name: string, more: Message = {}, profile: Message = {}) => ({ id, name: id.toLowerCase(), is_bot: false, deleted: false, ...more, profile: { real_name, display_name: '', ...profile } })

export const orbit = (): Team => ({
  team_id: 'T0ORBIT', team: 'Orbit', user_id: 'U0ME',
  users: [
    person('U0ME', 'Me Myself', {}, { email: 'me@orbit.example' }),
    person('U0ADA', 'Ada Slack', {}, { email: 'Ada@home.example', title: 'Head of Design' }),
    person('U0BO', 'Bo Sample', { deleted: true }, { title: 'Engineer' }),
    person('U0CAT', 'Cat Quiet', {}, { email: 'cat@orbit.example' }),
    person('U0BOT', 'Build Bot', { is_bot: true }),
    person('USLACKBOT', 'Slackbot'),
  ],
  strangers: [person('U0EXT', 'Eve Extern', { is_stranger: true })],
  channels: [
    { id: 'C0GEN', name: 'general', is_channel: true },
    { id: 'C0NEWS', name: 'news', is_channel: true },
    { id: 'C0THR', name: 'threads', is_channel: true, is_private: true },
    { id: 'G0GRP', name: 'mpdm-me--ada--cat-1', is_mpim: true },
    { id: 'D0ADA', is_im: true, user: 'U0ADA' },
    { id: 'D0BO', is_im: true, user: 'U0BO' },
    { id: 'D0EXT', is_im: true, user: 'U0EXT' },
    { id: 'D0BOT', is_im: true, user: 'U0BOT' },
    { id: 'D0SB', is_im: true, user: 'USLACKBOT' },
    { id: 'D0ME', is_im: true, user: 'U0ME' },
  ],
  members: {
    C0GEN: ['U0ME', 'U0ADA', 'U0BO', 'U0CAT', 'U0BOT'], C0NEWS: ['U0ME', 'U0CAT'], C0THR: ['U0ME', 'U0ADA', 'U0CAT'], G0GRP: ['U0ME', 'U0ADA', 'U0CAT'],
  },
  messages: {
    D0ADA: [
      say(1, 'U0ADA', 'Hi <@U0ME>, we are hiring a *baker* :tada:'), say(2, 'U0ME', 'Good to know, see <https://orbit.example/jobs?team=1&amp;x=2|the jobs>'),
      say(3, 'U0ADA', 'the staging password is hunter22'), say(4, 'U0ADA', 'Here are the credentials'), say(5, 'U0ADA', 'Tr0ub4dor&amp;3'),
      say(6, 'U0ADA', '', { files: [{ id: 'F1' }] }), say(7, 'U0ADA', 'Your verification code is 482913'),
    ],
    D0BO: [say(10, 'U0BO', 'Bye everyone')],
    D0EXT: [say(11, 'U0EXT', 'Hello from another company')],
    D0BOT: [say(12, 'U0BOT', 'Build failed', { bot_id: 'B1' })],
    D0SB: [say(13, 'USLACKBOT', 'Reminder: stand-up')],
    D0ME: [say(14, 'U0ME', 'note to self')],
    C0GEN: [
      say(20, 'U0ADA', '<@U0ADA> has joined the channel', { subtype: 'channel_join' }),
      say(21, 'U0ADA', 'Who can bake? Ask <@U0CAT> or <@U0GONE> in <#C0NEWS|>', { reply_count: 2, latest_reply: ts(300), reply_users: ['U0CAT', 'U0ME'], thread_ts: ts(21) }),
      say(22, 'U0CAT', 'Lunch is ready'), say(23, 'U0BOT', 'Deployed', { subtype: 'bot_message', bot_id: 'B1' }), say(24, 'U0ME', 'On my way'),
      say(300, 'U0ME', 'I can bake', { thread_ts: ts(21) }), say(200, 'U0CAT', 'So can I', { thread_ts: ts(21) }),
    ],
    C0NEWS: [say(30, 'U0CAT', 'Quarterly numbers, do not share', { reply_count: 1, latest_reply: ts(31), reply_users: ['U0CAT'], thread_ts: ts(30) }), say(31, 'U0CAT', 'More numbers', { thread_ts: ts(30) })],
    // Your only words are in a reply, and Slack doesn't list you among those who replied.
    C0THR: [say(40, 'U0ADA', 'Which oven?', { reply_count: 1, latest_reply: ts(41), reply_users: ['U0CAT'], subscribed: true, thread_ts: ts(40) }), say(41, 'U0ME', 'The big one', { thread_ts: ts(40) })],
    G0GRP: [say(50, 'U0ADA', 'Just the three of us'), say(51, 'U0ME', 'Nice')],
  },
})
/** Another workspace, with the same ids for other people. */
export const comet = (): Team => ({
  team_id: 'T0COMET', team: 'Comet', user_id: 'U0ME',
  users: [person('U0ME', 'Me Myself'), person('U0ADA', 'Somebody Else')],
  channels: [{ id: 'D0ADA', is_im: true, user: 'U0ADA' }, { id: 'C0GEN', name: 'general', is_channel: true }],
  members: { C0GEN: ['U0ME', 'U0ADA'] },
  messages: { D0ADA: [say(1, 'U0ADA', 'Welcome to Comet')], C0GEN: [say(2, 'U0ME', 'Hello Comet'), say(3, 'U0ADA', 'Hello you')] },
})

/** Answers like Slack does, a few things at a time. `limitOnce` makes the first requests to a method hit the rate limit. */
export async function fakeSlack(teams: Record<string, Team>, { pageSize = 2, limitOnce = [] as string[], broken = {} as Record<string, string> } = {}) {
  const calls: { method: string; params: Record<string, string> }[] = []
  const limited = new Set(limitOnce)
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const params = Object.fromEntries(new URLSearchParams(body))
    const method = req.url!.slice('/api/'.length)
    calls.push({ method, params })
    const team = teams[(req.headers.authorization ?? '').replace('Bearer ', '')]
    const send = (data: object, status = 200, headers = {}) => res.writeHead(status, { 'content-type': 'application/json', 'x-oauth-scopes': team?.scopes ?? SCOPES, ...headers }).end(JSON.stringify(data))
    if (limited.delete(method)) return send({ ok: false, error: 'ratelimited' }, 429, { 'retry-after': '7' })
    if (!team) return send({ ok: false, error: 'invalid_auth' })
    if (broken[params.channel]) return send({ ok: false, error: broken[params.channel] })
    const page = (key: string, list: any[]) => {
      const from = Number(params.cursor || 0)
      return send({ ok: true, [key]: list.slice(from, from + pageSize), response_metadata: { next_cursor: from + pageSize < list.length ? String(from + pageSize) : '' } })
    }
    const messages = team.messages[params.channel] ?? []
    if (method === 'auth.test') return send({ ok: true, team_id: team.team_id, team: team.team, user_id: team.user_id })
    if (method === 'users.list') return page('members', team.users)
    if (method === 'users.info') {
      const user = team.strangers?.find((u) => u.id === params.user)
      return send(user ? { ok: true, user } : { ok: false, error: 'user_not_found' })
    }
    if (method === 'users.conversations') {
      const types = params.types.split(',')
      return page('channels', team.channels.filter((c) => types.includes(c.is_im ? 'im' : c.is_mpim ? 'mpim' : c.is_private ? 'private_channel' : 'public_channel')))
    }
    if (method === 'conversations.members') return page('members', team.members[params.channel] ?? [])
    if (method === 'conversations.replies') return page('messages', messages.filter((m) => m.ts === params.ts || m.thread_ts === params.ts))
    if (method === 'conversations.history')
      return page('messages', messages.filter((m) => (!m.thread_ts || m.thread_ts === m.ts || m.subtype === 'thread_broadcast') && Number(m.ts) >= Number(params.oldest ?? 0)).reverse())
    return send({ ok: false, error: 'unknown_method' })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`, calls, close: () => new Promise((done) => server.close(done)) }
}
