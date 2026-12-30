import { expect, test } from 'vitest'
import { openIn } from './open-in.ts'

const url = (source: string, id: string | null, more = {}) => openIn({ source, external_id: id, email: null, ...more })?.url

test('each app opens where you can go on talking to them', () => {
  expect(openIn({ source: 'linkedin', external_id: 'ada-berg-12', email: null })).toEqual({ app: 'linkedin', label: 'Open LinkedIn profile', url: 'https://www.linkedin.com/in/ada-berg-12/' })
  expect(url('whatsapp', '+4915112345678')).toBe('whatsapp://send?phone=4915112345678')
  expect(url('imessage', '+4915112345678')).toBe('sms:+4915112345678')
  expect(url('imessage', 'ada@a.example')).toBe('imessage:ada@a.example')
  expect(url('gmail', 'ada+x@a.example')).toBe('https://mail.google.com/mail/#search/from%3Aada%2Bx%40a.example%20OR%20to%3Aada%2Bx%40a.example')
  expect(url('apple-mail', 'ada@a.example')).toBe('mailto:ada@a.example')
  expect(url('slack', 'T01AB:U02CD')).toBe('slack://user?team=T01AB&id=U02CD')
})

test('Gmail opens in the account the mail came to', () => {
  expect(url('gmail', 'ada@a.example', { account: 'me+x@orbit.example' })).toBe('https://mail.google.com/mail/?authuser=me%2Bx%40orbit.example#search/from%3Aada%40a.example%20OR%20to%3Aada%40a.example')
  expect(url('gmail', 'ada@a.example', { account: null })).not.toContain('?')
  expect(url('gmail', 'ada@a.example', { account: 'me@orbit.example&x=1' })).not.toContain('?')
})

test('people without a chat open by mail or phone', () => {
  expect(url('calendar', 'ada@a.example')).toBe('mailto:ada@a.example')
  expect(url('google-contacts', '+4915112345678')).toBe('sms:+4915112345678')
  expect(url('contacts', 'x1', { email: 'ada@a.example' })).toBe('mailto:ada@a.example')
  expect(url('contacts', 'x1', { phone: '+4915112345678' })).toBe('sms:+4915112345678')
  expect(url('contacts', 'x1')).toBeUndefined()
})

test('odd ids never become a link that does something else', () => {
  expect(url('linkedin', 'andréw/../evil?x=1#y')).toBe('https://www.linkedin.com/in/andr%C3%A9w%2F..%2Fevil%3Fx%3D1%23y/')
  expect(url('linkedin', '..')).toBeUndefined()
  expect(url('whatsapp', 'lid:123')).toBeUndefined()
  expect(url('apple-mail', 'a@b.example?bcc=evil@c.example')).toBeUndefined()
  expect(url('slack', 'T1&x=1:U2')).toBeUndefined()
  expect(url('telegram', 'user1')).toBeUndefined()
  expect(url('linkedin', null)).toBeUndefined()
})
