import { and, asc, eq, gte, lte } from 'drizzle-orm'
import type { SleepNap } from '~~/shared/types/body'
import { sleepSessions } from '~~/server/db/schema'
import { db } from '~~/server/utils/db'
import { rangeQuerySchema } from '~~/server/utils/body/input'
import { parseQuery } from '~~/server/utils/nutrition/parseBody'
import { requireUserId } from '~~/server/utils/session'
import { todayDate } from '~~/shared/utils/nutritionSummary'
import { isNap } from '~~/shared/utils/sleepNaps'

export default defineEventHandler(async (event): Promise<SleepNap[]> => {
  const userId = await requireUserId(event)
  const query = parseQuery(event, rangeQuerySchema)
  const rows = await db
    .select()
    .from(sleepSessions)
    .where(
      and(
        eq(sleepSessions.userId, userId),
        query.from ? gte(sleepSessions.day, query.from) : undefined,
        lte(sleepSessions.day, query.to ?? todayDate())
      )
    )
    .orderBy(asc(sleepSessions.startAt))
  return rows.filter(isNap).map((row) => ({
    id: row.id,
    day: row.day,
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    minutesAsleep: row.minutesAsleep
  }))
})
