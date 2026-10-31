import { RestoreRowError } from '~~/server/utils/restore/rowError'
import type { Row } from '~~/server/utils/restore/validate'

type Tables = Record<string, Row[]>

const EXERCISE_NAME_MAX = 255

/** Maps each file row's id to the id of the database row sharing its `key`. A file row with no match throws. */
export function matchKeyedRows(fileRows: Row[], dbRows: Row[], key: string, table: string): Map<number, number> {
  const idByKey = new Map(dbRows.map((row) => [row[key], row.id as number]))
  const ids = new Map<number, number>()
  for (const row of fileRows) {
    const value = row[key]
    const id = value === null ? undefined : idByKey.get(value)
    if (id === undefined) {
      throw new RestoreRowError(`Restore needs ${table} "${value}", which this database doesn't have`, table)
    }
    ids.set(row.id as number, id)
  }
  return ids
}

/**
 * Picks a name for a recreated catalogue exercise and reserves it in `taken`, which holds Postgres `lower(name)`
 * values because that is what `exercise_user_name` compares.
 */
export function restoredExerciseName(name: string, lowered: string, taken: Set<string>): string {
  if (!taken.has(lowered)) {
    taken.add(lowered)
    return name
  }
  for (let attempt = 1; ; attempt++) {
    const suffix = attempt === 1 ? ' (restored)' : ` (restored ${attempt})`
    const room = EXERCISE_NAME_MAX - suffix.length
    const candidate = lowered.slice(0, room) + suffix
    if (!taken.has(candidate)) {
      taken.add(candidate)
      return name.slice(0, room) + suffix
    }
  }
}

/** Adds shared foods as rows to recreate, with `externalId` cleared to stay clear of `food_owned_external_unique`. */
export function addSharedFoods(tables: Tables, reference: Tables): Tables {
  return {
    ...tables,
    foods: [
      ...(tables.foods ?? []),
      ...(reference.foods ?? []).map((food) => ({ ...food, externalId: null, barcode: null }))
    ],
    food_servings: [...(tables.food_servings ?? []), ...(reference.food_servings ?? [])],
    food_nutrients: [...(tables.food_nutrients ?? []), ...(reference.food_nutrients ?? [])]
  }
}

/** Adds catalogue exercises this database lacks as rows to recreate, along with their muscles and equipment. */
export function addMissingExercises(tables: Tables, reference: Tables, missing: Row[]): Tables {
  const ids = new Set(missing.map((row) => row.id))
  const belongs = (row: Row) => ids.has(row.exerciseId)
  return {
    ...tables,
    exercises: [...(tables.exercises ?? []), ...missing.map((row) => ({ ...row, externalId: null }))],
    exercise_muscles: [...(tables.exercise_muscles ?? []), ...(reference.exercise_muscles ?? []).filter(belongs)],
    exercise_equipment: [...(tables.exercise_equipment ?? []), ...(reference.exercise_equipment ?? []).filter(belongs)]
  }
}
