import { getTableColumns, getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { accountTables } from '../../server/utils/export/account'
import { RESTORE_SKIPPED_TABLES, RESTORE_TABLES, type RestoreTable } from '../../server/utils/restore/tables'

const SHARED_MAPS = ['nutrients', 'muscles', 'equipment', 'food_sources']

function allRefs(spec: RestoreTable): Record<string, string> {
  return { ...spec.refs, ...spec.optionalRefs, ...spec.deferredRefs }
}

function spec(name: string): RestoreTable {
  const found = RESTORE_TABLES.find((s) => s.name === name)
  if (!found) throw new Error(`No spec for ${name}`)
  return found
}

function foreignKeys(table: RestoreTable['table']) {
  const columns = Object.entries(getTableColumns(table))
  return getTableConfig(table).foreignKeys.map((fk) => {
    const reference = fk.reference()
    const dbName = reference.columns[0]!.name
    const key = columns.find(([, column]) => column.name === dbName)![0]
    return { key, target: getTableName(reference.foreignTable), onDelete: fk.onDelete }
  })
}

describe('RESTORE_TABLES', () => {
  it('covers every account table exactly once', () => {
    const names = [...RESTORE_TABLES.map((s) => s.name), ...RESTORE_SKIPPED_TABLES].sort()
    expect(names).toEqual(Object.keys(accountTables(1)).sort())
  })

  it('skips the tables a restore leaves alone', () => {
    expect(RESTORE_SKIPPED_TABLES).toEqual(['users', 'auth_providers'])
  })

  it.each(RESTORE_TABLES.map((s) => [s.name, s] as const))('%s pairs its name with its table', (name, s) => {
    expect(getTableName(s.table)).toBe(name)
  })

  it.each(RESTORE_TABLES.map((s) => [s.name, s] as const))('%s names only real columns', (_name, s) => {
    const columns = Object.keys(getTableColumns(s.table))
    const named = [...Object.keys(allRefs(s)), ...(s.nullColumns ?? []), ...(s.ownerColumn ? [s.ownerColumn] : [])]
    for (const column of named) expect(columns).toContain(column)
  })

  it('inserts every required and optional target first', () => {
    RESTORE_TABLES.forEach((s, index) => {
      const earlier = RESTORE_TABLES.slice(0, index).map((e) => e.name as string)
      for (const target of Object.values({ ...s.refs, ...s.optionalRefs })) {
        expect([...earlier, ...SHARED_MAPS], `${s.name} needs ${target} first`).toContain(target)
      }
    })
  })

  it('gives deferred refs a target that is restored', () => {
    const names = RESTORE_TABLES.map((s) => s.name as string)
    for (const s of RESTORE_TABLES) {
      for (const target of Object.values(s.deferredRefs ?? {})) expect(names).toContain(target)
    }
  })

  it.each(RESTORE_TABLES.map((s) => [s.name, s] as const))('%s covers every foreign key', (name, s) => {
    const covered = allRefs(s)
    for (const fk of foreignKeys(s.table)) {
      if (fk.target === 'users') {
        expect(fk.key, `${name}.${fk.key} is the owner`).toBe(s.ownerColumn)
      } else {
        expect(covered[fk.key], `${name}.${fk.key} points at ${fk.target}`).toBe(fk.target)
      }
    }
  })

  it.each(RESTORE_TABLES.map((s) => [s.name, s] as const))('%s lets set-null references go null', (name, s) => {
    const nullable = { ...s.optionalRefs, ...s.deferredRefs }
    for (const fk of foreignKeys(s.table).filter((f) => f.onDelete === 'set null')) {
      expect(Object.keys(nullable), `${name}.${fk.key} is on delete set null`).toContain(fk.key)
    }
  })

  it.each(RESTORE_TABLES.map((s) => [s.name, s] as const))('%s only nulls nullable columns', (name, s) => {
    const columns = getTableColumns(s.table)
    const nulled = [...Object.keys({ ...s.optionalRefs, ...s.deferredRefs }), ...(s.nullColumns ?? [])]
    for (const column of nulled) expect(columns[column]!.notNull, `${name}.${column}`).toBe(false)
  })

  it.each(RESTORE_TABLES.map((s) => [s.name, s] as const))('%s has no unmapped integer *Id column', (name, s) => {
    const mapped = [...Object.keys(allRefs(s)), s.ownerColumn]
    for (const [key, column] of Object.entries(getTableColumns(s.table))) {
      if (key.endsWith('Id') && column.columnType === 'PgInteger') {
        expect(mapped, `${name}.${key} holds an id`).toContain(key)
      }
    }
  })

  it('defers the references that close a cycle', () => {
    expect(spec('foods').deferredRefs).toEqual({ forkedFromFoodId: 'foods' })
    expect(spec('routines').deferredRefs).toEqual({ nextDayId: 'workout_templates' })
    const deferred = RESTORE_TABLES.filter((s) => s.deferredRefs).map((s) => s.name)
    expect(deferred.sort()).toEqual(['foods', 'routines'])
  })

  it('fails the job on a food source the map lacks', () => {
    expect(spec('foods').refs).toEqual({ sourceId: 'food_sources' })
  })

  it('treats the agreed references as optional', () => {
    expect(spec('foods').optionalRefs).toBeUndefined()
    expect(spec('user_program_enrollments').optionalRefs).toEqual({ currentPhaseId: 'program_phases' })
    expect(spec('workout_sessions').optionalRefs).toEqual({
      routineDayId: 'workout_templates',
      enrollmentId: 'user_program_enrollments',
      programPhaseId: 'program_phases'
    })
    expect(spec('diary_days').optionalRefs).toEqual({ goalProfileId: 'goal_profiles' })
    expect(spec('goal_target_history').optionalRefs).toEqual({ profileId: 'goal_profiles' })
    expect(spec('program_phases').optionalRefs).toEqual({ routineId: 'routines' })
    expect(spec('routine_day_skips').optionalRefs).toEqual({ routineId: 'routines', dayId: 'workout_templates' })
    expect(spec('exercise_prefs').optionalRefs).toEqual({ categoryId: 'exercise_categories' })
  })

  it('owns foods and exercises through createdByUserId', () => {
    expect(spec('foods').ownerColumn).toBe('createdByUserId')
    expect(spec('exercises').ownerColumn).toBe('createdByUserId')
  })

  it('clears the diary import key and keeps the workout one', () => {
    expect(spec('diary_entries').nullColumns).toEqual(['importKey'])
    expect(spec('workout_sessions').nullColumns).toBeUndefined()
  })
})
