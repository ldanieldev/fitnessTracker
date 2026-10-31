import { db } from '~~/server/utils/db'
import { deleteAccountData } from '~~/server/utils/deleteAccount'
import { forbidToken, requireUserId } from '~~/server/utils/session'

export default defineEventHandler(async (event) => {
  if (process.env.NUXT_TEST_FIXTURES !== '1') throw createError({ statusCode: 404 })
  const userId = await requireUserId(event)
  forbidToken(event)

  await db.transaction((tx) => deleteAccountData(tx, userId))

  return { success: true }
})
