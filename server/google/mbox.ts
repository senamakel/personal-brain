import { DeviceError } from '../device/snapshot.ts'

/** Larger than any mail Gmail accepts. Of a bigger one only the start is read, which is where the text is. */
const MAX_MESSAGE = 64 * 1024 * 1024
/**
 * "From 1234@xxx Tue Mar 03 10:00:00 +0000 2026", the line in front of each mail. It has to have a weekday, month and
 * day, or a sentence in a mail that starts with "From " would cut that mail in two.
 */
const SEPARATOR = /^From \S+ +(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [ \d]\d \d\d:\d\d(?::\d\d)?[^\r\n]*\r?\n[\w-]+:/
const LINE_BYTES = 400
const FROM = Buffer.from('\nFrom ')

export type RawMail = {
  /** The mail itself, without the separator. Only valid until the next one is asked for. */
  bytes: Buffer
  /** From the separator: when Gmail received it. */
  receivedAt: Date
  /** Where it starts in the file. */
  offset: number
}

const isSeparator = (buffer: Buffer, at: number) => SEPARATOR.test(buffer.toString('latin1', at, at + LINE_BYTES))

function mailOf(bytes: Buffer, offset: number): RawMail {
  const end = bytes.indexOf(10) + 1
  // "Tue Mar 03 10:00:00 +0000 2026", or without a time zone.
  const [, , month, day, time, ...rest] = bytes.toString('latin1', 5, end).trim().split(/ +/)
  const year = rest.find((s) => /^\d{4}$/.test(s))
  const zone = rest.find((s) => /^[+-]\d{4}$/.test(s)) ?? '+0000'
  return { bytes: bytes.subarray(end), receivedAt: new Date(`${day} ${month} ${year} ${time} ${zone}`), offset }
}

/** Splits an mbox file into mails without ever holding more than one of them and one piece of the file. */
export async function* readMbox(pieces: AsyncIterable<Buffer> | Iterable<Buffer>, max = MAX_MESSAGE): AsyncGenerator<RawMail> {
  let buffer: Buffer = Buffer.alloc(0)
  let offset = 0
  /** Everything before this was already searched. */
  let searched = 0
  let started = false
  /** The start of a mail that was too long to keep whole. */
  let cut: RawMail | undefined
  for await (const piece of pieces) {
    buffer = buffer.length ? Buffer.concat([buffer, piece]) : piece
    if (!started) {
      if (buffer.length < LINE_BYTES) continue
      if (!isSeparator(buffer, 0)) throw new DeviceError('This is not a file with mail in the mbox format.')
      started = true
    }
    for (;;) {
      const at = buffer.indexOf(FROM, searched)
      // The line after "From " may be in the next piece.
      if (at < 0 || at + LINE_BYTES > buffer.length) {
        searched = at < 0 ? Math.max(0, buffer.length - FROM.length) : at
        break
      }
      if (!isSeparator(buffer, at + 1)) {
        searched = at + 1
        continue
      }
      yield cut ?? mailOf(buffer.subarray(0, at + 1), offset)
      cut = undefined
      buffer = buffer.subarray(at + 1)
      offset += at + 1
      searched = 0
    }
    if (buffer.length > max) {
      cut ??= mailOf(Buffer.from(buffer.subarray(0, max)), offset)
      offset += searched
      buffer = buffer.subarray(searched)
      searched = 0
    }
  }
  if (!started && buffer.length) {
    if (!isSeparator(buffer, 0)) throw new DeviceError('This is not a file with mail in the mbox format.')
    started = true
  }
  // What was left for "the next piece".
  for (let at = buffer.indexOf(FROM, searched); at >= 0; at = buffer.indexOf(FROM, at + 1)) {
    if (!isSeparator(buffer, at + 1)) continue
    yield cut ?? mailOf(buffer.subarray(0, at + 1), offset)
    cut = undefined
    buffer = buffer.subarray(at + 1)
    offset += at + 1
    at = -1
  }
  if (cut) yield cut
  else if (buffer.length) yield mailOf(buffer, offset)
}
