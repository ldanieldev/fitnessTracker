import { expect, test } from '@nuxt/test-utils/playwright'
import { apiFetch, makeUser, registerViaApi } from '../helpers'
import { shiftDate, todayDate } from '../../../shared/utils/nutritionSummary'

test('phone: log from the card drawer and the steps page fits 360 px', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  await registerViaApi(page, makeUser())
  await apiFetch(page, 'PUT', '/api/body/steps/target', { dailyTarget: 8000, effectiveFrom: '2026-01-04' })

  await goto('/body', { waitUntil: 'hydration' })
  await page.locator('[data-test="steps-log"]').click()
  await page.locator('input[data-test="steps-value"]').fill('123456')
  await page.locator('[data-test="steps-save"]').click()
  await expect(page.locator('[data-test="steps-today"]')).toContainText('123,456')

  await goto('/body/steps', { waitUntil: 'hydration' })
  await expect(page.locator(`[data-test="steps-count-${todayDate()}"]`)).toHaveText('123.4k')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

test('phone: swipe the steps page back a week and edit one of its days', async ({ page, goto }) => {
  await goto('/', { waitUntil: 'hydration' })
  await registerViaApi(page, makeUser())
  const session = await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')
  await apiFetch(page, 'PUT', `/api/users/${session.json.user.id}`, { weekStart: 0 })
  const today = todayDate()
  const lastWeekDay = shiftDate(today, -(new Date(`${today}T00:00:00Z`).getUTCDay() + 3))
  await apiFetch(page, 'PUT', `/api/body/steps/days/${lastWeekDay}`, { steps: 6400 })

  await goto('/body/steps', { waitUntil: 'hydration' })
  const title = page.locator('[data-test="steps-week-title"]')
  await expect(title).toHaveText('This week')

  const box = (await page.locator('[data-test="steps-week-slides"]').boundingBox())!
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 20, y)
  await page.mouse.down()
  for (let x = box.x + 20; x < box.x + box.width - 20; x += 20) await page.mouse.move(x, y)
  await page.mouse.up()
  await expect(title).not.toHaveText('This week')
  await expect(page.locator('[data-test="steps-week-summary"]')).toContainText('6,400')

  await page.locator(`[data-test="steps-day-${lastWeekDay}"]`).click()
  await expect(page.locator('input[data-test="steps-date"]')).toHaveValue(lastWeekDay)
  await expect(page.locator('input[data-test="steps-value"]')).toHaveValue('6400')
})
