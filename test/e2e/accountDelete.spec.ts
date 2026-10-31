import { expect, test } from '@nuxt/test-utils/playwright'
import { Client } from 'pg'
import { apiFetch, makeUser, registerViaApi, uniquePrefix } from './helpers'

// Account deletion cascades from users; foods/recipes cascade too but entry/item references to them are NO ACTION,
// so a user who ever logged their own food used to trip the constraint inside the cascade and never get deleted.
test('deleting an account removes every logged own food, recipe, saved meal, and body reading', async ({
  page,
  goto
}) => {
  await goto('/', { waitUntil: 'hydration' })
  const { email } = await registerViaApi(page, makeUser())
  const session = await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')
  const userId = session.json.user.id
  const containers = await apiFetch<Array<{ id: number }>>(page, 'GET', '/api/nutrition/meal-containers')
  const containerId = containers.json[0]!.id

  const food = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/foods', {
    name: 'Own Oats',
    servings: [{ kind: 'weight', label: 'g', quantity: 100, nutrients: { protein: 12 } }]
  })
  const foodId = food.json.id
  const servingId = (await apiFetch<{ servings: Array<{ id: number }> }>(page, 'GET', `/api/nutrition/foods/${foodId}`))
    .json.servings[0]!.id

  const recipe = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/recipes', {
    name: 'Oat Bowl',
    servings: 2,
    servingName: 'Bowls',
    ingredients: [{ foodId, foodServingId: servingId, quantity: 200, unitLabel: 'g' }]
  })
  const savedMeal = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/saved-meals', {
    name: 'Oat Morning',
    items: [{ foodId, foodServingId: servingId, quantity: 100, unitLabel: 'g' }]
  })
  expect(recipe.ok && savedMeal.ok).toBe(true)

  const entries = await apiFetch(page, 'POST', '/api/nutrition/diary/2026-09-01/entries', [
    { entryType: 'food', containerId, foodId, quantity: 100, unitLabel: 'g' },
    { entryType: 'recipe', containerId, recipeId: recipe.json.id, quantity: 1, unitLabel: 'Bowls' }
  ])
  expect(entries.ok).toBe(true)

  const type = await apiFetch<{ id: number }>(page, 'POST', '/api/body/types', {
    name: 'Waist',
    unit: 'in',
    precision: 1,
    direction: 'lower'
  })
  const reading = await apiFetch(page, 'POST', '/api/body/entries', {
    typeId: type.json.id,
    value: 44.2,
    measuredOn: '2026-09-01'
  })
  expect(type.ok && reading.ok).toBe(true)

  const del = await apiFetch(page, 'DELETE', `/api/users/${userId}`, { confirmEmail: email })
  expect(del.status).toBe(200)

  await goto('/nutrition/diary/today', { waitUntil: 'hydration' })
  await expect(page).toHaveURL(/\/auth\/login/)
})

// workout_template_entries.exercise_id is RESTRICT, so a routine day using an own custom exercise blocked deletion.
test('deleting an account removes routines that use its own custom exercises', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  const { email } = await registerViaApi(page, makeUser())
  const userId = (await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')).json.user.id

  type Reference = { categories: { id: number; key: string }[] }
  const reference = await apiFetch<Reference>(page, 'GET', '/api/workouts/reference')
  const exercise = await apiFetch<{ id: number }>(page, 'POST', '/api/workouts/exercises', {
    name: uniquePrefix('Own Lift '),
    categoryId: reference.json.categories.find((c) => c.key === 'core')!.id,
    trackingType: 'weight_reps'
  })
  const routine = await apiFetch<{ id: number }>(page, 'POST', '/api/workouts/routines', { name: 'Own Routine' })
  const daysUrl = `/api/workouts/routines/${routine.json.id}/days`
  const withDay = await apiFetch<{ days: { id: number }[] }>(page, 'POST', daysUrl, { name: 'Day A' })
  const entry = await apiFetch(page, 'POST', `/api/workouts/routine-days/${withDay.json.days[0]!.id}/entries`, {
    exerciseId: exercise.json.id
  })
  expect(exercise.ok && entry.ok).toBe(true)

  expect((await apiFetch(page, 'DELETE', `/api/users/${userId}`, { confirmEmail: email })).status).toBe(200)
})

test('deleting an account needs the account email typed to confirm', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  const { email } = await registerViaApi(page, makeUser())
  const userId = (await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')).json.user.id

  expect((await apiFetch(page, 'DELETE', `/api/users/${userId}`)).status).toBe(400)
  expect((await apiFetch(page, 'DELETE', `/api/users/${userId}`, { confirmEmail: 'x@example.com' })).status).toBe(400)
  expect((await apiFetch(page, 'GET', `/api/users/${userId}`)).status).toBe(200)

  await goto('/settings/security', { waitUntil: 'hydration' })
  await page.locator('[data-test="account-delete"]').click()
  const confirm = page.locator('[data-test="account-delete-confirm"]')
  await expect(confirm).toBeDisabled()
  await page.locator('[data-test="account-delete-email"]').fill(` ${email.toUpperCase()} `)
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(page).toHaveURL(/\/auth\/login/)
})

test('deleting an account queues search deletes for its own foods and exercises', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  const { email } = await registerViaApi(page, makeUser())
  const userId = (await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')).json.user.id
  const food = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/foods', {
    name: uniquePrefix('Own Food '),
    servings: [{ kind: 'weight', label: 'g', quantity: 100, nutrients: { protein: 1 } }]
  })
  const reference = await apiFetch<{ categories: { id: number }[] }>(page, 'GET', '/api/workouts/reference')
  const exercise = await apiFetch<{ id: number }>(page, 'POST', '/api/workouts/exercises', {
    name: uniquePrefix('Own Lift '),
    categoryId: reference.json.categories[0]!.id,
    trackingType: 'weight_reps'
  })

  expect((await apiFetch(page, 'DELETE', `/api/users/${userId}`, { confirmEmail: email })).status).toBe(200)
  const db = new Client({ connectionString: process.env.DATABASE_URL })
  await db.connect()
  try {
    const queued = await db.query(
      `select entity, entity_id from app.search_outbox where op = 'delete'
        and ((entity = 'food' and entity_id = $1) or (entity = 'exercise' and entity_id = $2)) order by entity`,
      [food.json.id, exercise.json.id]
    )
    expect(queued.rows).toEqual([
      { entity: 'exercise', entity_id: exercise.json.id },
      { entity: 'food', entity_id: food.json.id }
    ])
  } finally {
    await db.end()
  }
})

test('the data wipe alone leaves no rows for the user across domains and keeps the account', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  const { email } = await registerViaApi(page, makeUser())
  const userId = (await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')).json.user.id
  const containerId = (await apiFetch<Array<{ id: number }>>(page, 'GET', '/api/nutrition/meal-containers')).json[0]!.id

  const food = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/foods', {
    name: uniquePrefix('Wipe Food '),
    servings: [{ kind: 'weight', label: 'g', quantity: 100, nutrients: { protein: 5 } }]
  })
  const foodUrl = `/api/nutrition/foods/${food.json.id}`
  const detail = await apiFetch<{ servings: Array<{ id: number }> }>(page, 'GET', foodUrl)
  const servingId = detail.json.servings[0]!.id
  const ingredient = { foodId: food.json.id, foodServingId: servingId, quantity: 100, unitLabel: 'g' }
  await apiFetch(page, 'POST', '/api/nutrition/recipes', {
    name: 'Wipe Bowl',
    servings: 1,
    servingName: 'Bowl',
    ingredients: [ingredient]
  })
  await apiFetch(page, 'POST', '/api/nutrition/saved-meals', { name: 'Wipe Meal', items: [ingredient] })
  await apiFetch(page, 'POST', '/api/nutrition/diary/2026-09-01/entries', [
    { entryType: 'food', containerId, foodId: food.json.id, quantity: 100, unitLabel: 'g' }
  ])

  const type = await apiFetch<{ id: number }>(page, 'POST', '/api/body/types', {
    name: 'Wipe Waist',
    unit: 'in',
    precision: 1,
    direction: 'lower'
  })
  await apiFetch(page, 'POST', '/api/body/entries', { typeId: type.json.id, value: 40, measuredOn: '2026-09-01' })

  const reference = await apiFetch<{ categories: { id: number }[] }>(page, 'GET', '/api/workouts/reference')
  const exercise = await apiFetch<{ id: number }>(page, 'POST', '/api/workouts/exercises', {
    name: uniquePrefix('Wipe Lift '),
    categoryId: reference.json.categories[0]!.id,
    trackingType: 'weight_reps'
  })
  const routine = await apiFetch<{ id: number }>(page, 'POST', '/api/workouts/routines', { name: 'Wipe Routine' })
  const daysUrl = `/api/workouts/routines/${routine.json.id}/days`
  const withDay = await apiFetch<{ days: { id: number }[] }>(page, 'POST', daysUrl, { name: 'Day A' })
  await apiFetch(page, 'POST', `/api/workouts/routine-days/${withDay.json.days[0]!.id}/entries`, {
    exerciseId: exercise.json.id
  })
  const session = await apiFetch<{ id: number }>(page, 'POST', '/api/workouts/sessions', { performedOn: '2026-09-01' })
  const logged = await apiFetch<{ entries: { id: number }[] }>(
    page,
    'POST',
    `/api/workouts/sessions/${session.json.id}/entries`,
    { exerciseId: exercise.json.id }
  )
  const set = await apiFetch(page, 'POST', `/api/workouts/entries/${logged.json.entries[0]!.id}/sets`, {
    weight: 50,
    reps: 8
  })
  expect(set.ok).toBe(true)

  const db = new Client({ connectionString: process.env.DATABASE_URL })
  await db.connect()
  try {
    const ownerColumns = await db.query<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns
        where table_schema = 'app' and column_name in ('user_id', 'created_by_user_id')
          and table_name not in ('access_tokens', 'auth_providers', 'google_health_connections', 'import_jobs')`
    )
    const countRows = async () => {
      let total = 0
      for (const { table_name: table, column_name: column } of ownerColumns.rows) {
        const result = await db.query(`select count(*)::int as n from app."${table}" where "${column}" = $1`, [userId])
        total += result.rows[0].n
      }
      return total
    }
    expect(await countRows()).toBeGreaterThan(10)

    expect((await apiFetch(page, 'POST', '/api/nutrition/_test/wipe-user-data')).status).toBe(200)

    expect(await countRows()).toBe(0)
    const left = await db.query('select email from app.users where id = $1', [userId])
    expect(left.rows).toEqual([{ email }])
  } finally {
    await db.end()
  }
})
