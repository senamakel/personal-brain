import { extractRules } from './rules.ts'
import { parseAddresses } from '../mail/mime.ts'
import { expect, test } from 'vitest'
import { isSensitive, isSensitiveMail } from './sensitive.ts'

test.each([
  'Your verification code is 482913',
  '482 913 is your Example code. Don\'t share it.',
  'G-482913 is your Google verification code.',
  'Login code: 48213. Do not give this code to anyone, even if they say they are from Telegram!',
  'Use OTP 4821 to pay at Example Shop',
  'Ihr Bestätigungscode lautet 482913',
  'mTAN: 482913 für die Überweisung',
  'Tu código de verificación es 482913',
  'Ваш код: 482913',
  '您的验证码是482913，请勿泄露',
  'INR 1,250.00 debited from A/c XX1234 on 01-02-26. Avl Bal INR 9,000.00',
  'Your card ending in 1234 was charged $25.10 at Example Store',
  'Dear customer, a transaction of EUR 25,10 was declined on your account. Call 0800 for help',
])('never goes to a model: %s', (text) => expect(isSensitive(text)).toBe(true))

test.each([
  'We raised 2500000 last year and want to hire 12 engineers',
  'My zip code is 94110, come over',
  'The discount code works until 2027, about 4000 people used it',
  'I wrote 12000 lines of code',
  'Can you review my code? PR 48213',
  'I spent $2000 on my card this month, crazy',
  'We charge $500 per month, and a transaction costs $1',
  'Call me on +1 415 555 0100',
  'Our available budget is $50,000 for this',
  'Meet at 10:30 on 2026-05-01?',
  `${'We talked about the code base for a long time. '.repeat(12)} 48213 users.`,
])('is a normal message: %s', (text) => expect(isSensitive(text)).toBe(false))

test.each([
  'Click here to reset your password', 'I forgot the password again', 'Password: hunter22', '**Password:** hunter22', 'username - ada\npassword - hunter22', 'The password for the site is hunter22', 'Unser Kennwort lautet hunter22', 'Pin code - 482913',
  'New sign-in from a phone', 'Please verify your email', 'Your bank statement for March is ready', 'Here is my payslip', 'I sent the tax return',
  'Account No: 12345678 at Example Bank', '*Account number*\n12345678\n*Name* Ada', 'IFSC code : ABCD0123456', 'Swift: ABCDEFGH', 'DE89 3704 0044 0532 0130 00', 'Card 4111 1111 1111 1111, 12/29',
  'Attached is a copy of my passport', 'Passport: X1234567', 'My SSN is on the form', 'My doctor called with the test results', 'She was diagnosed with something', 'I am in hospital until Friday', 'Morgen habe ich einen Arzttermin',
])('mail that never goes to a model: %s', (text) => expect(isSensitiveMail(text)).toBe(true))
test.each([
  'We build software for hospitals and doctors', 'Our bank partner wants to see the deck', 'Can you open a second account for the team in the app?', 'Order 4111 1111 1111 1112 has shipped', 'The invoice 2026-03-1234 is attached',
  'We moved from passwords to passkeys last year', 'I will be at the airport, passport control takes long', 'Call me on +49 30 5550123', 'Our raise is $2,500,000 at a cap of 20,000,000', 'The statement you made on stage was great',
])('normal mail: %s', (text) => expect(isSensitiveMail(text)).toBe(false))
test('chats are judged as before', () => expect(isSensitive('Here is my payslip, my doctor and my passport number')).toBe(false))
test('sees a code in a mail through its Markdown', () => {
  expect(isSensitiveMail('See you at the flat.\nDoor code: **4821**')).toBe(true)
  expect(isSensitiveMail('See you at the flat, number **4821**')).toBe(false)
})

test('a long text without spaces takes no time, wherever it comes from', () => {
  const start = performance.now()
  for (const piece of ['1', 'a', 'x', '•', '1.', '1,', '(', 'a@', 'a.', '((a', '"', 'sk-', 'a-']) {
    const text = piece.repeat(Math.ceil(60_000 / piece.length))
    extractRules(text)
    isSensitiveMail(text)
    parseAddresses(text)
  }
  expect(performance.now() - start).toBeLessThan(2_000)
})
test('and what was found before still is', () => {
  expect(extractRules('write to a.b+c@orbit.example, or +49 170 1234567').map((f) => f.value)).toEqual(['a.b+c@orbit.example', '+491701234567'])
  expect(isSensitive('Your card XX1234 was debited 1.234,50 € today')).toBe(true)
  expect(isSensitive('Your card •••• 1234 was debited EUR 5')).toBe(true)
  expect(parseAddresses('ada@x.example (Ada (work) Example), bo@x.example (Bo), Cy <cy@x.example>')).toEqual([{ email: 'ada@x.example', name: 'work' }, { email: 'bo@x.example', name: 'Bo' }, { email: 'cy@x.example', name: 'Cy' }])
})
