import { isPlanted } from '../agents/planted.ts'
import { compact, toMarkdown } from '../ingest/clean.ts'

const EMAIL = /[\p{L}\p{N}._%+'-]{1,64}(?:@|\s?[[(]at[\])]\s?)[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+/giu
const PHONE = /(?<![\p{L}\p{N}])\+?\(?\p{Nd}(?:[ ().\/\u2010-\u2015-]{0,3}\p{Nd}){7,14}(?![\p{L}\p{N}])/gu
/** Dates, ranges of years and round amounts, which have as many digits as a phone number. */
const NOT_PHONE = /^(?:\d{4}[-./]\d\d?[-./]\d\d?(?!\d)|\d\d?[-./]\d\d?[-./](?:19|20)\d\d(?!\d)|(?:19|20)\d\d\D+(?:19|20)\d\d(?!\d)|\d{1,3}(?:[. ]000){2,}$)/

/** Hides email addresses and phone numbers. When in doubt it hides, so a long order number can go too. */
export const hideContacts = (text: string) =>
  text.replace(EMAIL, '[email]').replace(PHONE, (found) => {
    const digits = found.match(/\p{Nd}/gu)!.length
    return NOT_PHONE.test(found) || (digits < 9 && !found.startsWith('+')) ? found : '[phone]'
  })

/** For text that is already clean, such as clean_body. */
export const safe = (text: string) => (isPlanted(text) ? '[hidden]' : hideContacts(text))
/** For text that was never cleaned: notes, insights, properties. */
export const cleaned = (text: string) => safe(compact(toMarkdown(text)))
/** On one line, so that it can't start a heading or a list of its own. */
export const line = (text: string) => cleaned(text).replace(/\s+/g, ' ')
/** A name or title, without anything that could end the bold text or heading it is put in. */
export const label = (text: string) => line(text).replace(/[*_`#<>|\\]+/g, ' ').replace(/\s+/g, ' ').trim()
/** Someone else's text as a quote. Whatever headings or front matter it has stay inside. */
export const quote = (text: string) => text.replace(/^/gm, '> ').replace(/ +$/gm, '')

/** On the high side, so that a batch never turns out too large: names, dates and marks take more tokens than prose, other scripts even more. */
export function estimateTokens(text: string) {
  const plain = text.match(/[\0-\x7f]/g)?.length ?? 0
  return Math.ceil(plain / 2.3 + (text.length - plain) / 1.3)
}

/** Cuts long text at the end of a paragraph, line, sentence or word, whichever comes first in that order. */
export function pieces(text: string, max: number) {
  const out: string[] = []
  let rest = text
  while (rest.length > max) {
    const head = rest.slice(0, max)
    const at = ['\n\n', '\n', '. ', ' '].map((end) => head.lastIndexOf(end) + end.trimEnd().length).find((n) => n > max / 2)
    // Not through the middle of an emoji.
    const end = at ?? (/[\ud800-\udbff]$/.test(head) ? max - 1 : max)
    out.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  return [...out, rest].filter(Boolean)
}
