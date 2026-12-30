import { htmlToMarkdown } from '../ingest/html.ts'
import type { Body } from './mime.ts'

/** Longer than any letter somebody types. */
const MAX_CHARS = 20_000

const named = (names: string) => new RegExp(String.raw`\b(?:class|id)\s*=\s*["']?[^"'>]*(?:${names})`, 'i')
/** What mail programs mark as signature or as the mail that is answered. */
const MARKED = named(String.raw`\bgmail_(?:signature|quote|extra_quote|attr)|\bmoz-(?:signature|cite-prefix)|\byahoo_quoted|\bprotonmail_(?:signature|quote)|\bms-outlook-mobile-(?:signature|reference)|\bzmail_extra|\bOutlookMessageHeader|\bfront-(?:signature|blockquote)`)
const CITED = /^<blockquote\b.*\btype\s*=\s*["']?cite/is
/** Outlook only draws a line above the old mail, which then goes on to the end. */
const REST = named(String.raw`\bdivRplyFwdMsg|\bappendonsend|\bmail-editor-reference-message-container|\bOLK_SRC_BODY_SECTION|\breplySplit`)
/** Text for the preview in a list of mails, and other things nobody sees when reading it. */
const UNSEEN = /\bstyle\s*=\s*["'][^"'>]*(?:display\s*:\s*none|mso-hide\s*:\s*all)/i
const NO_END = /^(?:br|img|hr|input|meta|link|wbr|col|area|html|body|head)$/i
const MAX_HTML = 400_000

/** Turns HTML into Markdown without the parts this person didn't write. An unclosed element goes on to the end, as in a browser. */
function fromHtml(html: string) {
  const source = html.slice(0, MAX_HTML)
  let own = ''
  let at = 0
  /** The element being left out, and how many of its kind are open inside it. */
  let inside = ''
  let depth = 0
  for (const match of source.matchAll(/<(\/?)([a-z][\w:]*)\b[^<>]{0,4000}>/gi)) {
    const [tag, slash] = match
    const name = match[2].toLowerCase()
    if (inside) {
      if (name === inside) depth += slash ? -1 : 1
      if (depth === 0) (inside = ''), (at = match.index + tag.length)
      continue
    }
    if (slash) continue
    const rest = REST.test(tag)
    if (!rest && !MARKED.test(tag) && !CITED.test(tag) && !UNSEEN.test(tag)) continue
    if (!rest && NO_END.test(name)) continue
    own += source.slice(at, match.index)
    if (rest) return htmlToMarkdown(own)
    inside = name
    depth = 1
  }
  return htmlToMarkdown(inside ? own : own + source.slice(at))
}

/** Joins the lines that were only broken to fit in 78 columns (RFC 3676). */
const unflow = (text: string) => text.replace(/^(?!-- $)(?!>)(.*) \n(?!>|-- ?$|\n)/gm, '$1 ')

const MARK = String.raw`[*_>|\s]*`
/** "On Tue, Ada wrote:" in the languages mail programs use. */
const WROTE = String.raw`(?:wrote|writes|schrieb|geschrieben|a écrit|écrit|escribió|escribio|ha scritto|escreveu|schreef|skrev|kirjoitti|napisał(?:\(a\))?|napsal(?:\(a\))?|yazdı|написала?|пише|пишет|a scris|írta|写道|寫道|のメール|님이 작성)`
const ATTRIBUTION = new RegExp(String.raw`^${MARK}(?:(?:on|am|le|el|il|em|op|den|dne|dnia|в|vào|pada|2\d{3}|\d{1,2}|於|在|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*)(?![a-z])[^\n]{4,300}?|[^\n]{0,120}[<(]?[\w.+-]+@[\w.-]+[^\n]{0,40}?)${WROTE}[^\n:：]{0,40}[:：]${MARK}$`, 'iu')
const DIVIDER = new RegExp(String.raw`^${MARK}(?:-{2,}|_{2,}|={2,}|\+{2,})\s*(?:original|forwarded|ursprüngliche|weitergeleitete|message d'origine|message transféré|mensaje original|mensaje reenviado|mensagem original|mensagem encaminhada|messaggio originale|messaggio inoltrato|oorspronkelijk|doorgestuurd|пересылаемое|исходное|reply|原始|转发|轉寄)[^\n]{0,60}$|^${MARK}(?:begin forwarded message|anfang der weitergeleiteten|début du message (?:réexpédié|transféré)|inicio del mensaje reenviado|inizio messaggio inoltrato)[^\n]{0,20}:?${MARK}$|^${MARK}-{3,} ?on [^\n]{4,200} wrote ?-{3,}${MARK}$`, 'iu')
const FORWARDED = /forward|weitergeleitet|transf[ée]r|réexp|reenvi|encaminh|inoltrat|doorgestuurd|пересыла|转发|轉寄/i
/** The little table Outlook and phones put above the mail that is answered. */
const FROM_LINE = new RegExp(String.raw`^${MARK}(?:from|von|de|da|van|från|fra|od|от|kimden|发件人|寄件者|差出人|보낸 사람)${MARK}[:：]${MARK}\S`, 'iu')
const OTHER_LINE = new RegExp(String.raw`^${MARK}(?:sent|date|to|subject|cc|reply-to|gesendet|datum|an|betreff|envoyé|date|à|objet|enviado(?: el)?|fecha|para|asunto|assunto|data|inviato|a|oggetto|verzonden|aan|onderwerp|skickat|till|ämne|дата|кому|тема|发送时间|收件人|主题|日期|宛先|件名)${MARK}[:：]`, 'iu')

/** How many lines from this one on are "On Tue, Ada wrote:", which can be broken into up to three. */
function attribution(lines: string[], i: number) {
  for (let n = 1; n <= 3; n++) {
    const rows = lines.slice(i, i + n).map((l) => l.trim())
    // What stands above it, in a line of its own, is somebody's answer.
    if (rows.some((r) => !r) || (n > 1 && !/\d|@/.test(rows[0]))) return 0
    if (ATTRIBUTION.test(rows.join(' '))) return n
  }
  return 0
}

/** Keeps what this person wrote, above, below and between what they answered. */
function stripQuotes(text: string) {
  const lines = text.split('\n')
  const quoted = (i: number) => /^\s{0,3}>/.test(lines[i] ?? '')
  const next = (i: number) => {
    while (i < lines.length && !lines[i].trim()) i++
    return i
  }
  const out: string[] = []
  let forwarded = false
  for (let i = 0; i < lines.length; i++) {
    if (quoted(i)) continue
    const line = lines[i]
    if (line.length > 600 || !line.trim()) {
      out.push(line)
      continue
    }
    if (DIVIDER.test(line)) {
      forwarded = FORWARDED.test(line)
      break
    }
    if (FROM_LINE.test(line) || OTHER_LINE.test(line)) {
      const block = lines.slice(i, i + 7)
      if (block.some((l) => FROM_LINE.test(l)) && block.filter((l) => FROM_LINE.test(l) || OTHER_LINE.test(l)).length >= 3) {
        // The line drawn above it.
        while (out.length && /^[\s_*-]*$/.test(out.at(-1)!)) out.pop()
        break
      }
    }
    const rows = attribution(lines, i)
    if (rows) {
      // Nothing marks where the old mail ends, so all of it goes.
      if (!quoted(next(i + rows)) && out.some((l) => l.trim())) break
      i += rows - 1
      continue
    }
    // An attribution in a language not known here: it has a date or address, ends in a colon, and a quote follows.
    if (/[:：]\s*$/.test(line) && /\d{4}|@/.test(line) && quoted(next(i + 1))) continue
    out.push(line)
  }
  return { text: out.join('\n'), forwarded }
}

const SIGN_OFF = new RegExp(String.raw`^${MARK}(?:(?:(?:kind|best|warm|warmest|many|with|all|my|the) )*(?:regards|wishes|best|thanks|cheers)|thanks(?: (?:again|so much|a lot|and regards|in advance|you))*|thank you(?: (?:so|very) much| again| in advance)?|cheers|sincerely|yours(?: (?:truly|sincerely|faithfully))?|respectfully|talk soon|take care|br|rgds|ciao|(?:mit )?(?:freundliche[nr]?|viele[n]?|beste[n]?|liebe|herzliche[n]?|schöne) grü(?:ß|ss)en?|mfg|vg|lg|cordialement|bien (?:à vous|cordialement)|(?:un )?(?:cordial )?saludos?(?: cordiales)?|atentamente|abrazos?|atenciosamente|abraços?|obrigad[oa]|cordiali saluti|distinti saluti|met vriendelijke groet(?:en)?|groeten|с уважением|спасибо)[\s,.!*_-]*$|^${MARK}(?:(?:kind|best|warm|many) )?regards[\s,.-]+(?:[\p{L}.'-]+ ?){1,4}$`, 'iu')
/** Says nothing by itself, unlike "Thanks!". */
const ONLY_POLITE = /regards|wishes|grü(?:ß|ss)|mfg|cordial|saludo|atentamente|saluti|groet|sincerely|yours|уважением/i
const SENT_FROM = new RegExp(String.raw`^${MARK}(?:sent from (?:my |a |mail |outlook|yahoo|proton)|get outlook for |von meinem [^\n]{1,30} gesendet|gesendet (?:von|mit) |envoyé (?:de(?:puis)? |à partir )|enviado desde |enviado do )[^\n]{0,120}$`, 'iu')
const MARKER = /^\s*(?:-- ?|—|–|_{2,}|-{3,}|\*{3,}|={3,})\s*$/
const FOOTER = /\b(?:unsubscribe|opt[- ]out|manage (?:your )?(?:preferences|subscription)|view (?:this )?(?:email |it )?in (?:your |a )?browser|virus-free|scanned (?:by|for)|consider the environment|sent (?:from|via|with|using) |get outlook for|abmelden|abbestellen|se désabonner|darse de baja|cancelar inscrição|отписаться)/i
const LEGAL = /\b(?:confidential(?:ity)?|privileged|intended (?:solely |only )?(?:for|recipient)|vertraulich|confidentiel|confidencial|riservat[eo]|vertrouwelijk|disclaimer)\b/i
const LEGAL_TOO = /\b(?:recipient|e-?mail|message|disclos|delete|notify|virus|liab|unauthori[sz]ed|nachricht|destinataire|destinatari|ontvanger|sender)/i

/** Names, titles, numbers and links at the end of a mail, but not a last sentence that somebody added. */
const isSentence = (line: string) => line.replace(/https?:\/\/\S+/g, '').trim().length > 90 || (/[?!.]\s*$/.test(line) && line.trim().split(/\s+/).length > 6)

function stripSignature(text: string) {
  const paragraphs = text.split(/\n[ \t]*\n/).filter((p) => !(LEGAL.test(p) && LEGAL_TOO.test(p) && p.length > 80))
  const lines = paragraphs.join('\n\n').trimEnd().split('\n')
  // Footers come one below the other, so only from the end.
  while (lines.length > 1 && (!lines.at(-1)!.trim() || (lines.at(-1)!.length < 250 && FOOTER.test(lines.at(-1)!)) || MARKER.test(lines.at(-1)!))) lines.pop()
  for (let i = Math.max(0, lines.length - 60); i < lines.length; i++) {
    const rest = lines.slice(i + 1).filter((l) => l.trim())
    if (lines[i].trimEnd() === '--') return lines.slice(0, i).join('\n')
    // A "PS" comes right after the name. What comes later is a slogan or a warning.
    if (rest.slice(0, 3).some(isSentence) || rest.some((l) => /^\W*p\.? ?s\b/i.test(l))) continue
    const above = lines.slice(0, i).join('\n')
    if (SENT_FROM.test(lines[i]) || (MARKER.test(lines[i]) && rest.length <= 15)) return above
    if (SIGN_OFF.test(lines[i])) return above.trim() || ONLY_POLITE.test(lines[i]) ? above : lines[i]
  }
  return lines.join('\n')
}

/** What a link points to can say who got it, and nobody reads such an address anyway. */
const MAX_URL = 120
export const shortLinks = (text: string) =>
  text
    // "example.com<https://example.com/>", as Outlook writes a link in plain text.
    .replace(/(https?:\/\/[^\s<>]+)\s?<https?:\/\/[^\s<>]*>/g, '$1')
    .replace(/\s?<(?:mailto|tel):[^\s<>]*>/g, '')
    .replace(/\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)/g, (all, label: string, url: string) => (url.length > MAX_URL ? label : all))
    .replace(/<?(https?:\/\/[^\s<>)\]]+)>?/g, (all, url: string) => (url.length > MAX_URL ? '[link]' : all))
    .replace(/[?&](?:utm_\w+|mc_[ce]id|fbclid|gclid|_hs\w+|trk)=[^\s&)>\]]*/gi, '')
    .replace(/\[(?:cid|image|inline image)[^\]\n]{0,200}\]/gi, '')

export type Letter = { text: string; /** Whether something was passed on, which is not this person's own text. */ forwarded: boolean }

/** What somebody actually wrote in a mail, as Markdown. */
export function letterText(body: Body): Letter {
  const plain = body.flowed ? unflow(body.plain ?? '') : body.plain ?? ''
  // Some senders put only "This mail needs HTML" in the plain version.
  const usePlain = !body.html || (plain.trim() !== '' && !(plain.length < 300 && /\bhtml\b|\bbrowser\b/i.test(plain)))
  const source = usePlain ? plain : fromHtml(body.html!)
  const { text, forwarded } = stripQuotes(source.slice(0, 200_000).replace(/\u00a0/g, ' '))
  const own = shortLinks(stripSignature(text)).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
  return { text: own.slice(0, MAX_CHARS), forwarded }
}
