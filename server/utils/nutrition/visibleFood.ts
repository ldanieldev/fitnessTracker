import { and, eq, isNull, notExists, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { foods } from '~~/server/db/schema'
import { db } from '../db'

const ownCopy = alias(foods, 'own_copy')

/** The user's own foods, plus catalogue foods they haven't made a copy of (their copy replaces it for them). */
export function visibleFoodTo(userId: number) {
  const copied = db
    .select({ one: sql`1` })
    .from(ownCopy)
    .where(
      and(eq(ownCopy.forkedFromFoodId, foods.id), eq(ownCopy.createdByUserId, userId), isNull(ownCopy.deletedAt))
    )
  return or(eq(foods.createdByUserId, userId), and(isNull(foods.createdByUserId), notExists(copied)))
}
