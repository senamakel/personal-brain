import { expect, test } from 'vitest'
import { mail, ME } from '../google/fixtures.ts'
import { Mailbox, mailId, type Place } from './mailbox.ts'
import { Mail } from './mime.ts'

const at = new Date('2026-03-03T10:00:05Z')
type Given = [headers: Record<string, string>, body: string, place?: Place]
function box(given: Given[], elsewhere: number[] = []) {
  const mails = given.map(([headers, body], i) => new Mail(mail({ 'Message-ID': `<m${i}@x>`, ...headers }, body)))
  const box = new Mailbox(new Set(elsewhere.map((i) => mailId(mails[i]))))
  mails.forEach((m, i) => box.add(m, at, given[i][2] ?? {}))
  return box
}
const toAda: Given = [{ From: `Me <${ME}>`, To: 'ada@orbit.example' }, 'Lunch?', { sent: true }]

test('asks to repair only the mails that older versions cut', () => {
  const { messages } = box([toAda, [{}, "Thanks!\n\nI'll be there at 5."], [{}, 'See you\n\nThanks,\nAda']]).toBatch('Gmail', 'gmail')
  expect(messages.map((m) => [m.body.split('\n\n').slice(-1)[0], m.repair])).toEqual([['Lunch?', undefined], ["I'll be there at 5.", true], ['See you', undefined]])
})

test('mail that another export has still says who you are and whom you know', () => {
  const given: Given[] = [toAda, [{ Subject: 'Offer' }, 'New prices.\n\nTo unsubscribe click here']]
  expect(box(given.slice(1)).toBatch('Mail', 'apple-mail', { me: [ME] }).messages).toHaveLength(0)
  const known = box(given, [0])
  expect([...known.own()]).toEqual([ME])
  const batch = known.toBatch('Mail', 'apple-mail')
  expect(batch.messages.map((m) => [m.personId, m.fromMe])).toEqual([['ada@orbit.example', false]])
  expect(batch.skipped).toEqual({ 'already in your Gmail export': 1 })
})

test('mail in the trash says nothing, also if another export has it', () => {
  const given: Given[] = [[toAda[0], 'Lunch?', { sent: true, leftOut: 'trash' }]]
  expect(box(given, [0]).own().size).toBe(0)
  expect(box(given).skipped).toEqual({ 'in the trash': 1 })
})
