import { expect, test } from '@nuxt/test-utils/playwright'
import { apiFetch, makeUser, registerViaApi } from './helpers'
import { todayDate } from '../../shared/utils/nutritionSummary'

// Not the real Nutella barcode (3017624010701) in the dev DB, so the OFF import lookup always hits the stub.
const STUB_BARCODE = '4017624010700'
const STUB_BARCODE_2 = '4017624010717'

test.describe('external food search, barcode lookup and import', () => {
  test.skip(!process.env.NUXT_OFF_USER_AGENT, 'OFF not configured')

  test('imports a barcode hit from OFF as the user\'s own editable food, once', async ({
    page,
    goto
  }) => {
    await goto('/', { waitUntil: 'hydration' })
    await registerViaApi(page, makeUser())

    // Older runs left this barcode as a catalogue row in the persistent dev DB, so accept a local hit as well as OFF.
    const found = await apiFetch<{ found: string; foodId?: number; external?: { source: string; externalId: string } }>(
      page,
      'GET',
      `/api/nutrition/foods/barcode/${STUB_BARCODE}`
    )
    expect(found.status).toBe(200)
    expect(['off', 'local']).toContain(found.json.found)
    if (found.json.found === 'off') expect(found.json.external?.source).toBe('off')
    else expect(typeof found.json.foodId).toBe('number')

    const imported = await apiFetch<{ id: number; needsNutrition: boolean; owned: boolean }>(
      page,
      'POST',
      '/api/nutrition/foods/import',
      { source: 'off', externalId: STUB_BARCODE }
    )
    expect(imported.status).toBe(200)
    expect(imported.json.needsNutrition).toBe(false)
    expect(imported.json.owned).toBe(true)
    const { id } = imported.json

    const read = await apiFetch<{
      servings: Array<{ kind: string; label: string; basisGrams: string | null; nutrients: Record<string, number> }>
    }>(page, 'GET', `/api/nutrition/foods/${id}`)
    const weight = read.json.servings.find((s) => s.kind === 'weight' && s.label === 'g')!
    expect(weight).toBeTruthy()
    expect(Object.values(weight.nutrients).some((v) => Math.abs(v - 533.3) < 0.01)).toBe(true)

    const reimported = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/foods/import', {
      source: 'off',
      externalId: STUB_BARCODE
    })
    expect(reimported.status).toBe(200)
    expect(reimported.json.id).toBe(id)

    const localAfterImport = await apiFetch<{ found: string; foodId: number }>(
      page,
      'GET',
      `/api/nutrition/foods/barcode/${STUB_BARCODE}`
    )
    expect(localAfterImport.json.found).toBe('local')
    expect(localAfterImport.json.foodId).toBe(id)

    const edit = await apiFetch(page, 'PUT', `/api/nutrition/foods/${id}`, { name: 'Stub Spread' })
    expect(edit.status).toBe(200)
    const again = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/foods/import', {
      source: 'off',
      externalId: STUB_BARCODE
    })
    expect(again.json.id).toBe(id)
  })

  test('skips the user\'s own food for an external-only barcode lookup', async ({ page, goto }) => {
    await goto('/', { waitUntil: 'hydration' })
    await registerViaApi(page, makeUser())
    const own = await apiFetch<{ id: number }>(page, 'POST', '/api/nutrition/foods', {
      name: 'Own Cheerios',
      barcode: STUB_BARCODE_2,
      servings: [{ kind: 'weight', label: 'g', quantity: 100, nutrients: { carbohydrate: 95 } }]
    })

    const local = await apiFetch<{ found: string; foodId: number }>(
      page,
      'GET',
      `/api/nutrition/foods/barcode/${STUB_BARCODE_2}`
    )
    expect(local.json).toEqual({ found: 'local', foodId: own.json.id })

    const external = await apiFetch<{ found: string; external: { name: string } }>(
      page,
      'GET',
      `/api/nutrition/foods/barcode/${STUB_BARCODE_2}?external=1`
    )
    expect(external.json.found).toBe('off')
    expect(external.json.external.name).toBe('Stub Cheerios')
  })

  test('404s a made-up barcode with the barcode in the body', async ({ page, goto }) => {
    await goto('/', { waitUntil: 'hydration' })
    await registerViaApi(page, makeUser())

    const res = await apiFetch<{ data?: { barcode: string }; barcode?: string }>(
      page,
      'GET',
      '/api/nutrition/foods/barcode/0000000000000'
    )
    expect(res.status).toBe(404)
    const barcode = res.json.data?.barcode ?? res.json.barcode
    expect(barcode).toBe('0000000000000')
  })

  // source=off avoids the USDA DEMO_KEY rate limit; rerun-safe since re-importing the same row returns its existing id.
  test('searches online with no source errors, imports a result, and shows it checked in the local tab', async ({
    page,
    goto
  }) => {
    await goto('/', { waitUntil: 'hydration' })
    await registerViaApi(page, makeUser())

    const today = todayDate()
    await goto(`/nutrition/diary/${today}/add`, { waitUntil: 'hydration' })

    await page.locator('[data-test="online-tab"]').click()
    await page.locator('[data-test="online-query"]').fill('nutella')
    await page.locator('[data-test="online-source"]').click()
    await page.getByRole('option', { name: 'Open Food Facts' }).click()
    await page.locator('[data-test="online-search"]').click()

    const result = page.locator('[data-test="online-result"]').first()
    await expect(result).toBeVisible()
    await expect(page.locator('[data-test="online-error"]')).toHaveCount(0)

    // The search stub also carries a lang: 'es' hit and a Thai-named one; off.ts must filter both out.
    await expect(page.locator('[data-test="online-result"]', { hasText: 'Crema de Nutella' })).toHaveCount(0)
    await expect(page.locator('[data-test="online-result"]', { hasText: 'นูเทลล่าสตับ' })).toHaveCount(0)

    const [importResponse] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes('/api/nutrition/foods/import') && res.request().method() === 'POST'
      ),
      result.locator('[data-test="online-import"]').click()
    ])
    const imported = (await importResponse.json()) as { id: number }

    await expect(page.locator('[data-test="local-tab"]')).toBeVisible()
    // The dev DB accumulates catalogue foods, so the checked row may not be first; find it by its amount input.
    const checkedRow = page
      .locator('[data-test="food-hit"]')
      .filter({ has: page.locator('input[inputmode="decimal"]') })
    await expect(checkedRow).toBeVisible()

    // OFF brand/name splitting can make the search label differ from the stored name, so compare the stored one.
    const detail = await apiFetch<{ name: string }>(page, 'GET', `/api/nutrition/foods/${imported.id}`)
    await expect(checkedRow).toContainText(detail.json.name)
  })
})

// Separate describe block: this environment has FatSecret credentials, so this only runs where it doesn't.
test.describe('fatsecret unconfigured', () => {
  test.skip(!!process.env.NUXT_FATSECRET_CLIENT_ID, 'FatSecret configured')

  test('reports an unconfigured fatsecret source as an error, not a 500', async ({ page, goto }) => {
    await goto('/', { waitUntil: 'hydration' })
    await registerViaApi(page, makeUser())

    const res = await apiFetch<{ errors: Array<{ kind: string }> }>(
      page,
      'GET',
      '/api/nutrition/foods/search/external?q=x&source=fatsecret'
    )
    expect(res.status).toBe(200)
    expect(res.json.errors[0]?.kind).toBe('unconfigured')
  })
})
