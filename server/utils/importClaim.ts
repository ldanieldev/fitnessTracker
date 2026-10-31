import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import { importJobs } from '~~/server/db/schema'
import type { DbClient, RootDbClient } from './db'
import { markReported } from './inngest/reported'

type ImportJob = typeof importJobs.$inferSelect
type OtherJob = Pick<ImportJob, 'source' | 'status'>
type ClaimRefusal = 'busy' | 'restoring'

export type ImportClaim = { outcome: 'claimed'; job: ImportJob } | { outcome: 'not_queued' | ClaimRefusal }

// Advisory-lock namespace every import_jobs claim shares, so restores and imports exclude each other; second key: user.
export const IMPORT_LOCK = 7_301_011

export const IMPORT_REFUSED_BY_RESTORE = 'A restore is running; try this import again when it finishes'

/** The user's other queued or running jobs. One untouched for an hour counts as crashed and is left out. */
export function activeImportJobs(client: DbClient, userId: number, exceptJobId?: number): Promise<OtherJob[]> {
  return client
    .select({ source: importJobs.source, status: importJobs.status })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.userId, userId),
        inArray(importJobs.status, ['queued', 'running']),
        sql`${importJobs.updatedAt} > now() - interval '1 hour'`,
        exceptJobId === undefined ? undefined : ne(importJobs.id, exceptJobId)
      )
    )
}

export function claimRefusal(source: ImportJob['source'], others: OtherJob[]): ClaimRefusal | null {
  if (source === 'restore') return others.some((job) => job.status === 'running') ? 'busy' : null
  if (others.some((job) => job.source === 'restore')) return 'restoring'
  const twoFitNotes = source === 'fitnotes' && others.some((j) => j.source === 'fitnotes' && j.status === 'running')
  return twoFitNotes ? 'busy' : null
}

/** Moves a queued job to `running`, so a replayed or forged event can never run the same payload twice. */
export async function claimImportJob(
  client: RootDbClient,
  jobId: number,
  userId: number,
  source: ImportJob['source']
): Promise<ImportClaim> {
  return client.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${IMPORT_LOCK}, ${userId})`)
    const status = await tx
      .select({ status: importJobs.status })
      .from(importJobs)
      .where(and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), eq(importJobs.source, source)))
      .then((r) => r[0]?.status)
    if (status !== 'queued') return { outcome: 'not_queued' }
    const refusal = claimRefusal(source, await activeImportJobs(tx, userId, jobId))
    if (refusal) return { outcome: refusal }
    const job = await tx
      .update(importJobs)
      .set({ status: 'running' })
      .where(eq(importJobs.id, jobId))
      .returning()
      .then((r) => r[0]!)
    return { outcome: 'claimed', job }
  })
}

export async function refuseImportJob(client: DbClient, jobId: number, error: string): Promise<never> {
  await client.update(importJobs).set({ status: 'failed', error, payload: {} }).where(eq(importJobs.id, jobId))
  throw markReported(new Error(error))
}
