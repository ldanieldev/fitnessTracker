import { expect, test } from '@nuxt/test-utils/playwright'
import { apiFetch, makeUser, rebuildSearchIndex, registerViaApi, uniquePrefix } from '../helpers'

test('creates, edits, and repairs a recipe on the phone', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  await registerViaApi(page, makeUser())
  const p = uniquePrefix()

  await apiFetch(page, 'POST', '/api/nutrition/foods', {
    name: `${p} Oats`,
    servings: [{ kind: 'weight', label: 'g', quantity: 100, nutrients: { protein: 13, carbohydrate: 82 } }]
  })
  const milk = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/foods', {
    name: `${p} Milk`,
    servings: [{ kind: 'named', label: 'cup', quantity: 1, nutrients: { protein: 8, carbohydrate: 22 } }]
  })
  await rebuildSearchIndex(page)

  await goto('/nutrition/recipes/new', { waitUntil: 'hydration' })
  await page.locator('[data-test="recipe-name"]').fill(`${p} Porridge`)
  await page.locator('[data-test="recipe-servings"]').fill('2')
  await page.locator('[data-test="recipe-serving-name"]').fill('bowl')

  await page.locator('[data-test="add-ingredients"]').click()
  await page.locator('[data-test="food-search-input"]').fill(p)
  for (const name of [`${p} Oats`, `${p} Milk`]) {
    await page.locator('[data-test="food-hit"]', { hasText: name }).locator('[data-test="food-hit-checkbox"]').click()
  }
  const oatsHit = page.locator('[data-test="food-hit"]', { hasText: `${p} Oats` })
  const oatsAmount = oatsHit.locator('input[inputmode="decimal"]')
  await oatsAmount.fill('100')
  await page.locator('[data-test="picker-confirm"]').click()

  await expect(page.locator('[data-test="ingredient-row"]')).toHaveCount(2)
  await expect(page.locator('[data-test="total-energy"]')).toContainText('500')
  await expect(page.locator('[data-test="per-serving-energy"]')).toContainText('250')

  await page.locator('[data-test="recipe-save"]').click()
  await expect(page).toHaveURL(/\/nutrition\/recipes$/)
  const recipes = await apiFetch<Array<{ id: number; name: string }>>(page, 'GET', '/api/nutrition/recipes')
  const recipeId = recipes.json.find((r) => r.name === `${p} Porridge`)!.id

  await page.locator('[data-test="recipe-row"]', { hasText: `${p} Porridge` }).click()
  await expect(page).toHaveURL(new RegExp(`/nutrition/recipes/${recipeId}$`))

  await page.locator('[data-test="ingredient-row"]', { hasText: `${p} Milk` }).click()
  const milkAmount = page.getByRole('dialog').locator('input[inputmode="decimal"]')
  await milkAmount.fill('2')
  await page.locator('[data-test="ingredient-done"]').click()
  await expect(page.locator('[data-test="total-energy"]')).toContainText('620')
  await expect(page.locator('[data-test="donut-protein"]')).toContainText('14.5')
  await page.locator('[data-test="recipe-save"]').click()
  await expect(page).toHaveURL(/\/nutrition\/recipes$/)
  await expect
    .poll(async () => {
      const r = await apiFetch<{ ingredients: Array<{ quantity: number }> }>(
        page,
        'GET',
        `/api/nutrition/recipes/${recipeId}`
      )
      return r.json.ingredients.map((i) => i.quantity)
    })
    .toEqual([100, 2])

  await apiFetch(page, 'DELETE', `/api/nutrition/foods/${milk.json.id}`)
  await goto(`/nutrition/recipes/${recipeId}`, { waitUntil: 'hydration' })
  await expect(page.locator('[data-test="ingredient-broken"]')).toHaveCount(1)
  await expect(page.locator('[data-test="recipe-save"]')).toBeDisabled()
  await page.locator('[data-test="ingredient-row"]', { hasText: `${p} Milk` }).click()
  await page.locator('[data-test="ingredient-remove"]').click()
  await expect(page.locator('[data-test="recipe-save"]')).toBeEnabled()
  await page.locator('[data-test="recipe-save"]').click()
  await expect(page).toHaveURL(/\/nutrition\/recipes$/)
  await expect(page.locator('[data-test="recipe-row"]', { hasText: `${p} Porridge` })).toContainText('190')
})

test('creates a new food from the ingredient picker without losing the unsaved recipe', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  await registerViaApi(page, makeUser())
  const p = uniquePrefix()

  await goto('/nutrition/recipes/new', { waitUntil: 'hydration' })
  await page.locator('[data-test="recipe-name"]').fill(`${p} Chili`)
  await page.locator('[data-test="add-ingredients"]').click()
  await page.locator('[data-test="picker-new-food"]').click()

  await page.locator('[data-test="food-name"]').fill(`${p} Beans`)
  await page.locator('[data-test="serving-label"]').fill('can')
  await page.locator('[data-test="serving-protein"]').fill('20')
  await page.locator('[data-test="serving-carbohydrate"]').fill('50')
  await page.locator('[data-test="serving-fat"]').fill('2')
  await page.locator('[data-test="food-submit"]').click()

  const picked = page.locator('[data-test="food-hit"]').filter({ has: page.locator('input[inputmode="decimal"]') })
  await expect(picked).toHaveCount(1)
  await expect(picked).toContainText(`${p} Beans`)
  await page.locator('[data-test="picker-confirm"]').click()

  await expect(page.locator('[data-test="recipe-name"]')).toHaveValue(`${p} Chili`)
  await expect(page.locator('[data-test="total-energy"]')).toContainText('298')
})

test('views a food from the ingredient picker and an ingredient without leaving the recipe', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  await registerViaApi(page, makeUser())
  const p = uniquePrefix()
  await apiFetch(page, 'POST', '/api/nutrition/foods', {
    name: `${p} Beans`,
    servings: [{ kind: 'named', label: 'can', quantity: 1, nutrients: { protein: 20, carbohydrate: 50, fiber: 15 } }]
  })
  await rebuildSearchIndex(page)

  await goto('/nutrition/recipes/new', { waitUntil: 'hydration' })
  await page.locator('[data-test="recipe-name"]').fill(`${p} Chili`)
  await page.locator('[data-test="add-ingredients"]').click()
  await page.locator('[data-test="food-search-input"]').fill(p)
  const hit = page.locator('[data-test="food-hit"]', { hasText: `${p} Beans` })
  await hit.getByRole('button', { name: 'Food actions' }).click()
  await page.getByRole('menuitem', { name: 'View food' }).click()
  await expect(page.locator('[data-test="food-info-serving"]')).toContainText('1 can')
  await expect(page.locator('[data-test="food-info-serving"]')).toContainText('Fib 15')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-test="food-info"]')).toHaveCount(0)
  await expect(page).toHaveURL(/\/nutrition\/recipes\/new$/)

  await hit.locator('[data-test="food-hit-checkbox"]').click()
  await page.locator('[data-test="picker-confirm"]').click()
  await page.locator('[data-test="ingredient-row"]').click()
  await page.locator('[data-test="ingredient-info"]').click()
  await expect(page.locator('[data-test="food-info-serving"]')).toContainText('1 can')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-test="ingredient-done"]')).toBeVisible()
  await expect(page.locator('[data-test="recipe-name"]')).toHaveValue(`${p} Chili`)
})

function gtin13(body12: string) {
  const sum = [...body12].reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 3 : 1), 0)
  return body12 + String((10 - (sum % 10)) % 10)
}

test('scans a barcode in the ingredient picker: a known food is picked, an unknown one opens New food', async ({
  page,
  goto
}) => {
  await goto('/', { waitUntil: 'hydration' })
  await registerViaApi(page, makeUser())
  const p = uniquePrefix()
  const barcode = gtin13(`29${String(Date.now()).slice(-10)}`)
  await apiFetch(page, 'POST', '/api/nutrition/foods', {
    name: `${p} Scanned Rice`,
    barcode,
    servings: [{ kind: 'weight', label: 'g', quantity: 100, nutrients: { carbohydrate: 28 } }]
  })

  await goto('/nutrition/recipes/new', { waitUntil: 'hydration' })
  await page.locator('[data-test="add-ingredients"]').click()
  await page.locator('[data-test="scan-button"]').click()
  await page.locator('[data-test="scan-manual-input"]').fill(barcode)
  await page.locator('[data-test="scan-manual-submit"]').click()
  const picked = page.locator('[data-test="food-hit"]').filter({ has: page.locator('input[inputmode="decimal"]') })
  await expect(picked).toHaveCount(1)
  await expect(picked).toContainText(`${p} Scanned Rice`)

  await page.locator('[data-test="scan-button"]').click()
  await page.locator('[data-test="scan-manual-input"]').fill('0000000000000')
  await page.locator('[data-test="scan-manual-submit"]').click()
  await expect(page.locator('input[data-test="food-barcode"]')).toHaveValue('0000000000000')
})
