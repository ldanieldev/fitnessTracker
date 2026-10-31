import { readRestoreFile, summarizeRestoreFile } from '~~/server/utils/restore/validate'
import { forbidToken, requireUserId } from '~~/server/utils/session'

export default defineEventHandler(async (event) => {
  forbidToken(event)
  await requireUserId(event)
  return summarizeRestoreFile(await readRestoreFile(event))
})
