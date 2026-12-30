import { toBatch, type RawChat, type RawMessage } from '../device/chats.ts'
import type { Named } from '../device/people.ts'
import { DeviceError } from '../device/snapshot.ts'
import type { ReadOptions } from '../device/types.ts'
import { canonical } from '../mail/mailbox.ts'
import type { Entry } from './zip.ts'

type User = { name?: string; email?: string; user_type?: string }
type Message = { creator?: User; created_date?: string; text?: string; message_id?: string; topic_id?: string }

/** "Tuesday, March 3, 2020 at 5:12:34 PM UTC" */
export function toDate(text = '') {
  const [, date, time] = /^\p{L}+, (\p{L}+ \d+, \d{4}) at ([\d:]+\s?[AP]M UTC)$/u.exec(text.replace(/[\u202f\u00a0]/g, ' ')) ?? []
  return new Date(`${date} ${time}`)
}

const handleOf = (user?: User) => (user?.email?.includes('@') ? canonical(user.email.trim().toLowerCase()) : undefined)

const json = (file: Entry) => {
  try {
    return JSON.parse(file.read().toString('utf8'))
  } catch (err) {
    if (err instanceof DeviceError) throw err
    throw new DeviceError('A file from Google Chat is not what this command expects, so nothing was read.')
  }
}

/** The address of the account an export is from, if Google Chat is in it. */
export function chatAddress(files: Entry[]): string | undefined {
  const user = files.filter((f) => f.name.endsWith('/user_info.json')).map((f) => json(f).user as User | undefined).find(handleOf)
  return user?.email?.trim().toLowerCase()
}

/** Reads direct chats, and groups if asked to, from Google Chat and old Hangouts. */
export function readGoogleChat(files: Entry[], own: Set<string>, options: ReadOptions) {
  const me = new Set(own)
  for (const f of files) if (f.name.endsWith('/user_info.json')) {
    const handle = handleOf(json(f).user)
    if (handle) me.add(handle)
  }
  if (files.length && !me.size) throw new DeviceError('It is not clear which address is yours. Add it with --me.')

  const skipped: Record<string, number> = {}
  const count = (reason: string) => (skipped[reason] = (skipped[reason] ?? 0) + 1)
  const infos = new Map<string, { name?: string; members?: User[] }>()
  for (const f of files) if (f.name.endsWith('/group_info.json')) infos.set(f.name.split('/').at(-2)!, json(f))
  const names = new Map<string, Named>()
  const found: RawMessage[] = []
  let unreadable = 0
  for (const f of files) {
    if (!f.name.endsWith('/messages.json')) continue
    const folder = f.name.split('/').at(-2)!
    const messages = (json(f).messages ?? []) as Message[]
    const group = !folder.startsWith('DM ')
    const info = infos.get(folder)
    const people = [...(info?.members ?? []), ...messages.map((m) => m.creator ?? {})]
    const other = people.find((u) => handleOf(u) && !me.has(handleOf(u)!))
    for (const u of people) {
      const handle = handleOf(u)
      if (handle && u.name) names.set(handle, { name: u.name, nameSource: 'profile' })
    }
    const handles = [...new Set(people.map(handleOf).filter((h) => h !== undefined))]
    const chat: RawChat = { id: folder, group, ...(group ? { name: info?.name, memberCount: info?.members?.length || undefined, members: handles.filter((h) => !me.has(h)) } : { name: other?.name, handle: handleOf(other) }) }
    for (const [i, m] of messages.entries()) {
      const sentAt = toDate(m.created_date)
      const body = m.text?.trim()
      if (Number.isNaN(sentAt.getTime())) unreadable++
      else if (m.creator?.user_type === 'Bot') count('from a bot')
      else if (!body) count('no text (media, calls)')
      else found.push({ id: m.message_id ?? `${folder}/${i}`, chat, fromMe: me.has(handleOf(m.creator) ?? ''), sender: handleOf(m.creator), body, sentAt })
    }
  }
  if (unreadable) {
    if (unreadable > found.length / 20) throw new DeviceError('Google Chat has its dates in a way this command does not know, probably because your Google account is not in English. Nothing was read.')
    skipped['unreadable date'] = unreadable
  }
  return toBatch({ app: 'Google Chat', source: 'google-chat', groups: 'none', names, skipped }, found, options)
}
