import { deriveEnergy } from '~~/shared/utils/nutritionDerive'

/** Patches stored amounts by nutrient id (null removes one); missing energy is re-derived from macros, as on create. */
export function mergeQuickAddNutrients(
  stored: Record<number, number>,
  patch: Record<string, number | null>,
  nutrientIds: Map<string, number>
): Record<number, number> {
  const merged = new Map<number, number>(Object.entries(stored).map(([id, amount]) => [Number(id), amount]))
  for (const [key, amount] of Object.entries(patch)) {
    const id = nutrientIds.get(key)
    if (id === undefined) throw createError({ statusCode: 400, statusMessage: `Unknown nutrient: ${key}` })
    if (amount === null) merged.delete(id)
    else merged.set(id, amount)
  }

  const energyId = nutrientIds.get('energy')
  if (energyId !== undefined && !merged.has(energyId)) {
    const amountOf = (key: string) => {
      const id = nutrientIds.get(key)
      return id === undefined ? undefined : merged.get(id)
    }
    const derived = deriveEnergy({
      protein: amountOf('protein'),
      carbohydrate: amountOf('carbohydrate'),
      fat: amountOf('fat')
    })
    if (derived !== null) merged.set(energyId, derived)
  }
  return Object.fromEntries(merged)
}
