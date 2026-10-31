import { and, eq, sql } from 'drizzle-orm'
import { importJobs } from '~~/server/db/schema'
import { db } from '~~/server/utils/db'
import { markReported } from '~~/server/utils/inngest/reported'
import { logger } from '~~/server/utils/logger'
import { applyRestore, type RestoreResult } from '~~/server/utils/restore/apply'
import { RESTORE_LOCK } from '~~/server/utils/restore/queue'
import { RestoreRowError } from '~~/server/utils/restore/rowError'
import { parseRestoreFile } from '~~/server/utils/restore/validate'
import { rebuildUserRollups } from '~~/server/utils/workouts/rollups'

export interface RestoreJobResult extends RestoreResult {
  warning?: string
}

const RESTORE_FAILED = 'The restore failed'
const ROLLUP_WARNING = 'Your data was restored, but workout stats may be out of date until tonight\'s rebuild'
const PG_FIELDS = ['code', 'table', 'column', 'constraint']

// Driver messages, `detail` and Drizzle's params quote row values, so only names, these fields and frames get out.
function withoutRowValues(err: unknown): Error {
  const source = err instanceof Error ? err : new Error('Non-error thrown')
  const details = (source.cause ?? source) as unknown as Record<string, unknown>
  const fields = PG_FIELDS.flatMap((field) => (details[field] ? [`${field}=${details[field]}`] : []))
  if (err instanceof RestoreRowError) fields.push(`table=${err.table}`)
  const safe = new Error(['Restore failed:', source.name, ...fields].join(' '))
  // A query error's "params:" text can hold a line that looks like a frame, and its frames are all driver internals.
  const frames = details.code ? [] : (source.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line))
  safe.stack = [safe.message, ...frames].join('\n')
  return safe
}

async function rebuildAfterRestore(jobId: number, userId: number, result: RestoreResult): Promise<RestoreJobResult> {
  try {
    await rebuildUserRollups(userId)
    return result
  } catch (err) {
    logger.error({ err: withoutRowValues(err), jobId, userId, source: 'restore' }, 'restore rollup rebuild failed')
  }
  const warned = { ...result, warning: ROLLUP_WARNING }
  try {
    await db.update(importJobs).set({ result: warned }).where(eq(importJobs.id, jobId))
  } catch (updateErr) {
    logger.error({ err: updateErr, jobId, userId, source: 'restore' }, 'restore warning not stored')
  }
  return warned
}

export async function runRestore(jobId: number, userId: number): Promise<RestoreJobResult> {
  const job = await db
    .select()
    .from(importJobs)
    .where(and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), eq(importJobs.source, 'restore')))
    .then((r) => r[0])
  if (!job) {
    logger.warn({ jobId, userId, source: 'restore' }, 'import job not claimed: not found for this user')
    throw markReported(new Error(`Restore job ${jobId} not found for user ${userId}`))
  }

  // The lock ends with this transaction, so the committed `running` row is what guards the long transaction below.
  const claim = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${RESTORE_LOCK}, ${userId})`)
    const status = await tx
      .select({ status: importJobs.status })
      .from(importJobs)
      .where(eq(importJobs.id, jobId))
      .then((r) => r[0]?.status)
    if (status !== 'queued') return 'not_queued' as const
    const rows = await tx
      .update(importJobs)
      .set({ status: 'running' })
      .where(
        and(
          eq(importJobs.id, jobId),
          sql`not exists (select 1 from ${importJobs} other where other.user_id = ${userId}
            and other.status = 'running' and other.id <> ${jobId}
            and other.updated_at > now() - interval '1 hour')`
        )
      )
      .returning({ id: importJobs.id })
    return rows.length ? ('claimed' as const) : ('busy' as const)
  })
  if (claim === 'not_queued') {
    logger.info({ jobId, userId, source: 'restore' }, 'import job not run: no longer queued')
    throw markReported(new Error(`Restore job ${jobId} is not queued`))
  }
  if (claim === 'busy') {
    logger.warn({ jobId, userId, source: 'restore' }, 'import job refused: another job is running')
    const error = 'Another import or restore is still running; try again when it finishes'
    await db.update(importJobs).set({ status: 'failed', error, payload: {} }).where(eq(importJobs.id, jobId))
    throw markReported(new Error(error))
  }

  const startedAt = Date.now()
  let result: RestoreResult
  try {
    const file = parseRestoreFile(job.payload)
    result = await db.transaction(async (tx) => {
      const applied = await applyRestore(tx, userId, file)
      await tx
        .update(importJobs)
        .set({ status: 'done', result: applied, payload: {} })
        .where(eq(importJobs.id, jobId))
      return applied
    })
  } catch (err) {
    const safe = markReported(withoutRowValues(err))
    logger.error({ err: safe, jobId, userId, source: 'restore' }, 'import job failed')
    const error = err instanceof RestoreRowError ? err.message : RESTORE_FAILED
    try {
      // Guarded on `running`: a commit that succeeded but reported an error must not read as "nothing changed".
      await db
        .update(importJobs)
        .set({ status: 'failed', error, payload: {} })
        .where(and(eq(importJobs.id, jobId), eq(importJobs.status, 'running')))
    } catch (updateErr) {
      logger.error({ err: updateErr, jobId, userId, source: 'restore' }, 'failed import job not marked failed')
    }
    throw safe
  }

  const durationMs = Date.now() - startedAt
  logger.info({ jobId, userId, source: 'restore', ...result, durationMs }, 'import job finished')
  return rebuildAfterRestore(jobId, userId, result)
}
