import { and, eq } from 'drizzle-orm'
import { importJobs, users } from '~~/server/db/schema'
import { db } from '~~/server/utils/db'
import type { RestoreJobResult } from '~~/server/utils/restore/run'
import { forbidToken, requireUserId, writeSession } from '~~/server/utils/session'
import { toSessionUser } from '~~/server/utils/sessionUser'
import { publicUserColumns } from '~~/server/utils/userColumns'
import { routeId } from '~~/server/utils/validation'

export default defineEventHandler(async (event) => {
  forbidToken(event)
  const userId = await requireUserId(event)
  const jobId = routeId(event, 'jobId')

  const job = await db
    .select({ id: importJobs.id, status: importJobs.status, result: importJobs.result, error: importJobs.error })
    .from(importJobs)
    .where(and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), eq(importJobs.source, 'restore')))
    .then((r) => r[0])
  if (!job) throw createError({ statusCode: 404, statusMessage: 'Restore job not found' })

  if (job.status === 'done') {
    const user = await db
      .select({ ...publicUserColumns, sessionEpoch: users.sessionEpoch })
      .from(users)
      .where(eq(users.id, userId))
      .then((r) => r[0]!)
    await writeSession(event, toSessionUser(user), user.sessionEpoch)
  }

  const result = job.result as RestoreJobResult | null
  return { ...job, warning: result?.warning ?? null }
})
