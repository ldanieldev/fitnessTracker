import { logger } from '~~/server/utils/logger'
import { createRestoreJob, queueRestore } from '~~/server/utils/restore/queue'
import { readRestoreFile } from '~~/server/utils/restore/validate'
import { forbidToken, requireUserId } from '~~/server/utils/session'

export default defineEventHandler(async (event) => {
  forbidToken(event)
  const userId = await requireUserId(event)
  const file = await readRestoreFile(event)

  const job = await createRestoreJob(userId, file)
  if (!job) throw createError({ statusCode: 409, statusMessage: 'Another import or restore is still running' })

  try {
    await queueRestore(job.id, userId)
  } catch (err) {
    // queueRestore logs the cause without opening a Sentry issue; Sentry captures this 503 with it as the cause.
    throw createError({
      statusCode: 503,
      statusMessage: 'Restore job runner unreachable; the job was marked failed',
      data: { jobId: job.id },
      cause: err
    })
  }

  logger.info({ jobId: job.id, userId, source: 'restore', fileCount: 1 }, 'import job queued')
  setResponseStatus(event, 201)
  return { jobId: job.id }
})
