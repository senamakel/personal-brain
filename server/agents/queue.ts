import { randomUUID } from 'node:crypto'
import { transaction, type Db } from '../db.ts'

export type JobKind = 'matchmaker' | 'follow-up'
/** A follow-up on someone I never answered is a second look: was that a pitch, or somebody interesting? */
export type AgentName = JobKind | 'second-look'
export type Job = { id: number; kind: JobKind; personId: number; attempts: number; lease: string }
export type Usage = { tokens: number; cost: number }

export const MAX_ATTEMPTS = 3
export const LEASE_MS = 2 * 60_000
const BACKOFF_MS = 15_000

/** Which agents should look again when someone gets a new fact of this kind. */
const TRIGGERS: Record<string, JobKind[]> = {
  need: ['matchmaker', 'follow-up'],
  offer: ['matchmaker', 'follow-up'],
  plan: ['follow-up'],
}
export const iWroteTo = (person: string) => `EXISTS (SELECT 1 FROM direct_messages WHERE person_id = ${person} AND from_me = 1)`
/**
 * Introductions are for people you have written to, plus those the second look found interesting, unless you dismissed that.
 * Nearly everyone else is a cold pitch, which looks just like an offer worth passing on.
 */
export const worthMatching = (person: string) => `(${iWroteTo(person)} OR EXISTS (
  SELECT 1 FROM insight_people JOIN insights i ON i.id = insight_id WHERE insight_people.person_id = ${person} AND i.created_by = 'second-look' AND i.props ->> '$.status' IS NOT 'dismissed'))`
const kindsFor = (job: JobKind) => Object.keys(TRIGGERS).filter((k) => TRIGGERS[k].includes(job))

/**
 * Queues the agents interested in a new fact. A job that is already waiting covers it. What somebody wrote in a
 * group is not addressed to you, so there is nothing to follow up on.
 */
export function enqueueFor(db: Db, personId: number, factKind: string, now = Date.now(), group = false) {
  for (const kind of TRIGGERS[factKind] ?? []) if (!(group && kind === 'follow-up')) enqueue(db, kind, personId, now)
}

/** Someone the second look found interesting can be introduced from now on, if there is something to match. */
export function enqueueMatch(db: Db, personId: number, now = Date.now()) {
  const kinds = JSON.stringify(kindsFor('matchmaker'))
  if (db.prepare('SELECT 1 FROM ai_facts WHERE person_id = ? AND kind IN (SELECT value FROM json_each(?))').get(personId, kinds)) enqueue(db, 'matchmaker', personId, now)
}

function enqueue(db: Db, kind: JobKind, personId: number, now: number) {
  const upsert = db.prepare(`
    INSERT INTO jobs (kind, person_id, run_at) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM ai_people WHERE id = ?2) AND (?1 <> 'matchmaker' OR ${worthMatching('?2')})
    ON CONFLICT (kind, person_id) DO UPDATE SET
      rerun = (status = 'running'),
      -- A running job keeps its lease; finishing it puts it back in the queue.
      run_at = CASE status WHEN 'running' THEN run_at ELSE excluded.run_at END,
      attempts = CASE status WHEN 'running' THEN attempts ELSE 0 END,
      status = CASE status WHEN 'running' THEN 'running' ELSE 'queued' END,
      updated_at = CURRENT_TIMESTAMP
    WHERE status <> 'queued'`)
  upsert.run(kind, personId, now)
}

/**
 * Queues everyone the agents haven't looked at since new messages came in, most recent
 * conversations first, plus jobs that failed. Otherwise running it again adds nothing. With `before`, also everyone they
 * last looked at before that time, for when what you are working on has changed.
 */
export function enqueueExisting(db: Db, now = Date.now(), source: string | null = null, before = '') {
  const upsert = (kind: JobKind, relevant: string) =>
    Number(
      db
        .prepare(
          `INSERT INTO jobs (kind, person_id, run_at)
           SELECT ?1, p.id, ?2 FROM ai_people p JOIN ai_direct_messages m ON m.person_id = p.id
           WHERE NOT (p.source = 'manual' AND p.external_id IS 'me') AND (?3 IS NULL OR p.source = ?3) AND ${relevant}
           GROUP BY p.id ORDER BY max(m.sent_at) DESC
           ON CONFLICT (kind, person_id) DO UPDATE SET
             status = 'queued', run_at = excluded.run_at, attempts = 0, error = NULL, updated_at = CURRENT_TIMESTAMP
           WHERE status = 'failed' OR (status = 'done' AND updated_at < ?4) OR (status = 'done'
             AND EXISTS (SELECT 1 FROM ${kind === 'follow-up' ? 'direct_messages' : 'messages'} WHERE person_id = jobs.person_id AND extracted_at > jobs.updated_at))`,
        )
        .run(kind, now, source, before).changes,
    )
  const hasFact = (job: JobKind) =>
    `EXISTS (SELECT 1 FROM facts WHERE person_id = p.id AND kind IN (${kindsFor(job).map((k) => `'${k}'`).join(', ')}))`
  // Loose ends don't always leave a fact behind, so anyone who ever wrote to me counts.
  const wroteToMe = 'EXISTS (SELECT 1 FROM direct_messages WHERE person_id = p.id AND from_me = 0)'
  return transaction(
    db,
    () => upsert('matchmaker', `${hasFact('matchmaker')} AND ${worthMatching('p.id')}`) + upsert('follow-up', wroteToMe),
  )
}

/** Takes the next job that is due and may be done, including one whose worker died. One statement, so no two workers get the same. */
export function claim(db: Db, now = Date.now(), source: string | null = null): Job | undefined {
  // It crashed the worker every time, so stop trying, unless there is news since it started.
  db.prepare(
    `UPDATE jobs SET status = 'failed', lease = NULL, error = 'The worker stopped before finishing', updated_at = CURRENT_TIMESTAMP
     WHERE status = 'running' AND run_at <= ? AND attempts >= ${MAX_ATTEMPTS} AND NOT rerun`,
  ).run(now)
  return db
    .prepare(
      `UPDATE jobs SET status = 'running', attempts = CASE rerun WHEN 1 THEN 1 ELSE attempts + 1 END, rerun = 0, lease = ?1, run_at = ?2, updated_at = CURRENT_TIMESTAMP
       WHERE id = (SELECT id FROM ai_jobs WHERE status IN ('queued', 'running') AND run_at <= ?3 AND (?4 IS NULL OR person_id IN (SELECT id FROM people WHERE source = ?4)) ORDER BY run_at, id LIMIT 1)
       RETURNING id, kind, person_id AS personId, attempts, lease`,
    )
    .get(randomUUID(), now + LEASE_MS, now, source) as Job | undefined
}

/** Keeps a long job from being taken over. */
export function renew(db: Db, job: Job, now = Date.now()) {
  db.prepare('UPDATE jobs SET run_at = ? WHERE id = ? AND lease = ?').run(now + LEASE_MS, job.id, job.lease)
}

/** What a job used was paid for, also if another worker took it over or it may not go on. */
const addUsage = (db: Db, job: Job, usage: Usage) => {
  if (usage.tokens || usage.cost) db.prepare('UPDATE jobs SET tokens = tokens + ?, cost = cost + ? WHERE id = ?').run(usage.tokens, usage.cost, job.id)
}

/** Marks a job done and saves its results together. Only counts what it used if another worker took the job over. */
export function finish(db: Db, job: Job, usage: Usage, save: () => void, now = Date.now()) {
  return transaction(db, () => {
    addUsage(db, job, usage)
    const { changes } = db
      .prepare(
        `UPDATE jobs SET status = CASE rerun WHEN 1 THEN 'queued' ELSE 'done' END, rerun = 0, attempts = 0, lease = NULL,
           run_at = ?, error = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND lease = ?`,
      )
      .run(now, job.id, job.lease)
    if (changes) save()
    return changes > 0
  })
}

/** Records an error and tries again later, up to MAX_ATTEMPTS. */
export function fail(db: Db, job: Job, usage: Usage, error: string, now = Date.now()) {
  return transaction(db, () => {
    addUsage(db, job, usage)
    const row = db
      .prepare(
        `UPDATE jobs SET status = CASE WHEN rerun = 1 OR attempts < ${MAX_ATTEMPTS} THEN 'queued' ELSE 'failed' END,
           attempts = CASE rerun WHEN 1 THEN 0 ELSE attempts END, rerun = 0, lease = NULL,
           run_at = ?, error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND lease = ? RETURNING status`,
      )
      .get(now + BACKOFF_MS * 4 ** (job.attempts - 1), error.slice(0, 500), job.id, job.lease)
    return (row as { status: string } | undefined)?.status === 'queued'
  })
}

/** Notes which part of a job's usage is in Langfuse. See server/usage.ts. */
export function markTraced(db: Db, usage: { jobId: number; tokens: number; cost: number }[]) {
  const update = db.prepare('UPDATE jobs SET traced_tokens = traced_tokens + ?, traced_cost = traced_cost + ? WHERE id = ?')
  transaction(db, () => usage.forEach((u) => update.run(u.tokens, u.cost, u.jobId)))
}

/** Gives back a job we stopped on purpose. It doesn't count as an attempt. */
export function release(db: Db, job: Job, usage: Usage, now = Date.now()) {
  transaction(db, () => {
    addUsage(db, job, usage)
    db.prepare(
      `UPDATE jobs SET status = 'queued', attempts = attempts - 1, rerun = 0, lease = NULL, run_at = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND lease = ?`,
    ).run(now, job.id, job.lease)
  })
}

/** Without those a model may not work on. */
export function countJobs(db: Db, source: string | null = null) {
  const counts = { queued: 0, running: 0, done: 0, failed: 0 }
  const rows = db.prepare('SELECT status, count(*) AS n FROM ai_jobs WHERE ?1 IS NULL OR person_id IN (SELECT id FROM people WHERE source = ?1) GROUP BY status').all(source)
  for (const { status, n } of rows as { status: keyof typeof counts; n: number }[]) counts[status] = n
  return counts
}
