import { expect, test } from 'vitest'
import { isSensitive } from './sensitive.ts'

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
