<script setup lang="ts">
import type { FoodDetail } from '~/types/nutrition'
import { NUTRITION_MACROS } from '~/constants/nutrition'
import { resolveByLabel } from '~/utils/nutrition/resolveByLabel'
import { keyNutrients } from '~~/shared/utils/nutritionKeyed'

const props = defineProps<{ foodId: number | null }>()
const open = defineModel<boolean>('open', { default: false })

const fail = useFailToast()
const { idToKey } = useNutrientCatalog()
const { tracked } = useTrackedNutrients()
const food = ref<FoodDetail | null>(null)

watch(
  [open, () => props.foodId],
  async ([isOpen, id]) => {
    if (!isOpen || id === null) return
    if (food.value?.id === id) return
    food.value = null
    try {
      food.value = await apiFetch<FoodDetail>(`/api/nutrition/foods/${id}`)
    } catch (err: unknown) {
      fail('Load failed', err, 'Could not load this food')
      open.value = false
    }
  },
  { immediate: true }
)

const extras = computed(() => {
  const macroKeys = new Set<string>(NUTRITION_MACROS.map((m) => m.key))
  return (tracked.value ?? []).filter((t) => !macroKeys.has(t.key))
})

const servings = computed(() => {
  const current = food.value
  if (!current) return []
  return current.servings.map((serving) => {
    const byId = resolveByLabel(current, serving.label, serving.quantity)
    return {
      id: serving.id,
      amount: `${serving.quantity} ${serving.label}`,
      grams: serving.kind === 'named' && serving.basisGrams !== null ? `${serving.basisGrams} g` : null,
      nutrients: byId ? keyNutrients(byId, idToKey.value) : {}
    }
  })
})
</script>

<template>
  <AppSheet v-model:open="open" :title="food?.name ?? 'Food'" :description="food?.brand ?? undefined">
    <template #body>
      <NutritionListSkeleton v-if="!food" />
      <div v-else class="flex flex-col gap-2" data-test="food-info">
        <div
          v-for="serving in servings"
          :key="serving.id"
          class="flex flex-col gap-1 rounded-lg bg-default/40 p-3"
          data-test="food-info-serving"
        >
          <div class="flex items-baseline gap-2 text-sm">
            <span class="font-medium text-highlighted">{{ serving.amount }}</span>
            <span v-if="serving.grams" class="text-xs text-dimmed">{{ serving.grams }}</span>
          </div>
          <NutritionMacroText :nutrients="serving.nutrients" :extras="extras" with-energy />
        </div>
        <p v-if="food.source" class="text-xs text-dimmed">Source: {{ food.source.name }}</p>
      </div>
    </template>
  </AppSheet>
</template>
