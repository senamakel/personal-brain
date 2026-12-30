/** A number that could be a code: "482913", "482 913", "G-482913". */
const CODE = String.raw`(?<![\p{Script=Latin}\p{Script=Cyrillic}\p{N}.,+/-])(?:[A-Z]{1,3}-)?\d(?:[ -]?\d){3,7}(?![\p{N}/])(?![.,]\d)`
/** What only such a code is called. */
const NAME = String.raw`(?:\botp\b|\bpasscode\b|one[- ]?time (?:password|pin|passcode|code)|\bverification\b|\b(?:login|log-?in|sign-?in|security|access|confirmation|activation|authentication) code\b|\bm?tan\b|(?:bestätigungs|sicherheits|verifizierungs|anmelde|einmal|zugangs)code|verificaci[oó]n|di verifica|doğrulama|подтверждения|验证码|驗證碼|認証コード|認証番号|인증번호)`
/** "Code" can also be a program, so here the number has to come right after or before it. Not zip or discount codes. */
const WORD = String.raw`(?<![\p{L}\p{N}])(?<!(?:zip|postal|post|area|country|dress|promo|discount|voucher|referral|invite|source|qr|error|coupon)[ -]?)(?:code|pin|c[oó]digo|codice|kodu?|код)(?![\p{L}\p{N}])`
const ONE_TIME = [
  new RegExp(`${NAME}[^\\n]{0,60}?${CODE}`, 'iu'),
  new RegExp(`${CODE}[^\\n]{0,60}?${NAME}`, 'iu'),
  new RegExp(`${WORD}\\s*(?:is|was|ist|es|è)?\\s*[:=-]?\\s*${CODE}`, 'iu'),
  new RegExp(`${CODE}\\s+(?:is|as|ist|es|è)\\s+[^\\n]{0,30}?${WORD}`, 'iu'),
]
/** Nobody chats about a code in a whole page, but such a page may well have a number in it. */
const MAX_CODE_CHARS = 400

const AMOUNT = /(?:[$€£¥₹₺₽₩]|\b(?:usd|eur|gbp|inr|rs|aed|chf|try|sgd|cad|aud|jpy)\b\.?)\s?\d|\d[\d.,]*\s?(?:[$€£¥₹₺₽₩]|\b(?:usd|eur|gbp|inr|aed|chf|try|sgd|cad|aud|jpy|tl)\b)/i
const BOOKED = /\b(?:debited|credited|withdrawn|withdrawal|spent|purchase|transaction|charged|declined|abgebucht|gutschrift|kartenzahlung|umsatz|compra|cargo|retiro|harcama)\b/i
/** "XX1234", "**** 1234", "ending in 1234" or a balance: only a bank writes like this. */
const MASKED = /(?:[x*•]{2,}[ -]?\d{2,6}\b)|\bend(?:ing|s) (?:in|with)? ?\d{3,4}\b|\b(?:avl|avbl|available|current|remaining)\.? (?:bal|balance|credit|limit)\b|\bupi ref\b/i
const AUTOMATIC = /\b(?:dear|your (?:a\/c|account|card)|if not (?:you|done)|not you\?|call \d|ref(?:erence)?\.? ?(?:no|id|#|:)|(?:ihr|sehr geehrte)|su (?:cuenta|tarjeta))/i
const ACCOUNT = /\b(?:a\/c|acct|account|card|karte|konto|tarjeta|cuenta|kart|upi)\b/i

/**
 * One-time codes and automatic bank messages. They are worthless as facts about people and a risk anywhere
 * else, so they never go to a model. This knows common wordings and will miss others.
 */
export function isSensitive(text: string) {
  if (text.length <= MAX_CODE_CHARS && ONE_TIME.some((p) => p.test(text))) return true
  // "I spent $20 on my card" is something a friend writes, so without a masked number it also has to look automatic.
  return AMOUNT.test(text) && (MASKED.test(text) || (BOOKED.test(text) && ACCOUNT.test(text) && AUTOMATIC.test(text)))
}

/** What comes in by mail and hardly ever in a chat: accounts, papers and letters from a bank, doctor or office. */
const MAIL = [
  // Passwords and sign-ins. Resetting one takes a link that must not be anywhere else.
  /\b(?:reset|forgot(?:ten)?|recover|change[ds]?|set|create|choose)\b[^.\n]{0,25}\b(?:your |the |my |a )?(?:new |account )?(?:password|passphrase|passcode)\b/i,
  // "Password - x", "the password for the site is x". Also hits "the password is wrong", which is no loss.
  /(?<!\p{L})(?:password|passcode|passphrase|passwort|kennwort|contraseña|mot de passe|senha|пароль)(?!\p{L})[^.\n]{0,40}?(?:(?<!\p{L})(?:is|as|ist|lautet|es|est|é)(?!\p{L})|[:=\u2013-])\s*\S/iu,
  /\b(?:pin|access|door|gate|entry|alarm)(?: ?(?:code|number|no))?\b\.?\s*(?:is|[:=\u2013-])?\s*\d{4,8}\b/i,
  /\b(?:passwort|kennwort)\b[^.\n]{0,30}\b(?:zurücksetzen|vergessen|ändern)\b|\b(?:restablecer|cambiar)\b[^.\n]{0,20}\bcontraseña\b|\bréinitialis\w+[^.\n]{0,25}\bmot de passe\b/iu,
  /\b(?:new|unusual|suspicious|unrecogni[sz]ed) (?:sign-?in|log-?in|device)\b|\b(?:verify|confirm) your (?:e-?mail|account|identity)\b|\b(?:magic|one[- ]time|sign-?in|log-?in) link\b|\btwo-factor\b|\b2fa\b[^.\n]{0,30}\bcode|\b(?:recovery|backup) (?:codes?|key|phrase)\b|\bseed phrase\b/i,
  // Money: statements and details of an account, not talk about prices.
  /\b(?:account|bank|credit card|card) statement\b|\bkontoauszug\b|\b(?:pay ?slip|pay ?stub|payslips|gehaltsabrechnung|lohnabrechnung|form 16|w-?2 form|tax return|steuerbescheid|steuererklärung)\b/i,
  /\b(?:a\/c|account|routing|sort|swift|ifsc|konto)\b\.?[ -]?(?:no|number|num|code|nr|nummer|#)?\.?\s*(?:is|:|=|#|-)?\s*(?:[A-Z]{4}0)?\d[\d -]{5,}/i,
  /\b(?:ssn|social security (?:no|number)|aadhaar|pan (?:card|no|number)|tax id|steuer-?id|national id|driver'?s? licen[cs]e (?:no|number))\b/i,
  /\b(?:swift|bic|ifsc)(?: ?code)?\s*[:=-]\s*[A-Z]{4}[A-Z0-9]{4,7}\b/i,
  /\bpassport\b[^\n]{0,40}(?:\b(?:cop(?:y|ies)|scans?|numbers?|no|photos?|details|page|attached)\b|[:#]|\d{6})|\b(?:my|your|his|her|their|attached|attach|copy of|scan of)\b[^\n]{0,40}\bpassport\b/i,
  // Health: about somebody's own, not a company in that field.
  /\b(?:my|your|her|his|our|the) (?:doctor|gp|therapist|psychiatrist|gyna?ecologist|diagnosis|prescription|medication|surgery|biopsy|pregnancy|test results?|lab results?|blood (?:test|work)|mri|ct scan|x-?ray|chemo(?:therapy)?|insurance claim|medical (?:records?|history|condition|report|leave))\b/i,
  /\b(?:diagnosed with|patient (?:name|id)|lab report|doctor'?s appointment|sick leave|on antidepressants|surgery|chemotherapy|miscarriage|hospitali[sz]ed|in (?:the )?hospital|admitted to|arzttermin|krankschreibung|krankmeldung|diagnose|befund|laborwerte|rezept vom arzt|cita médica|ordonnance)\b/i,
]
const BANK_WORD = /\b(?:iban|swift|bic|ifsc|routing (?:no|number)|sort code|beneficiary|(?:bank )?account (?:no|number|name|details)|bank details|bankverbindung|kontonummer)\b/i
const LONG_NUMBER = /\d(?:[ -]?\d){5,}/
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){3,7}(?: ?[A-Z\d]{1,3})?\b/g
const CARD = /(?<![\d.,/-])\d(?:[ -]?\d){12,18}(?![\d/-])/g

/** The check digits of an IBAN, so that an order number isn't taken for one. */
function isIban(text: string) {
  const code = text.replaceAll(' ', '')
  if (code.length < 15 || code.length > 34) return false
  let rest = 0
  for (const c of code.slice(4) + code.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97
  return rest === 1
}
/** The check digit of a payment card. */
function isCard(text: string) {
  const digits = text.replace(/\D/g, '')
  if (!/^(?:4|5[1-5]|2[2-7]|3[47]|6(?:011|5|0|2))/.test(digits) || new Set(digits).size < 2) return false
  const sum = [...digits].reverse().reduce((s, c, i) => s + (i % 2 ? (Number(c) * 2 > 9 ? Number(c) * 2 - 9 : Number(c) * 2) : Number(c)), 0)
  return sum % 10 === 0
}

/** Stricter, for mail. Whole subjects of life end up there, so when in doubt a mail stays out. */
export function isSensitiveMail(original: string) {
  // Without Markdown, or "Door code: **4821**" would not be seen.
  const text = original.replace(/[*_`]+/g, '')
  return isSensitive(original) || isSensitive(text) || (BANK_WORD.test(text) && LONG_NUMBER.test(text))
    || MAIL.some((p) => p.test(text)) || (text.match(IBAN) ?? []).some(isIban) || (text.match(CARD) ?? []).some(isCard)
}
/** Sources where the stricter rules count, for mail that comes in another way than through our own readers. */
const MAIL_SOURCES = new Set(['gmail', 'apple-mail'])
export const isSensitiveIn = (source: string, text: string) => (MAIL_SOURCES.has(source) ? isSensitiveMail(text) : isSensitive(text))
