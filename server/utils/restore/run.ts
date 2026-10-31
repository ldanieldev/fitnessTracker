import { and, eq } from 'drizzle-orm'
import { importJobs } from '~~/server/db/schema'
import { db } from '~~/server/utils/db'
import { claimImportJob, refuseImportJob, RESTORE_EXPIRED } from '~~/server/utils/importClaim'
import { markReported } from '~~/server/utils/inngest/reported'
import { logger } from '~~/server/utils/logger'
import { applyRestore, type RestoreResult } from '~~/server/utils/restore/apply'
import { RestoreRowError } from '~~/server/utils/restore/rowError'
import { parseRestoreFile } from '~~/server/utils/restore/validate'
import { rebuildUserRollups } from '~~/server/utils/workouts/rollups'

export interface RestoreJobResult extends RestoreResult {
  rollups: 'done' | 'failed'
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
  // A wrapped error is a query error: its "params:" text can hold a line that looks like a frame.
  const frames = source.cause ? [] : (source.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line))
  safe.stack = [safe.message, ...frames].join('\n')
  return safe
}

async function rebuildAfterRestore(jobId: number, userId: number, result: RestoreResult): Promise<RestoreJobResult> {
  let finished: RestoreJobResult = { ...result, rollups: 'done' }
  try {
    await rebuildUserRollups(userId)
  } catch (err) {
    logger.error({ err: withoutRowValues(err), jobId, userId, source: 'restore' }, 'restore rollup rebuild failed')
    finished = { ...result, rollups: 'failed', warning: ROLLUP_WARNING }
  }
  try {
    await db.update(importJobs).set({ result: finished }).where(eq(importJobs.id, jobId))
  } catch (updateErr) {
    logger.error({ err: updateErr, jobId, userId, source: 'restore' }, 'restore rollup marker not stored')
  }
  return finished
}

export async function runRestore(jobId: number, userId: number): Promise<RestoreJobResult> {
  const job = await db
    .select({ id: importJobs.id })
    .from(importJobs)
    .where(and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), eq(importJobs.source, 'restore')))
    .then((r) => r[0])
  if (!job) {
    logger.warn({ jobId, userId, source: 'restore' }, 'import job not claimed: not found for this user')
    throw markReported(new Error(`Restore job ${jobId} not found for user ${userId}`))
  }

  // The lock ends with the claim's transaction, so the committed `running` row guards the long transaction below.
  const claim = await claimImportJob(db, jobId, userId, 'restore')
  if (claim.outcome === 'not_queued') {
    logger.info({ jobId, userId, source: 'restore' }, 'import job not run: no longer queued')
    throw markReported(new Error(`Restore job ${jobId} is not queued`))
  }
  if (claim.outcome === 'expired') {
    logger.warn({ jobId, userId, source: 'restore' }, 'import job refused: queued too long')
    return refuseImportJob(db, jobId, RESTORE_EXPIRED)
  }
  if (claim.outcome !== 'claimed') {
    logger.warn({ jobId, userId, source: 'restore' }, 'import job refused: another job is running')
    return refuseImportJob(db, jobId, 'Another import or restore is still running; try again when it finishes')
  }

  const startedAt = Date.now()
  let result: RestoreResult
  try {
    const file = parseRestoreFile(claim.job.payload)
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
