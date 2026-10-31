import { eq, sql } from 'drizzle-orm'
import { importJobs } from '~~/server/db/schema'
import { db } from '~~/server/utils/db'
import { activeImportJobs, IMPORT_LOCK } from '~~/server/utils/importClaim'
import { inngest } from '~~/server/utils/inngest/client'
import { logger } from '~~/server/utils/logger'
import type { RestoreFile } from '~~/server/utils/restore/validate'

/** Creates the job, or returns null while another job of any source is queued or running within the hour. */
export async function createRestoreJob(userId: number, file: RestoreFile): Promise<{ id: number } | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${IMPORT_LOCK}, ${userId})`)
    if ((await activeImportJobs(tx, userId)).length) return null
    return tx
      .insert(importJobs)
      .values({ userId, source: 'restore', status: 'queued', fileCount: 1, payload: file })
      .returning({ id: importJobs.id })
      .then((r) => r[0]!)
  })
}

export async function queueRestore(jobId: number, userId: number): Promise<void> {
  try {
    await inngest.send({ name: 'restore/account.requested', data: { jobId, userId } })
  } catch (err) {
    logger.error({ err, jobId, userId, source: 'restore', sentryCaptured: true }, 'import job not queued')
    try {
      await db
        .update(importJobs)
        .set({ status: 'failed', error: 'Could not queue the restore job', payload: {} })
        .where(eq(importJobs.id, jobId))
    } catch (updateErr) {
      logger.error({ err: updateErr, jobId, userId, source: 'restore' }, 'unqueued import job not marked failed')
    }
    throw err
  }
}
