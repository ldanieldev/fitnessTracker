import { describe, expect, it } from 'vitest'
import { diaryEntries, exercisePrefs, foods, workoutSessions } from '../../server/db/schema'
import { RESTORE_TABLES, type RestoreTable } from '../../server/utils/restore/tables'
import { coerceRow, remapSnapshot, transformRow, type IdMaps } from '../../server/utils/restore/transform'

function spec(name: string): RestoreTable {
  return RESTORE_TABLES.find((s) => s.name === name)!
}

function maps(entries: Record<string, [number, number][]>): IdMaps {
  return new Map(Object.entries(entries).map(([name, pairs]) => [name, new Map(pairs)]))
}

describe('transformRow', () => {
  it('sets the owner, drops the id and rewrites a ref', () => {
    const row = { id: 9, userId: 1, typeId: 3, value: '80.5' }
    expect(transformRow(spec('measurements'), row, maps({ measurement_types: [[3, 30]] }), 77)).toEqual({
      userId: 77,
      typeId: 30,
      value: '80.5'
    })
  })

  it('sets a createdByUserId owner', () => {
    const row = { id: 9, createdByUserId: 1, name: 'Oats', sourceId: null, forkedFromFoodId: null }
    expect(transformRow(spec('foods'), row, new Map(), 77).createdByUserId).toBe(77)
  })

  it('resolves a shared ref and an owned ref through the same map', () => {
    const lookup = maps({
      exercises: [
        [5, 500],
        [6, 600]
      ],
      workout_sessions: [[1, 10]]
    })
    const row = { id: 1, sessionId: 1, exerciseId: 6 }
    expect(transformRow(spec('workout_entries'), row, lookup, 77).exerciseId).toBe(600)
  })

  it('keeps a null ref null', () => {
    const row = { id: 1, dayId: 2, containerId: 3, foodId: null, foodServingId: null, recipeId: 4 }
    const lookup = maps({ diary_days: [[2, 20]], meal_containers: [[3, 30]], recipes: [[4, 40]] })
    const out = transformRow(spec('diary_entries'), row, lookup, 77)
    expect(out).toMatchObject({ dayId: 20, containerId: 30, foodId: null, foodServingId: null, recipeId: 40 })
  })

  it('throws on a required ref with no mapping, naming the table and column', () => {
    const row = { id: 1, sessionId: 1, exerciseId: 6 }
    const lookup = maps({ workout_sessions: [[1, 10]], exercises: [] })
    expect(() => transformRow(spec('workout_entries'), row, lookup, 77)).toThrow(/workout_entries\.exerciseId/)
  })

  it('throws when the target map is missing altogether', () => {
    expect(() => transformRow(spec('workout_sets'), { id: 1, entryId: 2 }, new Map(), 77)).toThrow(
      /workout_sets\.entryId/
    )
  })

  it('names the table and column but never the file value', () => {
    expect(() => transformRow(spec('workout_sets'), { id: 1, entryId: 'private' }, new Map(), 77)).toThrow(
      /^workout_sets\.entryId points at a workout_entries row not in this file$/
    )
  })

  it('fails on a food source the map lacks, and leaves a null source null', () => {
    const row = { id: 1, userId: 1, sourceId: 999, forkedFromFoodId: null, name: 'Oats' }
    expect(() => transformRow(spec('foods'), row, maps({ food_sources: [] }), 77)).toThrow(/foods\.sourceId/)
    const local = transformRow(spec('foods'), { ...row, sourceId: null }, maps({ food_sources: [] }), 77)
    expect(local.sourceId).toBeNull()
  })

  it('turns an unmapped optional ref into null', () => {
    const prefs = { userId: 1, exerciseId: 5, categoryId: 999 }
    const out = transformRow(spec('exercise_prefs'), prefs, maps({ exercises: [[5, 50]] }), 77)
    expect(out).toEqual({ userId: 77, exerciseId: 50, categoryId: null })
  })

  it('rewrites a mapped optional ref', () => {
    const row = { id: 1, userId: 1, date: '2026-10-29', goalProfileId: 4 }
    expect(transformRow(spec('diary_days'), row, maps({ goal_profiles: [[4, 40]] }), 77).goalProfileId).toBe(40)
  })

  it('inserts a deferred ref as null whether or not it maps', () => {
    const fork = { id: 1, createdByUserId: 1, sourceId: null, forkedFromFoodId: 999, name: 'Oats' }
    expect(transformRow(spec('foods'), fork, maps({ foods: [[999, 5]] }), 77).forkedFromFoodId).toBeNull()
    expect(transformRow(spec('foods'), fork, new Map(), 77).forkedFromFoodId).toBeNull()
    const routine = { id: 1, userId: 1, name: 'PPL', nextDayId: 4 }
    expect(transformRow(spec('routines'), routine, new Map(), 77).nextDayId).toBeNull()
  })

  it('forces nullColumns to null and keeps the workout import key', () => {
    const entry = { id: 1, dayId: 2, containerId: 3, importKey: 'abc', foodId: null, recipeId: null }
    const lookup = maps({ diary_days: [[2, 20]], meal_containers: [[3, 30]] })
    expect(transformRow(spec('diary_entries'), entry, lookup, 77).importKey).toBeNull()
    const session = {
      id: 1,
      userId: 1,
      performedOn: '2026-10-29',
      importKey: 'fitnotes:2026-10-29',
      routineDayId: null,
      enrollmentId: null,
      programPhaseId: null
    }
    expect(transformRow(spec('workout_sessions'), session, new Map(), 77).importKey).toBe('fitnotes:2026-10-29')
  })

  it('leaves the source row untouched', () => {
    const row = { id: 9, userId: 1, typeId: 3 }
    transformRow(spec('measurements'), row, maps({ measurement_types: [[3, 30]] }), 77)
    expect(row).toEqual({ id: 9, userId: 1, typeId: 3 })
  })
})

describe('coerceRow', () => {
  it('drops an unknown key', () => {
    expect(coerceRow(foods, { name: 'Oats', retired: true })).toEqual({ name: 'Oats' })
  })

  it('leaves an absent column out so its default applies', () => {
    const out = coerceRow(foods, { name: 'Oats' })
    expect(out).not.toHaveProperty('isVerified')
    expect(out).not.toHaveProperty('createdAt')
  })

  it('turns an ISO string into a Date for a timestamp column', () => {
    const out = coerceRow(workoutSessions, { startedAt: '2026-10-29T01:46:41.104Z' })
    expect(out.startedAt).toEqual(new Date('2026-10-29T01:46:41.104Z'))
  })

  it('preserves createdAt and updatedAt', () => {
    const out = coerceRow(foods, { createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-02-03T04:05:06.000Z' })
    expect(out.createdAt).toEqual(new Date('2026-01-02T03:04:05.000Z'))
    expect(out.updatedAt).toEqual(new Date('2026-02-03T04:05:06.000Z'))
  })

  it('leaves a date column as a string', () => {
    expect(coerceRow(workoutSessions, { performedOn: '2026-10-29' })).toEqual({ performedOn: '2026-10-29' })
  })

  it('keeps a null timestamp null', () => {
    expect(coerceRow(workoutSessions, { endedAt: null })).toEqual({ endedAt: null })
  })

  it('leaves numeric, array and jsonb values as they are', () => {
    expect(coerceRow(exercisePrefs, { barWeight: '45', plateSizes: ['45', '2.5'] })).toEqual({
      barWeight: '45',
      plateSizes: ['45', '2.5']
    })
    const snapshot = [{ foodId: 1 }]
    expect(coerceRow(diaryEntries, { ingredientSnapshot: snapshot }).ingredientSnapshot).toBe(snapshot)
  })
})

describe('remapSnapshot', () => {
  it('rewrites known foods and drops and counts the rest', () => {
    const snapshot = [
      { foodId: 1, quantity: 2, unitLabel: 'g' },
      { foodId: 7, quantity: 1, unitLabel: 'g' }
    ]
    expect(remapSnapshot(snapshot, new Map([[1, 50]]))).toEqual({
      snapshot: [{ foodId: 50, quantity: 2, unitLabel: 'g' }],
      dropped: 1
    })
  })

  it('returns null for a null snapshot', () => {
    expect(remapSnapshot(null, new Map())).toEqual({ snapshot: null, dropped: 0 })
  })

  it('keeps an empty snapshot empty', () => {
    expect(remapSnapshot([], new Map())).toEqual({ snapshot: [], dropped: 0 })
  })

  it('keeps every other field on an item', () => {
    const item = { foodId: 1, name: 'Oats', quantity: 2, unitLabel: 'g', gramsResolved: 2, nutrients: { protein: 4 } }
    expect(remapSnapshot([item], new Map([[1, 50]])).snapshot).toEqual([{ ...item, foodId: 50 }])
  })

  it('leaves the source snapshot untouched', () => {
    const snapshot = [{ foodId: 1 }]
    remapSnapshot(snapshot, new Map([[1, 50]]))
    expect(snapshot).toEqual([{ foodId: 1 }])
  })
})
