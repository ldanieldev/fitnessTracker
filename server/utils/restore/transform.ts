import { getTableColumns, is } from 'drizzle-orm'
import { PgTimestamp, type PgTable } from 'drizzle-orm/pg-core'
import { RestoreRowError } from '~~/server/utils/restore/rowError'
import type { RestoreTable } from '~~/server/utils/restore/tables'
import type { Row } from '~~/server/utils/restore/validate'

export type IdMaps = Map<string, Map<number, number>>

function isSet(value: unknown): boolean {
  return value !== null && value !== undefined
}

/** Rewrites a file row for `userId`. The new id is the caller's to add, since ids are allocated per table. */
export function transformRow(spec: RestoreTable, row: Row, maps: IdMaps, userId: number): Row {
  const out: Row = { ...row }
  delete out.id
  if (spec.ownerColumn) out[spec.ownerColumn] = userId

  for (const [column, target] of Object.entries(spec.refs ?? {})) {
    const value = row[column]
    if (!isSet(value)) continue
    const mapped = maps.get(target)?.get(value as number)
    if (mapped === undefined) {
      throw new RestoreRowError(`${spec.name}.${column} points at ${target} ${value}, not in this file`, spec.name)
    }
    out[column] = mapped
  }
  for (const [column, target] of Object.entries(spec.optionalRefs ?? {})) {
    const value = row[column]
    if (isSet(value)) out[column] = maps.get(target)?.get(value as number) ?? null
  }
  for (const column of Object.keys(spec.deferredRefs ?? {})) out[column] = null
  for (const column of spec.nullColumns ?? []) out[column] = null

  return out
}

/** Shapes a row to the table: unknown keys go, absent columns stay absent, and timestamps become dates. */
export function coerceRow(table: PgTable, row: Row): Row {
  const out: Row = {}
  for (const [key, column] of Object.entries(getTableColumns(table))) {
    if (!(key in row)) continue
    const value = row[key]
    out[key] = is(column, PgTimestamp) && typeof value === 'string' ? new Date(value) : value
  }
  return out
}

/** Rewrites each item's `foodId`. An unmapped item is dropped and counted, so one stale item can't fail a restore. */
export function remapSnapshot(snapshot: unknown, foods: Map<number, number>): { snapshot: unknown; dropped: number } {
  if (!Array.isArray(snapshot)) return { snapshot, dropped: 0 }
  const items = (snapshot as Row[]).flatMap((item) => {
    const foodId = foods.get(item.foodId as number)
    return foodId === undefined ? [] : [{ ...item, foodId }]
  })
  return { snapshot: items, dropped: snapshot.length - items.length }
}
