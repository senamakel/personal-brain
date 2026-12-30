import { join } from 'node:path'
import { skip } from '../../ingest/sources/types.ts'
import { toHandle } from '../people.ts'
import { openCopy, requireColumns } from '../snapshot.ts'
import { checkDates, emptyDeviceBatch, fromApple, type DeviceSource } from '../types.ts'

const FILE = 'Library/Application Support/CallHistoryDB/CallHistory.storedata'
const TABLES = {
  ZCALLRECORD: ['Z_PK', 'ZDATE', 'ZDURATION', 'ZORIGINATED', 'ZANSWERED', 'ZADDRESS', 'ZISO_COUNTRY_CODE', 'ZUNIQUE_ID'],
  Z_2REMOTEPARTICIPANTHANDLES: ['Z_2REMOTEPARTICIPANTCALLS'],
}

export const calls: DeviceSource = {
  name: 'calls',
  label: 'Calls',
  paths: [FILE],
  survey(options) {
    const { db, close } = openCopy(join(options.home, FILE), options)
    try {
      requireColumns(db, 'Calls', TABLES)
      const { n, people, first, last } = db.prepare('SELECT count(*) AS n, count(DISTINCT ZADDRESS) AS people, min(ZDATE) AS first, max(ZDATE) AS last FROM ZCALLRECORD').get() as { n: number; people: number; first: number; last: number }
      return { people, items: `${n} calls`, ...(n && { first: fromApple(first).toISOString(), last: fromApple(last).toISOString() }) }
    } finally {
      close()
    }
  },
  read(options) {
    const batch = emptyDeviceBatch()
    const { db, close } = openCopy(join(options.home, FILE), options)
    try {
      requireColumns(db, 'Calls', TABLES)
      const rows = db
        .prepare(
          `SELECT ZUNIQUE_ID AS id, ZDATE AS at, ZDURATION AS seconds, ZORIGINATED AS fromMe, ZANSWERED AS answered, CAST(ZADDRESS AS TEXT) AS address, ZISO_COUNTRY_CODE AS country,
             (SELECT count(*) FROM Z_2REMOTEPARTICIPANTHANDLES WHERE Z_2REMOTEPARTICIPANTCALLS = Z_PK) AS others
           FROM ZCALLRECORD WHERE ZUNIQUE_ID IS NOT NULL ORDER BY Z_PK`,
        )
        .all() as { id: string; at: number; seconds: number | null; fromMe: number; answered: number; address: string | null; country: string | null; others: number }[]
      for (const c of rows) {
        const at = fromApple(c.at)
        // Every call says in which country it was, so a number without a country code is no guess here.
        const country = /^[a-z]{2}$/i.test(c.country ?? '') ? c.country!.toUpperCase() : options.country
        const handle = toHandle(c.address ?? '', country)
        if (options.since && at.toISOString() < options.since) skip(batch, 'older than --since')
        else if (c.others > 1) skip(batch, 'call with several people')
        else if (!handle) skip(batch, 'hidden, short or unreadable number')
        else {
          const seconds = Math.max(0, Math.round(c.seconds ?? 0))
          // Calls you made are never marked as answered, but those that were have a length.
          const missed = c.fromMe ? seconds === 0 : !c.answered && seconds === 0
          batch.events!.push({
            source: 'calls', id: c.id, kind: 'call', startsAt: at.toISOString(), endsAt: new Date(at.getTime() + seconds * 1000).toISOString(),
            others: 1, people: [{ handle, counts: !missed }], fromMe: Boolean(c.fromMe), missed,
          })
        }
      }
      checkDates('Calls', batch.events!.map((e) => ({ sentAt: e.startsAt })))
      return batch
    } finally {
      close()
    }
  },
}
