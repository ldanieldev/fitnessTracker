import { and, eq, getTableColumns, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import { getTableConfig, type PgColumn, type PgTable } from 'drizzle-orm/pg-core'
import {
  equipment,
  exerciseCategories,
  exercises,
  foodSources,
  measurementTypes,
  muscles,
  nutrients,
  searchOutbox,
  users
} from '~~/server/db/schema'
import type { DbClient } from '~~/server/utils/db'
import { deleteAccountData } from '~~/server/utils/deleteAccount'
import {
  addMissingExercises,
  addSharedFoods,
  matchKeyedRows,
  restoredExerciseName
} from '~~/server/utils/restore/shared'
import { RESTORE_TABLES } from '~~/server/utils/restore/tables'
import { coerceRow, remapSnapshot, transformRow, type IdMaps } from '~~/server/utils/restore/transform'
import type { RestoreFile, Row } from '~~/server/utils/restore/validate'

export interface RestoreResult {
  rows: number
  exercisesCreated: number
  foodsCreated: number
  snapshotItemsDropped: number
}

const BATCH_SIZE = 500

const USER_FILE_COLUMNS = [
  'name',
  'age',
  'sex',
  'heightIn',
  'weekStart',
  'defaultRestSeconds',
  'plateSizes',
  'oneRepMaxRepCap',
  'workoutsPerWeek',
  'showBody',
  'showWorkouts',
  'showNutrition',
  'onboardedAt'
]

const KEYED_TABLES: [name: string, table: PgTable, where?: SQL][] = [
  ['nutrients', nutrients],
  ['muscles', muscles],
  ['equipment', equipment],
  ['food_sources', foodSources],
  ['exercise_categories', exerciseCategories, isNull(exerciseCategories.userId)],
  ['measurement_types', measurementTypes, isNull(measurementTypes.userId)]
]

function batches<T>(rows: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < rows.length; i += BATCH_SIZE) out.push(rows.slice(i, i + BATCH_SIZE))
  return out
}

// New ids follow old id order, because the app sorts by id in places and the export has no ORDER BY.
function sortedById(rows: Row[]): Row[] {
  return [...rows].sort((a, b) => (a.id as number) - (b.id as number))
}

async function restoreUserRow(tx: DbClient, userId: number, row: Row): Promise<void> {
  const fromFile = Object.fromEntries(USER_FILE_COLUMNS.map((column) => [column, row[column]]))
  const values = coerceRow(users, fromFile)
  await tx.update(users).set(values as never).where(eq(users.id, userId))
}

async function matchSharedRows(tx: DbClient, reference: RestoreFile['reference']): Promise<IdMaps> {
  const maps: IdMaps = new Map()
  for (const [name, table, where] of KEYED_TABLES) {
    const dbRows = (await tx.select().from(table).where(where)) as Row[]
    maps.set(name, matchKeyedRows(reference[name] ?? [], dbRows, 'key', name))
  }
  return maps
}

async function matchCatalogueExercises(tx: DbClient, referenced: Row[], maps: IdMaps): Promise<Row[]> {
  const externalIds = referenced.flatMap((row) => (typeof row.externalId === 'string' ? [row.externalId] : []))
  const catalogue = externalIds.length
    ? await tx
        .select({ id: exercises.id, externalId: exercises.externalId })
        .from(exercises)
        .where(and(isNull(exercises.createdByUserId), inArray(exercises.externalId, externalIds)))
    : []
  const idByExternalId = new Map(catalogue.map((row) => [row.externalId, row.id]))

  const matched = new Map<number, number>()
  const missing: Row[] = []
  for (const row of referenced) {
    const id = idByExternalId.get(row.externalId as string)
    if (id === undefined) missing.push(row)
    else matched.set(row.id as number, id)
  }
  maps.set('exercises', matched)
  return missing
}

async function lowerNames(tx: DbClient, names: string[]): Promise<string[]> {
  const { rows } = await tx.execute(sql`select lower(name) as lowered
    from unnest(${sql.param(names)}::text[]) with ordinality as t(name, position) order by position`)
  return rows.map((row) => row.lowered as string)
}

// Lowered by Postgres, since JS and the database's locale can disagree. Soft-deleted rows sit outside the index.
async function nameMissingExercises(tx: DbClient, ownRows: Row[], missing: Row[]): Promise<Row[]> {
  if (!missing.length) return []
  const own = ownRows.filter((row) => !row.deletedAt).map((row) => row.name as string)
  const lowered = await lowerNames(tx, [...own, ...missing.map((row) => row.name as string)])
  const taken = new Set(lowered.slice(0, own.length))
  return missing.map((row, i) => ({
    ...row,
    name: restoredExerciseName(row.name as string, lowered[own.length + i]!, taken)
  }))
}

async function allocateIds(tx: DbClient, table: PgTable, count: number): Promise<number[]> {
  const { schema, name } = getTableConfig(table)
  const { rows } = await tx.execute(sql`select nextval(pg_get_serial_sequence(${`${schema}.${name}`}, 'id')) as id
    from generate_series(1, ${count}::int)`)
  return rows.map((row) => Number(row.id))
}

async function insertRows(tx: DbClient, table: PgTable, rows: Row[], explicitIds: boolean): Promise<void> {
  for (const batch of batches(rows)) {
    const insert = tx.insert(table)
    await (explicitIds ? insert.overridingSystemValue() : insert).values(batch as never)
  }
}

async function linkDeferredRefs(tx: DbClient, tables: RestoreFile['tables'], maps: IdMaps): Promise<void> {
  for (const spec of RESTORE_TABLES) {
    const id = getTableColumns(spec.table).id as PgColumn | undefined
    for (const [column, target] of Object.entries(spec.deferredRefs ?? {})) {
      for (const row of tables[spec.name]!) {
        const mapped = maps.get(target)?.get(row[column] as number)
        if (mapped === undefined) continue
        // $onUpdate would otherwise stamp this link as an edit; restored rows keep their own updatedAt.
        const values = { [column]: mapped, updatedAt: sql`updated_at` }
        await tx
          .update(spec.table)
          .set(values as never)
          .where(eq(id!, maps.get(spec.name)!.get(row.id as number)!))
      }
    }
  }
}

async function enqueueSearchUpserts(tx: DbClient, foodIds: number[], exerciseIds: number[]): Promise<void> {
  const rows = [
    ...foodIds.map((entityId) => ({ entity: 'food', entityId, op: 'upsert' as const })),
    ...exerciseIds.map((entityId) => ({ entity: 'exercise', entityId, op: 'upsert' as const }))
  ]
  for (const batch of batches(rows)) await tx.insert(searchOutbox).values(batch)
}

/**
 * Replaces the account's data with the file's inside the caller's transaction. It throws on failure so the caller's
 * transaction aborts, and it never changes `file`.
 */
export async function applyRestore(tx: DbClient, userId: number, file: RestoreFile): Promise<RestoreResult> {
  await deleteAccountData(tx, userId)
  await restoreUserRow(tx, userId, file.tables.users![0]!)

  const { reference } = file
  const maps = await matchSharedRows(tx, reference)
  const missing = await matchCatalogueExercises(tx, reference.exercises ?? [], maps)
  const recreated = await nameMissingExercises(tx, file.tables.exercises!, missing)
  const tables = addSharedFoods(addMissingExercises(file.tables, reference, recreated), reference)

  const newIds = new Map<string, number[]>()
  let rows = 0
  let snapshotItemsDropped = 0
  for (const spec of RESTORE_TABLES) {
    const hasId = 'id' in getTableColumns(spec.table)
    const source = hasId ? sortedById(tables[spec.name]!) : tables[spec.name]!
    if (!source.length) continue
    rows += source.length

    const ids = hasId ? await allocateIds(tx, spec.table, source.length) : []
    if (hasId) {
      const idMap = maps.get(spec.name) ?? new Map<number, number>()
      source.forEach((row, i) => idMap.set(row.id as number, ids[i]!))
      maps.set(spec.name, idMap)
      newIds.set(spec.name, ids)
    }

    const values = source.map((row, i) => {
      const out = transformRow(spec, row, maps, userId)
      if (hasId) out.id = ids[i]
      if (spec.name === 'diary_entries') {
        const { snapshot, dropped } = remapSnapshot(out.ingredientSnapshot, maps.get('foods') ?? new Map())
        out.ingredientSnapshot = snapshot
        snapshotItemsDropped += dropped
      }
      return coerceRow(spec.table, out)
    })
    await insertRows(tx, spec.table, values, hasId)
  }

  await linkDeferredRefs(tx, tables, maps)
  await enqueueSearchUpserts(tx, newIds.get('foods') ?? [], newIds.get('exercises') ?? [])

  return {
    rows,
    exercisesCreated: recreated.length,
    foodsCreated: reference.foods?.length ?? 0,
    snapshotItemsDropped
  }
}
