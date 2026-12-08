import { cancelOutcome, cancelQueuedJob } from '~~/server/utils/importClaim'
import { db } from '~~/server/utils/db'
import { requireUserId } from '~~/server/utils/session'
import { routeId } from '~~/server/utils/validation'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  return cancelOutcome(await cancelQueuedJob(db, routeId(event, 'jobId'), userId, 'mymacros'))
})
