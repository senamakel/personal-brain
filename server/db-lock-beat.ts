import { existsSync, writeFileSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import { workerData } from 'node:worker_threads'

const { file, every, released } = workerData as { file: string; every: number; released: Int32Array }

/** Deleting a folder with everything in it takes the files first. This long after, it is gone too. */
const DELETING_MS = 200

let count = 0
setInterval(() => {
  try {
    writeFileSync(file, String(++count), { flag: 'r+' })
  } catch (err) {
    // Without the folder, somebody deleted the database itself.
    const over = () => Atomics.load(released, 0) === 1 || !existsSync(dirname(file))
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || over()) return
    Atomics.wait(released, 0, 0, DELETING_MS)
    if (over()) return
    // We were suspended for so long that the other side took over. Writing now could corrupt the database.
    writeSync(2, 'The database was opened from the other side of Docker while this was paused, so this stops here.\n')
    process.kill(process.pid, 'SIGKILL')
  }
}, every)
