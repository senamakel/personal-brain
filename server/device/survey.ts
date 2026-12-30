import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { openCopy, requireColumns } from './snapshot.ts'
import { fromApple, type ReadOptions, type Survey } from './types.ts'

/** Found on many Macs and possibly useful one day, but nothing is imported from them yet. */
export const NOT_IMPORTED: { label: string; path: string; survey?: (path: string, options: ReadOptions) => Survey }[] = [
  {
    label: 'Calendar',
    path: 'Library/Group Containers/group.com.apple.calendar/Calendar.sqlitedb',
    survey: (path, options) =>
      ask(path, options, 'Calendar', { CalendarItem: ['start_date', 'calendar_id'], Participant: ['email', 'is_self'] }, (get) => {
        const { n, calendars, first, last } = get('SELECT count(*) AS n, count(DISTINCT calendar_id) AS calendars, min(start_date) AS first, max(start_date) AS last FROM CalendarItem WHERE start_date > 0')
        return { people: get('SELECT count(DISTINCT lower(email)) AS n FROM Participant WHERE NOT is_self').n, items: `${n} events in ${calendars} calendars`, ...period(first, last) }
      }),
  },
  {
    label: 'Reminders',
    path: 'Library/Group Containers/group.com.apple.reminders/Container_v1/Stores',
    survey: (path, options) => {
      const stores = readdirSync(path).filter((f) => f.endsWith('.sqlite')).map((f) =>
        ask(join(path, f), options, 'Reminders', { ZREMCDREMINDER: ['ZCOMPLETED', 'ZMARKEDFORDELETION'] }, (get) => {
          const { n, open } = get('SELECT count(*) AS n, coalesce(sum(ZCOMPLETED = 0), 0) AS open FROM ZREMCDREMINDER WHERE ZMARKEDFORDELETION = 0')
          return { n, open }
        }))
      return { items: `${stores.reduce((s, x) => s + x.n, 0)} reminders, ${stores.reduce((s, x) => s + x.open, 0)} open` }
    },
  },
  {
    label: 'Calls',
    path: 'Library/Application Support/CallHistoryDB/CallHistory.storedata',
    survey: (path, options) =>
      ask(path, options, 'Calls', { ZCALLRECORD: ['ZDATE', 'ZADDRESS'] }, (get) => {
        const { n, people, first, last } = get('SELECT count(*) AS n, count(DISTINCT ZADDRESS) AS people, min(ZDATE) AS first, max(ZDATE) AS last FROM ZCALLRECORD')
        return { people, items: `${n} calls`, ...period(first, last) }
      }),
  },
  { label: 'Mail', path: 'Library/Mail' },
  { label: 'iCloud Drive', path: 'Library/Mobile Documents/com~apple~CloudDocs' },
  { label: 'LINE', path: 'Library/Containers/jp.naver.line.mac' },
  { label: 'Signal', path: 'Library/Application Support/Signal' },
]

const period = (first: number | null, last: number | null) => (first && last ? { first: fromApple(first).toISOString(), last: fromApple(last).toISOString() } : {})

function ask<T>(path: string, options: ReadOptions, app: string, tables: Record<string, string[]>, answer: (get: (sql: string) => any) => T) {
  const { db, close } = openCopy(path, options)
  try {
    requireColumns(db, app, tables)
    return answer((sql) => db.prepare(sql).get())
  } finally {
    close()
  }
}

/** The size of a file, or of the biggest databases of a folder's app. Folders are not searched. */
export const sizeOf = (path: string) => (existsSync(path) && statSync(path).isFile() ? statSync(path).size : undefined)
