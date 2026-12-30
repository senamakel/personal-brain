import { writeFileSync, writeSync } from 'node:fs'
import { workerData } from 'node:worker_threads'

const { file, every, released } = workerData as { file: string; every: number; released: Int32Array }

let count = 0
setInterval(() => {
  try {
    writeFileSync(file, String(++count), { flag: 'r+' })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || Atomics.load(released, 0)) return
    // We were suspended for so long that the other side took over. Writing now could corrupt the database.
    writeSync(2, 'The database was opened from the other side of Docker while this was paused, so this stops here.\n')
    process.kill(process.pid, 'SIGKILL')
  }
}, every)
