import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { skip } from '../../ingest/sources/types.ts'
import type { DatabaseSync } from 'node:sqlite'
import { isPrivateTag } from '../../props.ts'
import { columnsOf, DeviceError, openCopy, requireColumns } from '../snapshot.ts'
import { checkDates, emptyDeviceBatch, fromApple, type Batch, type DeviceSource } from '../types.ts'

const FILE = 'Library/Group Containers/group.com.apple.notes/NoteStore.sqlite'
const TABLES = {
  ZICCLOUDSYNCINGOBJECT: ['Z_PK', 'ZIDENTIFIER', 'ZTITLE1', 'ZFOLDER', 'ZPARENT', 'ZFOLDERTYPE', 'ZNOTEDATA', 'ZISPASSWORDPROTECTED', 'ZMARKEDFORDELETION', 'ZSERVERSHAREDATA', 'ZZONEOWNERNAME', 'ZCREATIONDATE3', 'ZMODIFICATIONDATE1'],
  ZICNOTEDATA: ['Z_PK', 'ZDATA'],
}
const TRASH = 1

/** The bytes of one field of a protobuf message, or undefined. Only looks at fields that have a length. */
function field(message: Buffer, wanted: number): Buffer | undefined {
  let at = 0
  const varint = () => {
    let value = 0
    for (let shift = 1; ; shift *= 128) {
      const byte = message[at++]
      if (byte === undefined || shift > 2 ** 49) throw new Error('Not a protobuf message')
      value += (byte & 127) * shift
      if (byte < 128) return value
    }
  }
  while (at < message.length) {
    const tag = varint()
    const kind = tag % 8
    if (kind === 0) varint()
    else if (kind === 1) at += 8
    else if (kind === 5) at += 4
    else if (kind === 2) {
      const length = varint()
      if (at + length > message.length) throw new Error('Not a protobuf message')
      if (Math.floor(tag / 8) === wanted) return message.subarray(at, at + length)
      at += length
    } else throw new Error('Not a protobuf message')
  }
  return undefined
}

/** A note is compressed protobuf: document (2), version (3), text (2). The rest is formatting. */
export function textOfNote(data: Uint8Array): string | undefined {
  try {
    const version = field(field(gunzipSync(data), 2) ?? Buffer.alloc(0), 3)
    return version && (field(version, 2)?.toString('utf8') ?? '')
  } catch {
    return undefined
  }
}

/**
 * The notes tagged #private, by Z_PK. A tag is not in the text: it is an object of its own that points to its note. Undefined if this
 * version of Notes stores them in a way we don't know, and then nobody can tell.
 */
function taggedPrivate(db: DatabaseSync): Set<number> | undefined {
  const columns = columnsOf(db, 'ZICCLOUDSYNCINGOBJECT')
  const links = columns.filter((c) => /^ZNOTE\d*$/.test(c))
  if (!columns.includes('ZALTTEXT') || !links.length) return undefined
  const rows = db.prepare(`SELECT ZALTTEXT AS tag, coalesce(${[...links, 'NULL'].join(', ')}) AS note FROM ZICCLOUDSYNCINGOBJECT WHERE ZALTTEXT LIKE '#%' AND coalesce(ZMARKEDFORDELETION, 0) = 0`).all() as { tag: string; note: number | null }[]
  const found = rows.filter((r) => isPrivateTag(r.tag))
  return found.some((r) => r.note === null) ? undefined : new Set(found.map((r) => r.note!))
}

type Row = { pk: number; id: string; title: string | null; data: Uint8Array | null; locked: number; deleted: number; foreign: number; created: number | null; modified: number | null; folder: number | null }

export const notes: DeviceSource = {
  name: 'apple-notes',
  label: 'Apple Notes',
  paths: [FILE],
  survey(options) {
    const { db, close } = openCopy(join(options.home, FILE), options)
    try {
      requireColumns(db, 'Notes', TABLES)
      const { n, locked, first, last } = db
        .prepare('SELECT count(*) AS n, sum(ZISPASSWORDPROTECTED = 1) AS locked, min(ZCREATIONDATE3) AS first, max(ZMODIFICATIONDATE1) AS last FROM ZICCLOUDSYNCINGOBJECT WHERE ZNOTEDATA IS NOT NULL')
        .get() as { n: number; locked: number; first: number; last: number }
      return { items: `${n} notes, ${locked ?? 0} locked`, ...(n && { first: fromApple(first).toISOString(), last: fromApple(last).toISOString() }) }
    } finally {
      close()
    }
  },
  read(options) {
    const batch = { ...emptyDeviceBatch(), closed: [] as NonNullable<Batch['closed']> }
    const { db, close } = openCopy(join(options.home, FILE), options)
    try {
      requireColumns(db, 'Notes', TABLES)
      // Folders inside the trash are trash too.
      const trash = new Set(
        (db
          .prepare(
            `WITH RECURSIVE gone(id) AS (SELECT Z_PK FROM ZICCLOUDSYNCINGOBJECT WHERE ZFOLDERTYPE = ${TRASH} UNION SELECT o.Z_PK FROM ZICCLOUDSYNCINGOBJECT o JOIN gone ON o.ZPARENT = gone.id) SELECT id FROM gone`,
          )
          .all() as { id: number }[]).map((r) => r.id),
      )
      const rows = db
        .prepare(
          `SELECT n.Z_PK AS pk, n.ZIDENTIFIER AS id, n.ZTITLE1 AS title, d.ZDATA AS data, n.ZISPASSWORDPROTECTED = 1 AS locked, n.ZMARKEDFORDELETION = 1 AS deleted, n.ZFOLDER AS folder,
             n.ZSERVERSHAREDATA IS NOT NULL OR coalesce(n.ZZONEOWNERNAME, '__defaultOwner__') <> '__defaultOwner__' AS "foreign", n.ZCREATIONDATE3 AS created, n.ZMODIFICATIONDATE1 AS modified
           FROM ZICCLOUDSYNCINGOBJECT n JOIN ZICNOTEDATA d ON d.Z_PK = n.ZNOTEDATA ORDER BY n.Z_PK`,
        )
        .all() as Row[]
      const tagged = taggedPrivate(db)
      let unreadable = 0
      for (const n of rows) {
        const at = fromApple(n.created ?? n.modified ?? 0).toISOString()
        if (n.deleted || (n.folder !== null && trash.has(n.folder))) skip(batch, 'deleted note')
        else if (n.locked || n.foreign) {
          // It may have been open the last time.
          batch.closed.push({ source: 'apple-notes', id: n.id })
          skip(batch, n.locked ? 'locked note' : 'note shared with other people')
        }
        else if (!n.data) skip(batch, 'note that is not on this Mac yet')
        else if (options.since && fromApple(n.modified ?? 0).toISOString() < options.since) skip(batch, 'older than --since')
        else {
          const text = textOfNote(n.data)?.replaceAll('\ufffc', '').trim()
          if (text === undefined) {
            unreadable++
            skip(batch, 'note that could not be read')
          } else if (!text) skip(batch, 'empty note')
          else {
            // The first line is the title.
            const [first, ...rest] = text.split('\n')
            batch.notes!.push({ source: 'apple-notes', id: n.id, title: (first.trim() || n.title?.trim() || 'Note').slice(0, 200), body: first.length > 200 ? text : rest.join('\n').trim(), createdAt: at, ...(tagged && { private: tagged.has(n.pk) }) })
          }
        }
      }
      if (unreadable > rows.length / 20) throw new DeviceError(`${unreadable} of ${rows.length} notes could not be read. Notes probably stores them in a new way that this version doesn't know yet, so nothing was read.`)
      checkDates('Notes', batch.notes!.map((n) => ({ sentAt: n.createdAt })))
      return batch
    } finally {
      close()
    }
  },
}
