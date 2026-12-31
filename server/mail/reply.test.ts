import { describe, expect, test } from 'vitest'
import { letterText, shortLinks } from './reply.ts'

const letter = (plain: string) => letterText({ plain, attachments: [], types: new Set<string>() } as unknown as Parameters<typeof letterText>[0])
const text = (plain: string) => letter(plain).text

describe('what somebody wrote after "Thanks!" stays', () => {
  const whole = [
    "Thanks!\n\nI'll be there at 5.",
    'Hi Ada,\n\nThanks!\n\nYes, Friday works for me.\n\nBo',
    'Thank you!\nMy new number is 030 555.',
    "Thanks!\n\nLet's meet at 10 tomorrow\nI'll bring the contract",
    'Thanks!\n\nTomorrow at 10 then',
    'Thanks!\n\nSure',
    'Thanks!\nFriday',
    'Thanks!\n\n030 555 12 34',
    'Cheers!\n\nIs 5 pm fine?',
    'Hi Ada,\n\nKind regards from Berlin\n\nThe flat is great',
    'Danke für alles.\n\nLiebe Grüße\n\nIch bin ab Montag wieder da.',
    'Best regards,\nBo\n\nMy new number is 030 555',
    'Thanks,\nBo\nOrbit\nBerlin\n\nBy the way, I moved to the second floor',
    'Two options:\n\n---\n\nOption one is cheaper\nOption two is faster',
    'Спасибо!\n\nДа',
    'Merci\n\nThanks!\n\nJe serai là à 17 h',
  ]
  test.each(whole)('%j', (body) => expect(text(body)).toBe(body))
})

describe('signatures are still cut', () => {
  test.each([
    ['See you there\n\nThanks,\nBo', 'See you there'],
    ['See you there\n\nthanks\nbo', 'See you there'],
    ['See you there\n\nThanks!\n\nBo Example\nHead of IT\nOrbit Ltd.\n+49 30 5550000', 'See you there'],
    ['See you there\n\nCheers,\n*Bo van der Example* | Founder | Orbit', 'See you there'],
    ['See you there\n\nBest,\nWill Example\nCan Example Foundation', 'See you there'],
    ['See you there\n\nThanks!\n--\nBo', 'See you there'],
    ['See you there\n\nBest regards,\n\nBo\nOrbit Inc.\nwww.orbit.example', 'See you there'],
    ['Bis dann\n\nMit freundlichen Grüßen\nBo Example\nGeschäftsführer', 'Bis dann'],
    ['See you there\n\n---\nBo Example\nbo@orbit.example', 'See you there'],
    ['See you there\n\nThanks!', 'See you there'],
    ['See you there\n\nSent from my iPhone', 'See you there'],
    ['See you there\n\nSent via Superhuman', 'See you there'],
    ['Yes\n\nRegards,\nAda\nOrbit Ltd, 1 Example Street\n\nRegistered in Example Town\n\nWe are proud to be the best company in the whole wide world', 'Yes'],
  ])('%j', (body, left) => expect(text(body)).toBe(left))
  test('an answer that is only "Thanks!" stays', () => {
    expect(text('Thanks!')).toBe('Thanks!')
    expect(text('Thanks!\nBo')).toBe('Thanks!')
  })
})

describe('sentences that sound like a footer stay', () => {
  test.each([
    'Hi Ada\n\nThe parcel was sent via DHL yesterday, tracking 123',
    'Hi Ada\n\nThe money was sent from our Berlin account on Friday.',
    'Hi Ada\n\nSent via DHL this morning, tracking 123',
    'Hi Ada\n\nHow do I unsubscribe from the gym?',
    'Hi Ada\n\nYou can opt out of the pension plan until Friday',
    'Hi Ada\n\nThe contract was scanned by Bo this morning',
    'Hi Ada\n\nPlease keep this confidential for now: Bo leaves in May, and Cy will send you an email about the handover next week.\n\nSee you',
    'Hi Ada\n\nOn the landing page Ada wrote:\n\nWe build rockets.\n\nI think that is too short.',
    'Hi Ada\n\nOn page 3 Ada wrote:\n\nWe build rockets.\n\nI think that is too short.',
  ])('%j', (body) => expect(text(body)).toBe(body))
})

describe('footers, legal notices and old mails are still cut', () => {
  test.each([
    'To unsubscribe from this group, send an email to list+unsubscribe@orbit.example',
    'Unsubscribe | Manage your preferences',
    'Virus-free. www.scanner.example',
    'This email has been scanned for viruses by Example Security',
    'Please consider the environment before printing this email',
    'View this email in your browser',
    'Sent from Outlook for iOS',
    'This e-mail is confidential and intended only for the recipient. If you received it by mistake, delete it.',
    'CONFIDENTIALITY NOTICE: This message may contain privileged information. If you are not the intended recipient, please notify the sender.',
    'If you are not the intended recipient of this message, any disclosure or copying of it is strictly prohibited and may be unlawful.',
    'Diese E-Mail enthält vertrauliche Informationen. Wenn Sie nicht der richtige Empfänger sind, informieren Sie bitte den Absender und vernichten Sie diese Nachricht.',
    "Ce message est confidentiel. Si vous n'êtes pas le destinataire, merci de le détruire et d'en avertir l'expéditeur du message.",
    'On Tue, 3 Mar 2026 at 10:00, Ada wrote:\n\nDo you have time?',
    'Am 3. März schrieb Ada:\n\nHast du Zeit?',
    'Ada <ada@orbit.example> wrote:\n\nDo you have time?',
  ])('%j', (footer) => expect(text(`See you there\n\n${footer}`)).toBe('See you there'))
  test('a quote is cut also without a date above it', () => expect(text('On the landing page Ada wrote:\n> We build rockets.\n\nToo short')).toBe('Too short'))
})

test('says when older versions cut off something that is now kept, and only then', () => {
  expect(letter("Thanks!\n\nI'll be there at 5.").kept).toBe(true)
  expect(letter('Hi\n\nThe parcel was sent via DHL yesterday').kept).toBe(true)
  for (const body of ['See you there', 'See you there\n\nThanks,\nBo', 'Hi\n\nSent from my iPhone', 'Thanks,\n\nI will send you the numbers of the last three months tomorrow.']) expect(letter(body).kept, body).toBe(false)
})

test('takes tracking out of links without breaking them', () => {
  const url = 'https://a.test/p'
  expect(shortLinks(`${url}?utm_source=x&id=5`)).toBe(`${url}?id=5`)
  expect(shortLinks(`${url}?id=5&utm_source=x&utm_medium=y&b=1`)).toBe(`${url}?id=5&b=1`)
  expect(shortLinks(`${url}?utm_source=x&fbclid=y`)).toBe(url)
  expect(shortLinks(`[a](${url}?gclid=x&id=5) and <${url}?trk=1>`)).toBe(`[a](${url}?id=5) and <${url}>`)
  expect(shortLinks('Really?yes=no&so what')).toBe('Really?yes=no&so what')
})

test('takes long and hostile letters in short time', () => {
  const start = performance.now()
  for (const body of ['Thanks!\n'.repeat(20_000), 'a '.repeat(100_000), `${'Thanks '.repeat(20_000)}\nI`, 'this message '.repeat(15_000), '?a=b'.repeat(40_000), 'received '.repeat(20_000) + ' confidential email', '1'.repeat(200_000), `Hi${' '.repeat(190_000)}x`, '['.repeat(190_000)]) text(body)
  expect(performance.now() - start).toBeLessThan(4_000)
})
