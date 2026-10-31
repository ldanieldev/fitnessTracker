import { describe, expect, it } from 'vitest'
import { resolveAndFilter } from '../../shared/utils/exerciseList'
import { effectiveLoadStyle } from '../../shared/utils/exerciseResolve'
import type { ExerciseCategory, ExercisePrefRow, ExerciseRow } from '../../shared/types/workout'

const catalogueCategory: ExerciseCategory = {
  id: 1,
  key: 'chest',
  name: 'Chest',
  color: 'rose',
  sortOrder: 0,
  shared: true,
  hidden: false
}
const prefCategory: ExerciseCategory = {
  id: 2,
  key: 'back',
  name: 'Back',
  color: 'blue',
  sortOrder: 1,
  shared: true,
  hidden: false
}

const row: ExerciseRow = {
  id: 7,
  name: 'Barbell Bench Press',
  categoryId: 1,
  trackingType: 'weight_reps',
  loadStyle: 'barbell',
  barWeight: '45',
  difficulty: 'beginner',
  images: [],
  instructions: [],
  createdByUserId: null,
  equipment: ['barbell'],
  primaryMuscles: ['chest'],
  secondaryMuscles: ['triceps']
}

const prefWithCategory: ExercisePrefRow = {
  barWeight: null,
  trackingType: null,
  loadStyle: null,
  categoryId: 2,
  weightIncrement: null,
  restSeconds: null,
  plateSizes: null,
  notes: null,
  link: null,
  defaultGraph: null,
  favorite: false,
  hiddenAt: null
}

describe('resolveAndFilter category resolution', () => {
  it('uses the pref category when it resolves and marks it overridden', () => {
    const prefs = new Map([[row.id, prefWithCategory]])
    const categoriesById = new Map([
      [catalogueCategory.id, catalogueCategory],
      [prefCategory.id, prefCategory]
    ])
    const [exercise] = resolveAndFilter([row], prefs, categoriesById, {})
    expect(exercise!.category.key).toBe('back')
    expect(exercise!.overridden.category).toBe(true)
  })

  it('falls back to the catalogue category when the pref points at one that is no longer visible', () => {
    const prefs = new Map([[row.id, prefWithCategory]])
    const categoriesById = new Map([[catalogueCategory.id, catalogueCategory]])
    const [exercise] = resolveAndFilter([row], prefs, categoriesById, {})
    expect(exercise!.category.key).toBe('chest')
    expect(exercise!.overridden.category).toBe(false)
  })

  it('throws when even the catalogue category is missing', () => {
    const categoriesById = new Map<number, ExerciseCategory>()
    expect(() => resolveAndFilter([row], new Map(), categoriesById, {})).toThrow()
  })
})

const pref = (over: Partial<ExercisePrefRow> = {}): ExercisePrefRow => ({
  ...prefWithCategory,
  categoryId: null,
  ...over
})

describe('effectiveLoadStyle', () => {
  it('inherits the catalogue load style and lets the pref override it', () => {
    expect(effectiveLoadStyle(row, null)).toBe('barbell')
    expect(effectiveLoadStyle(row, pref({ loadStyle: 'plain' }))).toBe('plain')
  })

  it('is null under a non-weight tracking type', () => {
    expect(effectiveLoadStyle(row, pref({ trackingType: 'reps' }))).toBeNull()
  })
})

describe('resolveAndFilter plate sizes', () => {
  it('returns a plates override for a barbell exercise and hides it otherwise', () => {
    const categoriesById = new Map([[catalogueCategory.id, catalogueCategory]])
    const barbell = resolveAndFilter([row], new Map([[row.id, pref({ plateSizes: ['55', '45'] })]]), categoriesById, {})
    expect(barbell[0]!.plateSizes).toEqual([55, 45])
    const plain = resolveAndFilter(
      [row],
      new Map([[row.id, pref({ loadStyle: 'plain', plateSizes: ['55', '45'] })]]),
      categoriesById,
      {}
    )
    expect(plain[0]!.plateSizes).toBeNull()
  })
})

describe('resolveAndFilter variation group search', () => {
  const categoriesById = new Map([[catalogueCategory.id, catalogueCategory]])
  const named = (id: number, name: string): ExerciseRow => ({ ...row, id, name })
  const search = (q: string, rows: ExerciseRow[], groups: [number, string][], hidden: number[] = []) =>
    resolveAndFilter(
      rows,
      new Map(hidden.map((id) => [id, pref({ hiddenAt: new Date('2026-01-01') })])),
      categoriesById,
      { q },
      new Map(groups)
    ).map((e) => e.name)

  it('finds a member whose own name lacks the group name', () => {
    const rows = [named(1, 'Knee/Hip Raise On Parallel Bars'), named(2, 'Barbell Squat')]
    expect(search('leg raise', rows, [[1, 'Leg Raise']])).toEqual(['Knee/Hip Raise On Parallel Bars'])
  })

  it('matches terms split between the exercise name and its group', () => {
    const rows = [named(1, 'Dumbbell Row'), named(2, 'Barbell Row')]
    const groups: [number, string][] = [
      [1, 'Back Work'],
      [2, 'Back Work']
    ]
    expect(search('dumbbell back', rows, groups)).toEqual(['Dumbbell Row'])
  })

  it('ranks group members with exercises that start with the query', () => {
    const rows = [named(1, 'Alternating Leg Raise'), named(2, 'Knee/Hip Raise On Parallel Bars')]
    expect(search('leg raise', rows, [[2, 'Leg Raise']])).toEqual([
      'Knee/Hip Raise On Parallel Bars',
      'Alternating Leg Raise'
    ])
  })

  it('still applies the other filters to a group match', () => {
    const rows = [named(1, 'Pullups'), named(2, 'Chin-Up')]
    const groups: [number, string][] = [
      [1, 'Pull-Up'],
      [2, 'Pull-Up']
    ]
    expect(search('pull-up', rows, groups, [1])).toEqual(['Chin-Up'])
  })
})
