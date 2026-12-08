import { createError } from 'h3'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { mergeQuickAddNutrients } from '../../server/utils/nutrition/quickAddEdit'

const ids = new Map([
  ['energy', 1],
  ['protein', 2],
  ['carbohydrate', 3],
  ['fat', 4],
  ['fiber', 5]
])

describe('mergeQuickAddNutrients', () => {
  beforeAll(() => {
    vi.stubGlobal('createError', createError)
  })

  it('adds fiber and keeps every other stored amount', () => {
    const stored = { 1: 500, 2: 30, 3: 50, 4: 20 }
    expect(mergeQuickAddNutrients(stored, { fiber: 6 }, ids)).toEqual({ 1: 500, 2: 30, 3: 50, 4: 20, 5: 6 })
  })

  it('keeps a typed energy when macros change', () => {
    expect(mergeQuickAddNutrients({ 1: 500, 2: 30 }, { protein: 40 }, ids)).toEqual({ 1: 500, 2: 40 })
  })

  it('re-derives energy from the macros when energy is cleared', () => {
    expect(mergeQuickAddNutrients({ 1: 500, 2: 30, 3: 50, 4: 20 }, { energy: null, protein: 40 }, ids)).toEqual({
      1: 40 * 4 + 50 * 4 + 20 * 9,
      2: 40,
      3: 50,
      4: 20
    })
  })

  it('removes a nutrient set to null', () => {
    expect(mergeQuickAddNutrients({ 1: 500, 5: 6 }, { fiber: null }, ids)).toEqual({ 1: 500 })
  })

  it('rejects an unknown nutrient', () => {
    expect(() => mergeQuickAddNutrients({}, { caffeine: 1 }, ids)).toThrow(/Unknown nutrient: caffeine/)
  })
})
