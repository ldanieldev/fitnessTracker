import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { importJobs } from '~~/server/db/schema'
import { db } from '~~/server/utils/db'
import { parseBody } from '~~/server/utils/nutrition/parseBody'
import { runRestore } from '~~/server/utils/restore/run'
import { forbidToken, requireUserId } from '~~/server/utils/session'
import { zId } from '~~/server/utils/validation'

const bodySchema = z.object({ jobId: zId })

export default defineEventHandler(async (event) => {
  if (process.env.NUXT_TEST_FIXTURES !== '1') throw createError({ statusCode: 404 })
  forbidToken(event)
  const userId = await requireUserId(event)
  const { jobId } = await parseBody(event, bodySchema)
  const job = await db
    .select({ id: importJobs.id })
    .from(importJobs)
    .where(and(eq(importJobs.id, jobId), eq(importJobs.userId, userId), eq(importJobs.source, 'restore')))
    .then((r) => r[0])
  if (!job) throw createError({ statusCode: 404, statusMessage: 'Restore job not found' })
  return runRestore(jobId, userId)
})
