import { TextDecoder } from 'node:util'

/** More than any real mail has. Past these it is broken or hostile, and what was found so far is used. */
const MAX_DEPTH = 12
const MAX_PARTS = 300
const MAX_HEADERS = 512 * 1024
/** Enough for any letter. The rest of a longer text is dropped before it is decoded. */
const MAX_TEXT = 1024 * 1024

export type Headers = Map<string, string[]>
export type Address = { email: string; name?: string }

/** Text in whatever encoding it says it has. Never throws: an unknown one is read as UTF-8 or, if it isn't that, Western European. */
export function decodeCharset(bytes: Uint8Array, charset?: string) {
  const name = charset?.trim().toLowerCase().replace(/^["']|["']$/g, '')
  if (name && !/^(?:us-ascii|ascii|utf-?8|unknown.*|default)$/.test(name)) {
    try {
      return new TextDecoder(ALIAS[name] ?? name).decode(bytes)
    } catch {
      // Not one that exists.
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder(name && /utf-?8/.test(name) ? 'utf-8' : 'windows-1252').decode(bytes)
  }
}
const ALIAS: Record<string, string> = { cp1252: 'windows-1252', cp1251: 'windows-1251', cp1250: 'windows-1250', cp932: 'shift_jis', cp936: 'gbk', cp949: 'euc-kr', ks_c_5601: 'euc-kr', 'iso-8859-8-i': 'iso-8859-8' }

const hexValue = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1)

export function decodeQuotedPrintable(bytes: Uint8Array) {
  const out = Buffer.allocUnsafe(bytes.length)
  let n = 0
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i]
    if (c !== 61) {
      out[n++] = c
      continue
    }
    const [high, low] = [hexValue(bytes[i + 1]), hexValue(bytes[i + 2])]
    if (high >= 0 && low >= 0) {
      out[n++] = high * 16 + low
      i += 2
      continue
    }
    // A "=" at the end of a line joins it with the next one, also if spaces were added after it.
    let end = i + 1
    while (bytes[end] === 32 || bytes[end] === 9) end++
    if (bytes[end] === 13) end++
    if (bytes[end] === 10 || end >= bytes.length) i = end
    else out[n++] = c
  }
  return out.subarray(0, n)
}

/** Decodes "=?utf-8?B?R3LDvMOfZQ==?=" in a header. */
export function decodeWords(text: string) {
  if (!text.includes('=?')) return text
  // Words next to each other are one text, even if a letter is split between them.
  return text.replace(/=\?[^?\s]+\?[bq]\?[^?]*\?=(?:\s+(?==\?)|=\?[^?\s]+\?[bq]\?[^?]*\?=)*/gi, (run) => {
    let out = ''
    let bytes: Buffer[] = []
    let last = ''
    const flush = () => {
      if (bytes.length) out += decodeCharset(Buffer.concat(bytes), last)
      bytes = []
    }
    for (const [, charset, encoding, content] of run.matchAll(/=\?([^?*\s]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi)) {
      if (charset.toLowerCase() !== last) flush()
      last = charset.toLowerCase()
      bytes.push(encoding.toLowerCase() === 'b' ? Buffer.from(content, 'base64') : Buffer.from(decodeQuotedPrintable(Buffer.from(content.replaceAll('_', ' '), 'latin1'))))
    }
    flush()
    return out
  })
}

/** Where the headers end and where the body starts. */
function splitHead(bytes: Buffer): [number, number] {
  if (bytes[0] === 10) return [0, 1]
  if (bytes[0] === 13 && bytes[1] === 10) return [0, 2]
  const lf = bytes.indexOf('\n\n')
  const crlf = bytes.indexOf('\r\n\r\n')
  if (crlf >= 0 && (lf < 0 || crlf < lf)) return [crlf, crlf + 4]
  return lf >= 0 ? [lf, lf + 2] : [bytes.length, bytes.length]
}

export function parseHeaders(bytes: Buffer): Headers {
  const headers: Headers = new Map()
  const text = decodeCharset(bytes.subarray(0, MAX_HEADERS))
  for (const line of text.replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon < 1) continue
    const name = line.slice(0, colon).trim().toLowerCase()
    const values = headers.get(name)
    if (values) values.push(line.slice(colon + 1).trim())
    else headers.set(name, [line.slice(colon + 1).trim()])
  }
  return headers
}

/** The value and parameters of a header like "text/plain; charset=utf-8". */
export function parseParams(header = '') {
  const params: Record<string, string> = Object.create(null)
  for (const [, key, quoted, plain] of header.matchAll(/;\s*([\w-]+)(?:\*\d*\*?)?\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]*))/g)) params[key.toLowerCase()] ??= quoted?.replace(/\\(.)/g, '$1') ?? plain
  return { value: header.split(';', 1)[0].trim().toLowerCase(), params }
}

/** From the first bracket to the last. Not a regex: many open ones would make that slow. */
function withoutComment(part: string) {
  const [start, end] = [part.indexOf('('), part.lastIndexOf(')')]
  return start >= 0 && end > start ? part.slice(0, start) + part.slice(end + 1) : part
}

/** "Ada <ada@x.example>, "Example, Bo" <bo@x.example>, team: cy@x.example;" */
export function parseAddresses(header = ''): Address[] {
  const found: Address[] = []
  let token = ''
  let quoted = false
  let comment = 0
  let angle = false
  const end = () => {
    const part = token.trim()
    token = ''
    if (!part) return
    const inside = /<([^<>]*)>[^<>]*$/.exec(part)
    const email = (inside ? inside[1] : withoutComment(part)).replace(/\s+/g, '').replace(/^mailto:/i, '').toLowerCase()
    if (!/^[^@<>"(),;:]+@[^@<>"(),;:]+$|^"[^"]+"@[^@<>"(),;:]+$/.test(email)) return
    const raw = inside ? part.slice(0, inside.index) : /\(([^()]*)\)/.exec(part)?.[1]
    const name = raw && decodeWords(raw.trim().replace(/^"(.*)"$/s, '$1').replace(/\\(.)/g, '$1')).replace(/\s+/g, ' ').replace(/^['"\s]+|['"\s]+$/g, '')
    found.push({ email, ...(name && { name }) })
  }
  for (let i = 0; i < header.length && found.length < 2_000; i++) {
    const c = header[i]
    if (c === '\\' && quoted) token += c + (header[++i] ?? '')
    else {
      if (c === '"' && !comment) quoted = !quoted
      else if (!quoted && c === '(') comment++
      else if (!quoted && c === ')' && comment) comment--
      else if (!quoted && !comment && c === '<') angle = true
      else if (!quoted && !comment && c === '>') angle = false
      if (!quoted && !comment && !angle) {
        if (c === ',' || c === ';') {
          end()
          continue
        }
        // The name of a group of addresses.
        if (c === ':' && !token.includes('@')) {
          token = ''
          continue
        }
      }
      token += c
    }
  }
  end()
  return found
}

export type Body = {
  /** The first text part, as it was sent. */
  plain?: string
  html?: string
  /** Whether lines of the plain text were broken only to fit on a screen. */
  flowed?: boolean
  /** Types of the parts that are neither. Their content is never decoded. */
  attachments: string[]
  /** Every content type in the mail. */
  types: Set<string>
}

/** One level of the text in a mail: ">From " was "From " before it was put into an mbox file. */
const unescapeFrom = (bytes: Buffer) => (bytes.includes('>From ') ? Buffer.from(bytes.toString('latin1').replace(/^>(>*From )/gm, '$1'), 'latin1') : bytes)

function readText(bytes: Buffer, encoding: string, charset?: string) {
  const own = unescapeFrom(bytes.subarray(0, MAX_TEXT * 2))
  const decoded = encoding === 'base64' ? Buffer.from(own.toString('latin1'), 'base64') : encoding === 'quoted-printable' ? decodeQuotedPrintable(own) : own
  return decodeCharset(decoded.subarray(0, MAX_TEXT), charset).replace(/\r\n?/g, '\n')
}

/** Cuts a multipart body at its boundary lines. */
function* split(bytes: Buffer, boundary: string) {
  const mark = Buffer.from(`--${boundary}`)
  let start = -1
  for (let at = bytes.indexOf(mark); at >= 0; at = bytes.indexOf(mark, at + mark.length)) {
    if (at > 0 && bytes[at - 1] !== 10) continue
    const after = at + mark.length
    const last = bytes[after] === 45 && bytes[after + 1] === 45
    // Another boundary can start with this one.
    if (!last && ![10, 13, 32, 9, undefined].includes(bytes[after])) continue
    if (start >= 0) yield bytes.subarray(start, Math.max(start, at - (bytes[at - 2] === 13 ? 2 : 1)))
    if (last) return
    const line = bytes.indexOf(10, after)
    if (line < 0) return
    start = line + 1
  }
  // Cut off, or without its end.
  if (start >= 0) yield bytes.subarray(start)
}

export class Mail {
  readonly headers: Headers
  readonly #body: Buffer
  constructor(bytes: Buffer) {
    const [end, start] = splitHead(bytes)
    this.headers = parseHeaders(bytes.subarray(0, end))
    this.#body = bytes.subarray(start)
  }
  get(name: string) {
    return this.headers.get(name)?.[0]
  }
  text(name: string) {
    return decodeWords(this.get(name) ?? '').replace(/\s+/g, ' ').trim()
  }
  addresses(name: string) {
    return (this.headers.get(name) ?? []).flatMap((h) => parseAddresses(h))
  }
  /** Decodes only what is text. Kept apart from the headers, because most mail is left out by those alone. */
  body(): Body {
    const body: Body = { attachments: [], types: new Set() }
    let parts = 0
    const walk = (headers: Headers, bytes: Buffer, depth: number) => {
      if (++parts > MAX_PARTS || depth > MAX_DEPTH) return
      const { value, params } = parseParams(headers.get('content-type')?.[0])
      const type = /^[\w.+-]+\/[\w.+-]+$/.test(value) ? value : 'text/plain'
      body.types.add(type)
      if (type.startsWith('multipart/') && params.boundary) {
        for (const part of split(bytes, params.boundary)) {
          const [end, start] = splitHead(part)
          walk(parseHeaders(part.subarray(0, end)), part.subarray(start), depth + 1)
        }
        return
      }
      const { value: disposition, params: file } = parseParams(headers.get('content-disposition')?.[0])
      const attached = disposition === 'attachment' || (file.filename ?? params.name) !== undefined
      const key = type === 'text/plain' ? 'plain' : type === 'text/html' ? 'html' : undefined
      if (!key || attached) {
        body.attachments.push(type)
        return
      }
      const text = readText(bytes, (headers.get('content-transfer-encoding')?.[0] ?? '').trim().toLowerCase(), params.charset)
      if (key === 'plain') body.flowed ??= params.format?.toLowerCase() === 'flowed'
      // A text with a picture in the middle is several parts.
      if (body[key] === undefined) body[key] = text
      else if (body[key].length < MAX_TEXT) body[key] += `\n${text}`
    }
    walk(this.headers, this.#body, 0)
    return body
  }
}
