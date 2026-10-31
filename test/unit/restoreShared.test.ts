import { describe, expect, it } from 'vitest'
import {
  addMissingExercises,
  addSharedFoods,
  matchKeyedRows,
  restoredExerciseName
} from '../../server/utils/restore/shared'

describe('matchKeyedRows', () => {
  const dbRows = [
    { id: 100, key: 'protein' },
    { id: 200, key: 'fat' }
  ]

  it('maps the old id to the new id by key', () => {
    const fileRows = [
      { id: 1, key: 'fat' },
      { id: 2, key: 'protein' }
    ]
    expect(matchKeyedRows(fileRows, dbRows, 'key', 'nutrients')).toEqual(
      new Map([
        [1, 200],
        [2, 100]
      ])
    )
  })

  it('ignores database rows the file does not name', () => {
    expect(matchKeyedRows([{ id: 1, key: 'fat' }], dbRows, 'key', 'nutrients').size).toBe(1)
  })

  it('throws when the database lacks a key', () => {
    expect(() => matchKeyedRows([{ id: 1, key: 'fibre' }], dbRows, 'key', 'nutrients')).toThrow(
      'Restore needs nutrients "fibre", which this database doesn\'t have'
    )
  })

  it('throws on a file row with no key rather than matching a null key', () => {
    const rows = [{ id: 5, key: null }]
    expect(() => matchKeyedRows([{ id: 1, key: null }], rows, 'key', 'muscles')).toThrow(
      'Restore needs muscles "null", which this database doesn\'t have'
    )
  })
})

describe('restoredExerciseName', () => {
  it('keeps a free name and reserves it', () => {
    const taken = new Set<string>()
    expect(restoredExerciseName('Bench Press', 'bench press', taken)).toBe('Bench Press')
    expect(taken).toEqual(new Set(['bench press']))
  })

  it('appends the suffix when the lowered name is taken', () => {
    const taken = new Set(['bench press'])
    expect(restoredExerciseName('BENCH Press', 'bench press', taken)).toBe('BENCH Press (restored)')
    expect(taken.has('bench press (restored)')).toBe(true)
  })

  it('numbers the suffix when the suffixed name is taken too', () => {
    const taken = new Set(['squat', 'squat (restored)'])
    expect(restoredExerciseName('Squat', 'squat', taken)).toBe('Squat (restored 2)')
  })

  it('separates two recreated exercises whose names differ only by case', () => {
    const taken = new Set<string>()
    expect(restoredExerciseName('Row', 'row', taken)).toBe('Row')
    expect(restoredExerciseName('ROW', 'row', taken)).toBe('ROW (restored)')
  })

  it('stays within the column length', () => {
    const name = 'x'.repeat(255)
    const result = restoredExerciseName(name, name, new Set([name]))
    expect(result).toHaveLength(255)
    expect(result.endsWith(' (restored)')).toBe(true)
  })

  it('terminates when a truncated name repeats', () => {
    const name = 'x'.repeat(255)
    const taken = new Set([name])
    restoredExerciseName(name, name, taken)
    expect(restoredExerciseName(name, name, taken).endsWith(' (restored 2)')).toBe(true)
  })
})

describe('addSharedFoods', () => {
  const tables = {
    foods: [{ id: 1, name: 'Own' }],
    food_servings: [{ id: 10, foodId: 1 }],
    food_nutrients: [{ foodServingId: 10, nutrientId: 7, amount: '1' }],
    day_notes: [{ id: 3 }]
  }
  const reference = {
    foods: [{ id: 2, name: 'Shared', externalId: 'off:1', barcode: '123', isVerified: true }],
    food_servings: [{ id: 20, foodId: 2 }],
    food_nutrients: [{ foodServingId: 20, nutrientId: 7, amount: '2' }]
  }

  it('adds shared foods as rows with no external id, keeping their barcode', () => {
    expect(addSharedFoods(tables, reference).foods).toEqual([
      { id: 1, name: 'Own' },
      { id: 2, name: 'Shared', externalId: null, barcode: '123', isVerified: true }
    ])
  })

  it('adds their servings and nutrients', () => {
    const out = addSharedFoods(tables, reference)
    expect(out.food_servings!.map((s) => s.id)).toEqual([10, 20])
    expect(out.food_nutrients!.map((n) => n.foodServingId)).toEqual([10, 20])
  })

  it('leaves the input alone', () => {
    const before = structuredClone({ tables, reference })
    addSharedFoods(tables, reference)
    expect({ tables, reference }).toEqual(before)
  })
})

describe('addMissingExercises', () => {
  const tables = {
    exercises: [{ id: 1, name: 'Own' }],
    exercise_muscles: [{ exerciseId: 1, muscleId: 5 }],
    exercise_equipment: [{ exerciseId: 1, equipmentId: 6 }]
  }
  const reference = {
    exercises: [],
    exercise_muscles: [
      { exerciseId: 2, muscleId: 5, isPrimary: true },
      { exerciseId: 3, muscleId: 5, isPrimary: true }
    ],
    exercise_equipment: [
      { exerciseId: 2, equipmentId: 6 },
      { exerciseId: 3, equipmentId: 6 }
    ]
  }
  const missing = [{ id: 2, name: 'Gone', externalId: 'ex-2' }]

  it('adds the exercise with no external id', () => {
    expect(addMissingExercises(tables, reference, missing).exercises).toEqual([
      { id: 1, name: 'Own' },
      { id: 2, name: 'Gone', externalId: null }
    ])
  })

  it('adds only the missing exercise\'s muscles and equipment', () => {
    const out = addMissingExercises(tables, reference, missing)
    expect(out.exercise_muscles!.map((m) => m.exerciseId)).toEqual([1, 2])
    expect(out.exercise_equipment!.map((e) => e.exerciseId)).toEqual([1, 2])
  })

  it('leaves the input alone', () => {
    const before = structuredClone({ tables, reference, missing })
    addMissingExercises(tables, reference, missing)
    expect({ tables, reference, missing }).toEqual(before)
  })
})
