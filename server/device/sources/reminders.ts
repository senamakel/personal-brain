import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { skip } from '../../ingest/sources/types.ts'
import type { DatabaseSync } from 'node:sqlite'
import { isPrivateTag } from '../../props.ts'
import { columnsOf, openCopy, requireColumns } from '../snapshot.ts'
import { checkDates, emptyDeviceBatch, fromApple, type DeviceSource, type ReadOptions } from '../types.ts'

const FOLDER = 'Library/Group Containers/group.com.apple.reminders/Container_v1/Stores'
const TABLES = {
  ZREMCDREMINDER: ['ZCKIDENTIFIER', 'ZTITLE', 'ZNOTES', 'ZCOMPLETED', 'ZMARKEDFORDELETION', 'ZCREATIONDATE', 'ZLASTMODIFIEDDATE', 'ZDUEDATE', 'ZALLDAY', 'ZTIMEZONE', 'ZLIST', 'ZCKZONEOWNERNAME'],
  ZREMCDBASELIST: ['Z_PK', 'ZSHARINGSTATUS', 'ZMARKEDFORDELETION', 'ZSHAREDOWNERNAME'],
}
type Row = { pk: number; private?: boolean; id: string | null; title: string | null; body: string | null; done: number; deleted: number; created: number | null; modified: number | null; due: number | null; allDay: number; shared: number }

/** The reminders tagged #private, by Z_PK. Undefined if this version stores tags in a way we don't know, and then nobody can tell. */
function taggedPrivate(db: DatabaseSync): Set<number> | undefined {
  const names = columnsOf(db, 'ZREMCDHASHTAGLABEL').filter((c) => /^Z(?:CANONICAL)?NAME\d*$/.test(c))
  const objects = columnsOf(db, 'ZREMCDOBJECT')
  const links = objects.filter((c) => /^ZREMINDER\d*$/.test(c))
  if (!names.length || !links.length || !objects.includes('ZHASHTAGLABEL')) return undefined
  const labels = (db.prepare(`SELECT Z_PK AS id, ${names.map((c, i) => `${c} AS n${i}`).join(', ')} FROM ZREMCDHASHTAGLABEL`).all() as Record<string, unknown>[])
    .filter(({ id: _, ...values }) => Object.values(values).some((v) => v !== null && isPrivateTag(v))).map((l) => l.id as number)
  const rows = db.prepare(`SELECT coalesce(${[...links, 'NULL'].join(', ')}) AS pk FROM ZREMCDOBJECT WHERE ZHASHTAGLABEL IN (SELECT value FROM json_each(?)) ${objects.includes('ZMARKEDFORDELETION') ? 'AND coalesce(ZMARKEDFORDELETION, 0) = 0' : ''}`)
    .all(JSON.stringify(labels)) as { pk: number | null }[]
  return rows.some((r) => r.pk === null) ? undefined : new Set(rows.map((r) => r.pk!))
}

/** One database for each account. */
function rows(options: ReadOptions) {
  const folder = join(options.home, FOLDER)
  return readdirSync(folder).filter((f) => f.endsWith('.sqlite')).sort().flatMap((file) => {
    const { db, close } = openCopy(join(folder, file), options)
    try {
      requireColumns(db, 'Reminders', TABLES)
      const tagged = taggedPrivate(db)
      const found = db
        .prepare(
          `SELECT r.Z_PK AS pk, r.ZCKIDENTIFIER AS id, r.ZTITLE AS title, r.ZNOTES AS body, r.ZCOMPLETED = 1 AS done, r.ZMARKEDFORDELETION = 1 OR coalesce(l.ZMARKEDFORDELETION, 0) = 1 AS deleted, r.ZCREATIONDATE AS created, r.ZLASTMODIFIEDDATE AS modified,
             r.ZDUEDATE AS due, r.ZALLDAY AS allDay, coalesce(l.ZSHARINGSTATUS, 0) <> 0 OR l.ZSHAREDOWNERNAME IS NOT NULL OR coalesce(r.ZCKZONEOWNERNAME, '__defaultOwner__') <> '__defaultOwner__' AS shared
           FROM ZREMCDREMINDER r LEFT JOIN ZREMCDBASELIST l ON l.Z_PK = r.ZLIST ORDER BY r.Z_PK`,
        )
        .all() as unknown as Row[]
      return tagged ? found.map((r) => ({ ...r, private: tagged.has(r.pk) })) : found
    } finally {
      close()
    }
  })
}

/** The day on this Mac's calendar, because a reminder for tonight is for today. All-day ones are kept in UTC. */
function dayOf(seconds: number, allDay: boolean, zone?: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: allDay ? 'UTC' : zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(fromApple(seconds))
}

export const reminders: DeviceSource = {
  name: 'reminders',
  label: 'Reminders',
  paths: [FOLDER],
  survey(options) {
    const found = rows(options).filter((r) => !r.deleted)
    return { items: `${found.length} reminders, ${found.filter((r) => !r.done).length} open` }
  },
  read(options) {
    const batch = emptyDeviceBatch()
    batch.finished = []
    batch.closed = []
    const found = rows(options)
    batch.present = [{ source: 'reminders', ids: found.flatMap((r) => r.id ?? []) }]
    for (const r of found) {
      const title = r.title?.replaceAll('\ufffc', '').replace(/\s+/g, ' ').trim()
      if (!r.id) skip(batch, 'no id')
      else if (r.shared) {
        // The list may have been yours alone the last time.
        ;(r.deleted || r.done ? batch.finished : batch.closed).push({ source: 'reminders', id: r.id })
        skip(batch, 'in a list shared with other people')
      }
      else if (r.deleted || (r.done && !options.completed)) {
        // It may have been open the last time.
        batch.finished.push({ source: 'reminders', id: r.id })
        skip(batch, r.deleted ? 'deleted reminder' : 'finished (see --completed)')
      } else if (!title) skip(batch, 'without a title')
      else if (options.since && fromApple(r.modified ?? r.created ?? 0).toISOString() < options.since) skip(batch, 'older than --since')
      else {
        batch.notes!.push({
          source: 'reminders', id: r.id, kind: 'task', done: Boolean(r.done), title: title.slice(0, 200), body: [title.length > 200 ? title : '', r.body?.replaceAll('\ufffc', '').trim()].filter(Boolean).join('\n\n'),
          createdAt: fromApple(r.created ?? r.modified ?? 0).toISOString(), ...(r.due !== null && { due: dayOf(r.due, Boolean(r.allDay), options.zone) }),
          ...(r.private !== undefined && { private: r.private }),
        })
      }
    }
    checkDates('Reminders', batch.notes!.map((n) => ({ sentAt: n.createdAt })))
    return batch
  },
}
