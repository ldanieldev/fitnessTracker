import { describe, expect, it } from 'vitest'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import NutritionTotalsPanel from '../../app/components/nutrition/NutritionTotalsPanel.vue'

describe('NutritionTotalsPanel', () => {
  it('keeps the total and per-serving hooks and renders macro bars', async () => {
    registerEndpoint('/api/nutrition/nutrients/tracked', () => [
      { key: 'fiber', name: 'Fiber', unit: 'g', sortOrder: 0 }
    ])
    const wrapper = await mountSuspended(NutritionTotalsPanel, {
      props: {
        total: { energy: 500, protein: 21, carbohydrate: 67, fat: 9, fiber: 8 },
        perServing: { energy: 250, protein: 10.5, carbohydrate: 33.5, fat: 4.5, fiber: 4 },
        servingName: 'bowl'
      }
    })
    expect(wrapper.find('[data-test="total-energy"]').text()).toContain('500')
    expect(wrapper.find('[data-test="per-serving-energy"]').text()).toContain('250')
    expect(wrapper.findAll('[data-test^="bar-"]')).toHaveLength(3)
    expect(wrapper.text()).toContain('Fib')
  })

  it('labels the totals line as the whole recipe only when there is a per-serving figure', async () => {
    registerEndpoint('/api/nutrition/nutrients/tracked', () => [
      { key: 'fiber', name: 'Fiber', unit: 'g', sortOrder: 0 }
    ])
    const recipe = await mountSuspended(NutritionTotalsPanel, {
      props: {
        total: { energy: 500, protein: 21, carbohydrate: 67, fat: 9, fiber: 32 },
        perServing: { energy: 125, protein: 5.3, carbohydrate: 16.8, fat: 2.3, fiber: 8 },
        servingName: 'bowl'
      }
    })
    expect(recipe.find('[data-test="total-label"]').text()).toBe('Whole recipe')
    expect(recipe.find('[data-test="per-serving-fiber"]').text()).toContain('8')

    const meal = await mountSuspended(NutritionTotalsPanel, {
      props: { total: { energy: 500, protein: 21, carbohydrate: 67, fat: 9, fiber: 32 } }
    })
    expect(meal.find('[data-test="total-label"]').exists()).toBe(false)
  })

  it('keeps the protein/carb/fat total hooks even with nothing tracked beyond the macros', async () => {
    registerEndpoint('/api/nutrition/nutrients/tracked', () => [])
    const wrapper = await mountSuspended(NutritionTotalsPanel, {
      props: { total: { energy: 500, protein: 21, carbohydrate: 67, fat: 9 } }
    })
    expect(wrapper.find('[data-test="total-protein"]').text()).toContain('21')
  })

  it('fills a bar by its calorie share of the per-serving figure', async () => {
    registerEndpoint('/api/nutrition/nutrients/tracked', () => [])
    const wrapper = await mountSuspended(NutritionTotalsPanel, {
      props: {
        total: { energy: 500, protein: 21, carbohydrate: 67, fat: 9 },
        perServing: { energy: 200, protein: 10, carbohydrate: 27, fat: 3.6 },
        servingName: 'serving'
      }
    })
    expect(wrapper.find('[data-test="bar-protein"]').find('[style*="width"]').attributes('style')).toContain(
      'width: 20%'
    )
  })

  it('shows per-serving grams in the donut when a serving is set', async () => {
    registerEndpoint('/api/nutrition/nutrients/tracked', () => [])
    const wrapper = await mountSuspended(NutritionTotalsPanel, {
      props: {
        total: { energy: 500, protein: 21, carbohydrate: 67, fat: 9 },
        perServing: { energy: 250, protein: 10.5, carbohydrate: 33.5, fat: 4.5 },
        servingName: 'bowl'
      }
    })
    expect(wrapper.find('[data-test="donut-protein"]').text()).toContain('10.5 g')
  })

  it('shows total grams in the donut with no serving set', async () => {
    registerEndpoint('/api/nutrition/nutrients/tracked', () => [])
    const wrapper = await mountSuspended(NutritionTotalsPanel, {
      props: { total: { energy: 500, protein: 21, carbohydrate: 67, fat: 9 } }
    })
    expect(wrapper.find('[data-test="donut-protein"]').text()).toContain('21 g')
  })
})
