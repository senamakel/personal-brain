/** A number that could be a code: "482913", "482 913", "G-482913". */
const CODE = String.raw`(?<![\p{L}\p{N}.,+/-])(?:[A-Z]{1,3}-)?\d(?:[ -]?\d){3,7}(?![\p{N}/])(?![.,]\d)`
/** What such a code is called. Not zip, area or discount codes. */
const CODE_NAME = String.raw`(?:(?<!(?:zip|postal|area|country|dress|promo|discount|voucher|referral|invite|source|qr|error|coupon)[ -]?)\bcode\b|\botp\b|\bpasscode\b|one[- ]?time (?:password|pin|passcode)|verification|\b(?:m?tan|pin)\b|\bc[oó]digo\b|\bcodice\b|\bkod(?:u|unuz)?\b|[\p{L}]*code\b(?<=(?:bestätigungs|sicherheits|verifizierungs|anmelde|einmal|zugangs)code)|код|验证码|驗證碼|認証コード|認証番号|인증번호)`
const ONE_TIME = [
  new RegExp(`${CODE_NAME}[^\\n]{0,60}?${CODE}`, 'iu'),
  new RegExp(`${CODE}[^\\n]{0,60}?${CODE_NAME}`, 'iu'),
]
/** Nobody chats about a code in a whole page, but such a page may well have a number in it. */
const MAX_CODE_CHARS = 400

const AMOUNT = /(?:[$€£¥₹₺₽₩]|\b(?:usd|eur|gbp|inr|rs|aed|chf|try|sgd|cad|aud|jpy)\b\.?)\s?\d|\d[\d.,]*\s?(?:[$€£¥₹₺₽₩]|\b(?:usd|eur|gbp|inr|aed|chf|try|sgd|cad|aud|jpy|tl)\b)/i
const BOOKED = /\b(?:debited|credited|withdrawn|withdrawal|spent|purchase|transaction|charged|declined|abgebucht|gutschrift|kartenzahlung|umsatz|compra|cargo|retiro|harcama)\b/i
const ACCOUNT = /\b(?:a\/c|acct|account|card|karte|konto|tarjeta|cuenta|kart)\b[^\n]{0,25}?(?:[x*•.]{2,}\s?\d{2,6}|\bending\b[^\n]{0,10}\d{3,4}|\b\d{4}\b)|\b(?:avl|avbl|available|current)\.? (?:bal|balance|limit)\b|\bupi ref\b/i

/**
 * One-time codes and automatic bank messages. They are worthless as facts about people and a risk anywhere
 * else, so they never go to a model. This knows common wordings and will miss others.
 */
export function isSensitive(text: string) {
  if (text.length <= MAX_CODE_CHARS && ONE_TIME.some((p) => p.test(text))) return true
  return AMOUNT.test(text) && BOOKED.test(text) && ACCOUNT.test(text)
}
