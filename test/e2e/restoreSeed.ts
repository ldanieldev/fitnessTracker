import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { sql } from 'drizzle-orm'
import { withAdminDb } from './adminDb'
import { apiFetch, seedCatalogFood, uniquePrefix } from './helpers'
import { shiftDate, todayDate } from '../../shared/utils/nutritionSummary'

export type Row = Record<string, unknown>

export interface AccountExport {
  format: string
  version: number
  exportedAt: string
  range?: unknown
  tables: Record<string, Row[]>
  reference: Record<string, Row[]>
}

interface Created {
  id: number
}

interface RoutineShape extends Created {
  days: Array<Created & { entries: Created[] }>
}

const DAY = '2026-10-04'
export const FITNOTES_CSV = readFileSync(new URL('../fixtures/fitnotes/sample.csv', import.meta.url), 'utf8')
export const MYMACROS_FILE = {
  name: '2026-09-04.txt',
  text: readFileSync(new URL('../fixtures/mymacros/2026-09-04.txt', import.meta.url), 'utf8')
}

async function must<T = Created>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const res = await apiFetch<T>(page, method, path, body)
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(res.json)}`)
  return res.json
}

async function seedBody(page: Page, userId: number) {
  await must(page, 'PUT', `/api/days/${DAY}/note`, { note: 'event day' })
  await must(page, 'PUT', `/api/body/steps/days/${DAY}`, { steps: 8123, partial: true })
  await must(page, 'PUT', '/api/body/steps/target', { dailyTarget: 9000, effectiveFrom: DAY })

  const types = await must<Array<Created & { key: string | null }>>(page, 'GET', '/api/body/types')
  const weightId = types.find((t) => t.key === 'bodyweight')!.id
  await must(page, 'POST', '/api/body/entries', { typeId: weightId, value: 181.5, measuredOn: DAY })
  await must(page, 'PUT', `/api/body/types/${types.find((t) => t.key === 'waist')!.id}/prefs`, { hidden: true })

  const custom = await must(page, 'POST', '/api/body/types', {
    name: 'Neck',
    unit: 'cm',
    precision: 1,
    direction: 'lower'
  })
  await must(page, 'POST', '/api/body/entries', { typeId: custom.id, value: 40.5, measuredOn: DAY })
  await must(page, 'PUT', `/api/body/types/${custom.id}/goal`, { targetValue: 38 })
  await must(page, 'PUT', `/api/body/types/${custom.id}/prefs`, { sortOrder: 3 })

  await withAdminDb((db) =>
    db.execute(sql`insert into app.sleep_sessions (user_id, google_id, day, start_at, end_at, main_sleep,
        minutes_asleep, minutes_awake, minutes_light, minutes_deep, minutes_rem)
      values (${userId}, ${uniquePrefix('sleep')}, ${DAY}, '2026-10-04T04:00:00Z', '2026-10-04T11:00:00Z', true,
        400, 20, 200, 100, 100)`)
  )
}

async function seedNutrition(page: Page) {
  await must(page, 'PUT', '/api/nutrition/nutrients/tracked', { keys: ['protein', 'fat', 'fiber'] })
  const containers = await must<Created[]>(page, 'GET', '/api/nutrition/meal-containers')
  const containerId = containers[0]!.id

  const goal = { name: 'Cut', inputMode: 'grams', isDefault: true }
  const profile = await must(page, 'POST', '/api/nutrition/goal-profiles', {
    ...goal,
    targets: [{ nutrient: 'protein', amount: 150, direction: 'min' }]
  })
  await must(page, 'PUT', `/api/nutrition/goal-profiles/${profile.id}`, {
    ...goal,
    targets: [{ nutrient: 'protein', amount: 160, direction: 'min' }]
  })

  const oats = await must(page, 'POST', '/api/nutrition/foods', {
    name: 'Oats',
    brand: 'Mill',
    servings: [
      { kind: 'weight', label: 'g', quantity: 100, nutrients: { protein: 13, fat: 7, carbohydrate: 60 } },
      { kind: 'named', label: 'cup', quantity: 1, basisGrams: 80 }
    ]
  })
  const oatServing = (await must<{ servings: Created[] }>(page, 'GET', `/api/nutrition/foods/${oats.id}`)).servings[0]!
  const gone = await must(page, 'POST', '/api/nutrition/foods', {
    name: 'Discontinued Bar',
    servings: [{ kind: 'weight', label: 'g', quantity: 100, nutrients: { protein: 20 } }]
  })
  const catalog = (name: string, barcode: string | null = null) =>
    seedCatalogFood(page, {
      name: uniquePrefix(name),
      barcode,
      servings: [
        { kind: 'weight', label: 'g', quantity: 100, basisGrams: 100, nutrients: { protein: 5, fat: 1 } },
        { kind: 'named', label: 'scoop', quantity: 1, basisGrams: 30 }
      ]
    })
  const logged = await catalog('Logged ', `${Date.now()}${Math.floor(Math.random() * 10)}`)
  const snapshotOnly = await catalog('SnapshotOnly ')
  const forkOnly = await catalog('ForkOnly ')

  for (const id of [oats.id, logged.id, forkOnly.id]) await must(page, 'POST', `/api/nutrition/foods/${id}/fork`)
  await must(page, 'PUT', `/api/nutrition/foods/${oats.id}/favorite`)
  await must(page, 'PUT', `/api/nutrition/foods/${logged.id}/favorite`)

  const ingredients = [
    { foodId: oats.id, foodServingId: oatServing.id, quantity: 200, unitLabel: 'g' },
    { foodId: logged.id, quantity: 50, unitLabel: 'g' }
  ]
  const recipe = { name: 'Porridge', servings: 2, servingName: 'Bowls' }
  const created = await must(page, 'POST', '/api/nutrition/recipes', {
    ...recipe,
    ingredients: [...ingredients, { foodId: snapshotOnly.id, quantity: 10, unitLabel: 'g' }]
  })
  await must(page, 'POST', '/api/nutrition/saved-meals', {
    name: 'Morning',
    items: [{ foodId: logged.id, quantity: 150, unitLabel: 'g' }]
  })
  await must(page, 'POST', `/api/nutrition/diary/${DAY}/entries`, [
    { entryType: 'food', containerId, foodId: oats.id, quantity: 100, unitLabel: 'g' },
    { entryType: 'food', containerId, foodId: logged.id, quantity: 100, unitLabel: 'g' },
    { entryType: 'food', containerId, foodId: gone.id, quantity: 100, unitLabel: 'g' },
    { entryType: 'recipe', containerId, recipeId: created.id, quantity: 1, unitLabel: 'Bowls' },
    {
      entryType: 'quick_add',
      containerId,
      description: 'Coffee',
      quantity: 1,
      unitLabel: 'serving',
      nutrients: { protein: 1 }
    }
  ])
  await must(page, 'PUT', `/api/nutrition/recipes/${created.id}`, { ...recipe, ingredients })
  await must(page, 'DELETE', `/api/nutrition/foods/${gone.id}`)
  await must(page, 'PUT', `/api/nutrition/diary/${DAY}/goal`, { profileId: profile.id })
  await must(page, 'PUT', `/api/nutrition/diary/${DAY}/incomplete`, { incomplete: true })
  await must(page, 'PUT', `/api/nutrition/diary/${DAY}/meal-time`, { containerId, time: '08:15' })

  return { snapshotOnlyFood: snapshotOnly.id, forkOnlyFood: forkOnly.id }
}

async function logSession(page: Page, session: Created, exerciseId: number, sets: Array<[number, number]>) {
  const withEntry = await must<{ entries: Created[] }>(page, 'POST', `/api/workouts/sessions/${session.id}/entries`, {
    exerciseId
  })
  const entry = withEntry.entries[withEntry.entries.length - 1]!
  for (const [weight, reps] of sets) {
    await must(page, 'POST', `/api/workouts/entries/${entry.id}/sets`, { weight, reps })
  }
}

async function seedWorkouts(page: Page) {
  const queued = await must<{ jobId: number }>(page, 'POST', '/api/workouts/import/fitnotes', { csv: FITNOTES_CSV })
  await must(page, 'POST', '/api/workouts/_test/run-fitnotes-import', { jobId: queued.jobId })

  const { reference } = await must<AccountExport>(page, 'GET', '/api/export')
  const catalogueId = (name: string) => reference.exercises!.find((e) => e.name === name)!.id as number
  const squatId = catalogueId('Barbell Squat')
  await must(page, 'POST', `/api/workouts/exercises/${catalogueId('Elliptical Trainer')}/fork`)

  const { categories } = await must<{ categories: Array<Created & { key: string | null }> }>(
    page,
    'GET',
    '/api/workouts/reference'
  )
  await must(page, 'PATCH', `/api/workouts/categories/${categories[0]!.id}`, { hidden: true })
  const category = await must(page, 'POST', '/api/workouts/categories', { name: 'Grip', color: 'lime' })
  const curl = await must(page, 'POST', '/api/workouts/exercises', {
    name: 'Own Curl',
    categoryId: category.id,
    trackingType: 'weight_reps'
  })
  const retired = await must(page, 'POST', '/api/workouts/exercises', {
    name: 'Retired Press',
    categoryId: category.id,
    trackingType: 'weight_reps'
  })
  await must(page, 'PUT', `/api/workouts/exercises/${curl.id}/prefs`, { notes: 'elbows in', restSeconds: 45 })
  await must(page, 'PUT', `/api/workouts/exercises/${squatId}/prefs`, { categoryId: category.id, barWeight: 35 })
  await must(page, 'PUT', `/api/workouts/exercises/${curl.id}/goal`, { metric: 'max_weight', targetValue: 90 })
  await must(page, 'POST', '/api/workouts/variations', { name: 'Curls', exerciseIds: [curl.id, squatId] })

  const finished = await must(page, 'POST', '/api/workouts/sessions', { performedOn: DAY, name: 'Heavy day' })
  await logSession(page, finished, curl.id, [[40, 10], [50, 6]])
  await logSession(page, finished, squatId, [[225, 5]])
  await logSession(page, finished, retired.id, [[60, 8]])
  await must(page, 'PATCH', `/api/workouts/sessions/${finished.id}`, { finish: true })
  await must(page, 'DELETE', `/api/workouts/exercises/${retired.id}`)

  const today = todayDate()
  const spare = await must<RoutineShape>(page, 'POST', '/api/workouts/routines', { name: 'Spare' })
  const spareDays = await must<RoutineShape>(page, 'POST', `/api/workouts/routines/${spare.id}/days`, { name: 'Lone' })
  await must(page, 'POST', `/api/workouts/routines/${spare.id}/days`, { name: 'Lone Two' })
  await must(page, 'PATCH', `/api/workouts/routines/${spare.id}`, { nextDayId: spareDays.days[0]!.id })

  const routine = await must<RoutineShape>(page, 'POST', '/api/workouts/routines', { name: 'Split' })
  await must(page, 'POST', `/api/workouts/routines/${routine.id}/days`, { name: 'Upper' })
  const days = await must<RoutineShape>(page, 'POST', `/api/workouts/routines/${routine.id}/days`, { name: 'Lower' })
  const [upper, lower] = days.days
  await must(page, 'POST', `/api/workouts/routine-days/${upper!.id}/entries`, { exerciseId: curl.id })
  await must(page, 'POST', `/api/workouts/routine-days/${lower!.id}/entries`, { exerciseId: squatId })

  const program = await must(page, 'POST', '/api/workouts/programs', { name: 'Block' })
  await must(page, 'POST', `/api/workouts/programs/${program.id}/phases`, {
    name: 'Base',
    weeks: 4,
    routineId: routine.id
  })
  await must(page, 'POST', `/api/workouts/programs/${program.id}/phases`, {
    name: 'Peak',
    weeks: 2,
    routineId: spare.id,
    deload: true
  })
  await must(page, 'POST', `/api/workouts/programs/${program.id}/enroll`, { when: 'now', today })

  await must(page, 'POST', `/api/workouts/routines/${routine.id}/skip`, { date: shiftDate(today, -1) })
  const open = await must(page, 'POST', '/api/workouts/sessions', { performedOn: today, routineDayId: lower!.id })
  return { curlId: curl.id, squatId, openSessionId: open.id }
}

/** Fills every table in the export for the signed-in user, through the API wherever one exists. */
export async function seedAccount(page: Page) {
  const userId = (await must<{ user: Created }>(page, 'GET', '/api/_auth/session')).user.id
  await must(page, 'PUT', `/api/users/${userId}`, {
    name: uniquePrefix('Seeded '),
    age: 41,
    sex: 'f',
    heightIn: 65.5,
    weekStart: 0,
    defaultRestSeconds: 75,
    plateSizes: [25, 10, 2.5],
    oneRepMaxRepCap: 8,
    workoutsPerWeek: 4,
    showBody: false
  })
  await seedBody(page, userId)
  const nutrition = await seedNutrition(page)
  const workouts = await seedWorkouts(page)
  return { userId, ...nutrition, ...workouts }
}

export type SeededAccount = Awaited<ReturnType<typeof seedAccount>>

/** Gives the signed-in user the singletons a file also holds, so a restore onto them meets the unique indexes. */
export async function seedRivalSingletons(page: Page) {
  await must(page, 'POST', '/api/nutrition/goal-profiles', {
    name: 'Rival',
    inputMode: 'grams',
    isDefault: true,
    targets: [{ nutrient: 'protein', amount: 100, direction: 'min' }]
  })
  const routine = await must<RoutineShape>(page, 'POST', '/api/workouts/routines', { name: 'Rival Routine' })
  await must(page, 'POST', `/api/workouts/routines/${routine.id}/days`, { name: 'Rival Day' })
  const program = await must(page, 'POST', '/api/workouts/programs', { name: 'Rival Block' })
  await must(page, 'POST', `/api/workouts/programs/${program.id}/phases`, {
    name: 'Only',
    weeks: 4,
    routineId: routine.id
  })
  const today = todayDate()
  await must(page, 'POST', `/api/workouts/programs/${program.id}/enroll`, { when: 'now', today })
  await must(page, 'POST', '/api/workouts/sessions', { performedOn: today, name: 'Rival open' })
}

export async function seedMyMacrosImport(page: Page) {
  const queued = await must<{ jobId: number }>(page, 'POST', '/api/nutrition/_test/import-job', {
    files: [MYMACROS_FILE]
  })
  await must(page, 'POST', '/api/nutrition/_test/run-import', { jobId: queued.jobId })
}

// Written out rather than imported from RESTORE_TABLES, so a wrong entry there can't also blind this check.
const REFS: Record<string, Record<string, string>> = {
  measurement_type_prefs: { typeId: 'measurement_types' },
  measurements: { typeId: 'measurement_types' },
  measurement_goals: { typeId: 'measurement_types' },
  goal_profile_targets: { profileId: 'goal_profiles', nutrientId: 'nutrients' },
  goal_target_history: { profileId: 'goal_profiles' },
  user_tracked_nutrients: { nutrientId: 'nutrients' },
  foods: { sourceId: 'food_sources', forkedFromFoodId: 'foods' },
  food_servings: { foodId: 'foods' },
  food_nutrients: { foodServingId: 'food_servings', nutrientId: 'nutrients' },
  food_favorites: { foodId: 'foods' },
  food_usage_stats: { foodId: 'foods' },
  recipe_ingredients: { recipeId: 'recipes', foodId: 'foods', foodServingId: 'food_servings' },
  saved_meal_items: { savedMealId: 'saved_meals', foodId: 'foods', foodServingId: 'food_servings' },
  diary_days: { goalProfileId: 'goal_profiles' },
  diary_day_targets: { dayId: 'diary_days', nutrientId: 'nutrients' },
  diary_meal_times: { dayId: 'diary_days', containerId: 'meal_containers' },
  diary_entries: {
    dayId: 'diary_days',
    containerId: 'meal_containers',
    foodId: 'foods',
    foodServingId: 'food_servings',
    recipeId: 'recipes'
  },
  diary_entry_nutrients: { entryId: 'diary_entries', nutrientId: 'nutrients' },
  exercise_category_prefs: { categoryId: 'exercise_categories' },
  exercises: { categoryId: 'exercise_categories' },
  exercise_muscles: { exerciseId: 'exercises', muscleId: 'muscles' },
  exercise_equipment: { exerciseId: 'exercises', equipmentId: 'equipment' },
  exercise_prefs: { exerciseId: 'exercises', categoryId: 'exercise_categories' },
  exercise_variation_members: { groupId: 'exercise_variation_groups', exerciseId: 'exercises' },
  workout_exercise_goals: { exerciseId: 'exercises' },
  routines: { nextDayId: 'workout_templates' },
  workout_templates: { routineId: 'routines' },
  workout_template_entries: { templateId: 'workout_templates', exerciseId: 'exercises' },
  routine_day_skips: { routineId: 'routines', dayId: 'workout_templates' },
  program_phases: { programId: 'programs', routineId: 'routines' },
  user_program_enrollments: { programId: 'programs', currentPhaseId: 'program_phases' },
  workout_sessions: {
    routineDayId: 'workout_templates',
    enrollmentId: 'user_program_enrollments',
    programPhaseId: 'program_phases'
  },
  workout_entries: { sessionId: 'workout_sessions', exerciseId: 'exercises' },
  workout_sets: { entryId: 'workout_entries' }
}

type Key = (table: string, id: unknown) => string

const NATURAL_KEYS: Record<string, (row: Row, key: Key) => unknown> = {
  nutrients: (r) => r.key,
  food_sources: (r) => r.key,
  muscles: (r) => r.key,
  equipment: (r) => r.key,
  measurement_types: (r) => r.key ?? `own ${r.name}`,
  exercise_categories: (r) => r.key ?? `own ${r.name}`,
  meal_containers: (r) => r.name,
  goal_profiles: (r) => r.name,
  recipes: (r) => r.name,
  saved_meals: (r) => r.name,
  routines: (r) => r.name,
  programs: (r) => r.name,
  exercise_variation_groups: (r) => r.name,
  diary_days: (r) => r.date,
  // A fork keeps its parent's name, and the catalogue and an account can each hold the same exercise name.
  foods: (r) => `${r.name}|${r.createdAt}`,
  exercises: (r) => r.externalId ?? `own ${r.name}`,
  food_servings: (r, key) => `${key('foods', r.foodId)}|${r.label}|${r.createdAt}`,
  workout_templates: (r, key) => `${key('routines', r.routineId)}|${r.name}`,
  program_phases: (r, key) => `${key('programs', r.programId)}|${r.sortOrder}`,
  user_program_enrollments: (r, key) => `${key('programs', r.programId)}|${r.anchorDate}`,
  workout_sessions: (r) => `${r.performedOn}|${r.startedAt}`,
  workout_entries: (r, key) => `${key('workout_sessions', r.sessionId)}|${r.sortOrder}`,
  diary_entries: (r, key) =>
    `${key('diary_days', r.dayId)}|${key('meal_containers', r.containerId)}|${r.sortOrder}|${r.createdAt}`
}

/** The fields a restore keeps from the signed-in account rather than the file, so they can't match the source. */
const USER_KEPT_FIELDS = ['id', 'email', 'isAdmin', 'isActive', 'avatarUrl', 'createdAt', 'updatedAt']

const OWNER_FIELDS = ['userId', 'createdByUserId']
const MOVED_REFERENCE_TABLES = ['foods', 'food_servings', 'food_nutrients']

function without(row: Row, fields: string[]): Row {
  return Object.fromEntries(Object.entries(row).filter(([field]) => !fields.includes(field)))
}

function sorted(rows: Row[]): Row[] {
  return rows
    .map((row) => [JSON.stringify(row), row] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, row]) => row)
}

function byId(rows: Row[] | undefined): Row[] {
  return [...(rows ?? [])].sort((a, b) => (a.id as number) - (b.id as number))
}

/**
 * Reduces an export to what a faithful restore must preserve, so two exports can be compared with `toEqual`.
 *
 * Removed or rewritten, each because a restore changes it by design:
 * - `id` and owner columns: every row gets a new id and owner. References become the target's natural key, so links
 *   are still compared.
 * - `users` fields in `USER_KEPT_FIELDS`, and `auth_providers`: these stay with the signed-in account.
 * - `exportedAt`: the time of the export, not account data.
 * - Shared foods, their servings and nutrients move from `reference` to `tables`, with `externalId` and `barcode` null.
 * - `diary_entries.importKey`: always null after a restore, since its unique index is global.
 * - `foods.forkedFromFoodId` pointing at a food outside the file: becomes null.
 *
 * Everything else is compared as it is, including `createdAt`, `updatedAt` and soft deletes. Callers assert the cases
 * above directly, so a rewrite here can't hide a change.
 */
export function normalize(file: AccountExport) {
  const sharedFoods = (file.reference.foods ?? []).map((food) => ({ ...food, externalId: null, barcode: null }))
  const tables: Record<string, Row[]> = {
    ...file.tables,
    foods: [...file.tables.foods!, ...sharedFoods],
    food_servings: [...file.tables.food_servings!, ...(file.reference.food_servings ?? [])],
    food_nutrients: [...file.tables.food_nutrients!, ...(file.reference.food_nutrients ?? [])]
  }

  const rowsById = new Map<string, Map<unknown, Row>>()
  for (const source of [file.reference, tables]) {
    for (const [name, rows] of Object.entries(source)) {
      const known = rowsById.get(name) ?? new Map<unknown, Row>()
      for (const row of rows) known.set(row.id, row)
      rowsById.set(name, known)
    }
  }
  const key: Key = (table, id) => {
    if (id === null || id === undefined) return 'null'
    const row = rowsById.get(table)?.get(id)
    if (!row) throw new Error(`${table} row ${id} is not in the export`)
    return String(NATURAL_KEYS[table]!(row, key))
  }

  const normalRow = (name: string, row: Row): Row => {
    const out = without(row, ['id', ...OWNER_FIELDS])
    for (const [column, target] of Object.entries(REFS[name] ?? {})) {
      if (!(column in out)) continue
      const outsideFile = column === 'forkedFromFoodId' && !rowsById.get('foods')!.has(out[column])
      out[column] = outsideFile ? null : key(target, out[column])
    }
    if (name === 'diary_entries') {
      out.importKey = null
      if (Array.isArray(out.ingredientSnapshot)) {
        out.ingredientSnapshot = (out.ingredientSnapshot as Row[]).map((item) => ({
          ...item,
          foodId: key('foods', item.foodId)
        }))
      }
    }
    return out
  }

  const user = without(file.tables.users![0]!, USER_KEPT_FIELDS)

  const normalTables: Record<string, Row[]> = {}
  for (const [name, rows] of Object.entries(tables)) {
    if (name === 'users' || name === 'auth_providers') continue
    normalTables[name] = sorted(rows.map((row) => normalRow(name, row)))
  }

  const reference = Object.fromEntries(
    Object.entries(file.reference)
      .filter(([name]) => !MOVED_REFERENCE_TABLES.includes(name))
      .map(([name, rows]) => [name, name.startsWith('exercise_') ? sorted(rows) : byId(rows)])
  )
  return { format: file.format, version: file.version, user, tables: normalTables, reference }
}

/** Foods whose fork parent the file doesn't carry, which a restore leaves unlinked. */
export function forksOutsideFile(file: AccountExport): number[] {
  const known = new Set([...file.tables.foods!, ...(file.reference.foods ?? [])].map((food) => food.id))
  return file.tables.foods!.flatMap((food) =>
    food.forkedFromFoodId !== null && !known.has(food.forkedFromFoodId) ? [food.forkedFromFoodId as number] : []
  )
}
