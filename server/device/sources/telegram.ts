import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DeviceError, NoAccess } from '../snapshot.ts'
import type { DeviceSource } from '../types.ts'

const FOLDER = 'Library/Group Containers/6N38VWS5BX.ru.keepcoder.Telegram'

const INSTEAD = 'Use an export instead: Telegram Desktop, Settings, Advanced, Export Telegram data, JSON format, then "pnpm ingest path/to/result.json".'

/** Which kind of lock is on the database key. Reads eight bytes that say so, and nothing secret. */
export function keyKind(folder: string): 'keychain' | 'other' | 'none' {
  const file = join(folder, '.tempkeyEncrypted.v2')
  if (!existsSync(file)) return existsSync(join(folder, '.tempkeyEncrypted')) ? 'other' : 'none'
  const fd = openSync(file, 'r')
  try {
    const magic = Buffer.alloc(8)
    readSync(fd, magic, 0, 8, 0)
    return magic.toString('latin1') === 'TGKEY003' ? 'keychain' : 'other'
  } finally {
    closeSync(fd)
  }
}

function look(home: string) {
  try {
    for (const edition of ['appstore', 'stable']) {
      const folder = join(home, FOLDER, edition)
      if (!existsSync(folder)) continue
      const databases = readdirSync(folder).filter((f) => f.startsWith('account-')).map((f) => join(folder, f, 'postbox/db/db_sqlite')).filter((f) => existsSync(f))
      return { accounts: databases.length, bytes: databases.reduce((sum, f) => sum + statSync(f).size, 0), key: keyKind(folder) }
    }
  } catch (err) {
    if (['EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '')) throw new NoAccess('macOS does not allow reading Telegram\'s folder.')
    throw err
  }
  return undefined
}

/**
 * Only finds Telegram, and says why it can't be read. Its database is encrypted, and since the "TGKEY003" format the
 * key is itself locked with one in the Keychain that macOS gives to Telegram's own programs only. There is no
 * question you could answer with "Allow", and we don't look for a way around that.
 */
export const telegram: DeviceSource = {
  name: 'telegram',
  label: 'Telegram',
  paths: [FOLDER],
  survey(options) {
    const found = look(options.home)
    if (!found) return { remark: 'no database found' }
    return {
      items: `${found.accounts} accounts, ${Math.round(found.bytes / 1e6)} MB`,
      remark: found.key === 'keychain' ? 'encrypted, and only Telegram itself can get the key: use its JSON export' : 'encrypted: use its JSON export',
    }
  },
  read(options) {
    const found = look(options.home)
    if (!found) throw new DeviceError('No Telegram database found.')
    throw new DeviceError(
      found.key === 'keychain'
        ? `Telegram's database is encrypted with a key from the Keychain that macOS only gives to Telegram itself. ${INSTEAD}`
        : `Telegram's database is encrypted in a way this version can't read. ${INSTEAD}`,
    )
  },
}
