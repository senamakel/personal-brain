import { closeSync, createReadStream, fstatSync, openSync, readSync } from 'node:fs'
import { Readable } from 'node:stream'
import { crc32, createInflateRaw, inflateRawSync } from 'node:zlib'
import { DeviceError } from '../device/snapshot.ts'

/** Limits for a zip that isn't what it says: more files, or more data in one, than any real export has. */
const MAX_ENTRIES = 500_000
const MAX_INDEX = 256 * 1024 * 1024
const MAX_FILE = 64 * 1024 * 1024

export type Entry = {
  /** Its path in the zip. Only ever compared, never used to write or open a file. */
  name: string
  size: number
  /** When it was last changed. Google writes that for files from Drive */
  modified?: Date
  /** The whole file, checked. For small ones. */
  read: () => Buffer
  /** Piece by piece, for one of any size. */
  stream: () => AsyncIterable<Buffer>
}

const damaged = () => new DeviceError('One of the zip files is damaged or not complete. Download it again.')

/** A zip on the disk, or one in memory: a .docx or .xlsx is a zip too. */
type From = number | Buffer
function readAt(fd: From, at: number, length: number) {
  if (typeof fd !== 'number') {
    if (at < 0 || at + length > fd.length) throw damaged()
    return fd.subarray(at, at + length)
  }
  const bytes = Buffer.alloc(length)
  for (let done = 0; done < length; ) {
    const n = readSync(fd, bytes, done, length - done, at + done)
    if (n === 0) throw damaged()
    done += n
  }
  return bytes
}
/** Dates in a zip have no time zone, so this can be some hours off. */
function dateOf(day: number, time: number) {
  const [year, month, date] = [1980 + (day >> 9), (day >> 5) & 15, day & 31]
  return month >= 1 && month <= 12 && date ? new Date(Date.UTC(year, month - 1, date, time >> 11, (time >> 5) & 63, (time & 31) * 2)) : undefined
}
const big = (bytes: Buffer, at: number) => Number(bytes.readBigUInt64LE(at))

/** Where the list of files is. Large zips have it in a second place (zip64). */
function findIndex(fd: From, size: number) {
  const tail = readAt(fd, Math.max(0, size - 65_557), Math.min(size, 65_557))
  const end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
  if (end < 0 || end + 22 > tail.length) throw damaged()
  const index = { entries: tail.readUInt16LE(end + 10), length: tail.readUInt32LE(end + 12), at: tail.readUInt32LE(end + 16) }
  if (end >= 20 && tail.readUInt32LE(end - 20) === 0x07064b50) {
    const more = readAt(fd, big(tail, end - 12), 56)
    if (more.readUInt32LE(0) !== 0x06064b50) throw damaged()
    return { entries: big(more, 32), length: big(more, 40), at: big(more, 48) }
  }
  return index
}

/**
 * Lists what is in a zip, without unpacking anything. Files are read one by one into memory, and only those asked for, so
 * nothing in a zip can end up on the disk, whatever its name is.
 */
export function readZip(path: string | Buffer, limit = MAX_FILE): Entry[] {
  const open = <T>(use: (fd: From) => T) => {
    if (typeof path !== 'string') return use(path)
    const fd = openSync(path, 'r')
    try {
      return use(fd)
    } finally {
      closeSync(fd)
    }
  }
  return open((fd) => {
    const size = typeof fd === 'number' ? fstatSync(fd).size : fd.length
    const index = findIndex(fd, size)
    if (index.entries > MAX_ENTRIES || index.length > MAX_INDEX || index.at + index.length > size) throw damaged()
    const list = readAt(fd, index.at, index.length)
    const found: Entry[] = []
    for (let at = 0, i = 0; i < index.entries; i++) {
      if (at + 46 > list.length || list.readUInt32LE(at) !== 0x02014b50) throw damaged()
      const [flags, method, crc] = [list.readUInt16LE(at + 8), list.readUInt16LE(at + 10), list.readUInt32LE(at + 16)]
      let [packed, unpacked, start] = [list.readUInt32LE(at + 20), list.readUInt32LE(at + 24), list.readUInt32LE(at + 42)]
      const [nameLength, extraLength, commentLength] = [list.readUInt16LE(at + 28), list.readUInt16LE(at + 30), list.readUInt16LE(at + 32)]
      const name = list.toString('utf8', at + 46, at + 46 + nameLength)
      const extra = list.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength)
      for (let e = 0; e + 4 <= extra.length; e += 4 + extra.readUInt16LE(e + 2)) {
        if (extra.readUInt16LE(e) !== 1) continue
        let field = e + 4
        const next = () => (field + 8 <= extra.length ? big(extra, (field += 8) - 8) : 0)
        if (unpacked === 0xffffffff) unpacked = next()
        if (packed === 0xffffffff) packed = next()
        if (start === 0xffffffff) start = next()
        break
      }
      const modified = dateOf(list.readUInt16LE(at + 14), list.readUInt16LE(at + 12))
      at += 46 + nameLength + extraLength + commentLength
      if (name.endsWith('/')) continue
      const data = (fd: From) => {
        if (flags & 1 || ![0, 8].includes(method)) throw new DeviceError('One of the zip files is encrypted or packed in a way this command does not know.')
        const head = readAt(fd, start, 30)
        if (head.readUInt32LE(0) !== 0x04034b50) throw damaged()
        return start + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
      }
      found.push({
        name, size: unpacked, modified,
        read: () =>
          open((fd) => {
            if (unpacked > limit || packed > limit) throw new DeviceError('A file in the zip is far too large for what it should be.')
            const raw = readAt(fd, data(fd), packed)
            let bytes: Buffer
            try {
              // It can't become larger than it says it is.
              bytes = method === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, unpacked) }) : raw
            } catch (err) {
              if ((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new DeviceError('A file in the zip is larger than it says it is.')
              throw damaged()
            }
            if (bytes.length !== unpacked || crc32(bytes) !== crc) throw damaged()
            return bytes
          }),
        stream: () => {
          const from = open(data)
          // "From here to before here" is no part of a file.
          if (packed === 0) return Readable.from([] as Buffer[])
          const file = typeof path === 'string' ? createReadStream(path, { start: from, end: from + packed - 1, highWaterMark: 1 << 20 }) : Readable.from([path.subarray(from, from + packed)])
          if (method === 0) return file
          const out = createInflateRaw({ chunkSize: 1 << 20 })
          file.on('error', (err) => out.destroy(err))
          return file.pipe(out)
        },
      })
    }
    return found
  })
}
