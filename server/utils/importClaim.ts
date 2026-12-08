import { and, eq, inArray, ne, not, sql } from 'drizzle-orm'
import { importJobs } from '~~/server/db/schema'
import type { DbClient, RootDbClient } from './db'
import { markReported } from './inngest/reported'

type ImportJob = typeof importJobs.$inferSelect
type OtherJob = Pick<ImportJob, 'source' | 'status'>
type ClaimRefusal = 'busy' | 'restoring'

export type ImportClaim =
  | { outcome: 'claimed'; job: ImportJob }
  | { outcome: 'not_queued' | 'expired' | ClaimRefusal }

// Advisory-lock namespace every import_jobs claim shares, so restores and imports exclude each other; second key: user.
export const IMPORT_LOCK = 7_301_011

export const IMPORT_REFUSED_BY_RESTORE = 'A restore is running; try this import again when it finishes'
export const RESTORE_EXPIRED = 'This restore expired before it finished, so nothing changed. Upload the file again.'

/** True for a job untouched for an hour: it counts as crashed, and a queued restore counts as expired. */
export const STALE_IMPORT_JOB = sql<boolean>`${importJobs.updatedAt} <= now() - interval '1 hour'`

/** The user's other queued or running jobs. One untouched for an hour counts as crashed and is left out. */
export function activeImportJobs(client: DbClient, userId: number, exceptJobId?: number): Promise<OtherJob[]> {
  return client
    .select({ source: importJobs.source, status: importJobs.status })
    .from(importJobs)
    .where(
      and(
        eq(importJobs.userId, userId),
        inArray(importJobs.status, ['queued', 'running']),
        not(STALE_IMPORT_JOB),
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
    const queued = await tx
      .select({ status: importJobs.status, stale: STALE_IMPORT_JOB })
      .from(importJobs)
      .where(and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), eq(importJobs.source, source)))
      .then((r) => r[0])
    if (queued?.status !== 'queued') return { outcome: 'not_queued' }
    // A restore replaces the account, so a late delivery must not wipe it back to a file confirmed hours ago.
    if (source === 'restore' && queued.stale) return { outcome: 'expired' }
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

export const IMPORT_CANCELLED = 'Cancelled before it started, so nothing changed.'

/** Fails a job still waiting in `queued`, under the claim lock so a worker can't start it at the same moment. */
export async function cancelQueuedJob(
  client: RootDbClient,
  jobId: number,
  userId: number,
  source: ImportJob['source']
): Promise<'cancelled' | 'started' | 'missing'> {
  return client.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${IMPORT_LOCK}, ${userId})`)
    const job = await tx
      .select({ status: importJobs.status })
      .from(importJobs)
      .where(and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), eq(importJobs.source, source)))
      .then((r) => r[0])
    if (!job) return 'missing'
    if (job.status !== 'queued') return 'started'
    await tx
      .update(importJobs)
      .set({ status: 'failed', error: IMPORT_CANCELLED, payload: {} })
      .where(eq(importJobs.id, jobId))
    return 'cancelled'
  })
}

export function cancelOutcome(outcome: 'cancelled' | 'started' | 'missing') {
  if (outcome === 'missing') throw createError({ statusCode: 404, statusMessage: 'Job not found' })
  if (outcome === 'started') throw createError({ statusCode: 409, statusMessage: 'This job has already started' })
  return { ok: true }
}

export async function refuseImportJob(client: DbClient, jobId: number, error: string): Promise<never> {
  await client.update(importJobs).set({ status: 'failed', error, payload: {} }).where(eq(importJobs.id, jobId))
  throw markReported(new Error(error))
}
