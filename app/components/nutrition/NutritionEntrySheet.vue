<script setup lang="ts">
import type { DiaryEntry, DiaryEntryPatch } from '~/composables/useDiaryDay'
import type { FoodDetail } from '~/types/nutrition'
import { NUTRITION_MACROS } from '~/constants/nutrition'
import {
  type EntryDraft,
  draftFromEntry,
  entryPatch,
  quickAddPreview,
  scaledPreview
} from '~/utils/nutrition/entryEdit'
import { resolveByLabel } from '~/utils/nutrition/resolveByLabel'
import { keyNutrients } from '~~/shared/utils/nutritionKeyed'

const props = defineProps<{ entry: DiaryEntry | null; containers: Array<{ id: number; name: string }> }>()
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ save: [id: number, patch: DiaryEntryPatch]; delete: [id: number]; copy: [id: number] }>()

const { idToKey } = useNutrientCatalog()
const { tracked } = useTrackedNutrients()
const containerItems = useContainerItems(() => props.containers)

const quickAddFields = computed(() => {
  const macroKeys = new Set<string>(NUTRITION_MACROS.map((m) => m.key))
  const extras = (tracked.value ?? []).filter((t) => !macroKeys.has(t.key))
  return [...NUTRITION_MACROS, ...extras].map(({ key, name, unit }) => ({ key, name, unit }))
})
const isQuickAdd = computed(() => props.entry?.entryType === 'quick_add')

const draft = ref<EntryDraft | null>(null)
const food = ref<FoodDetail | null>(null)
const foodMissing = ref(false)
const confirmingDelete = ref(false)

watch(
  () => props.entry,
  async (value) => {
    draft.value = value ? draftFromEntry(value, quickAddFields.value.map((f) => f.key)) : null
    food.value = null
    foodMissing.value = false
    confirmingDelete.value = false
    if (value?.entryType === 'food' && value.foodId !== null) {
      try {
        food.value = await apiFetch<FoodDetail>(`/api/nutrition/foods/${value.foodId}`)
      } catch (err: unknown) {
        reportFailure(err, 'Load entry food')
        foodMissing.value = true
      }
    }
  },
  { immediate: true }
)

watch(
  () => [draft.value, draft.value?.quantity] as const,
  ([current, next], [previous, prev]) => {
    if (!isQuickAdd.value || !current || current !== previous || !next || !prev || next === prev) return
    for (const [key, amount] of Object.entries(current.nutrients)) {
      if (amount !== null) current.nutrients[key] = (amount * next) / prev
    }
  }
)

const showUnit = computed(() => props.entry?.entryType === 'food')

const preview = computed<Record<string, number>>(() => {
  const entry = props.entry
  const current = draft.value
  if (!entry || !current) return {}
  if (isQuickAdd.value) return quickAddPreview(current.nutrients)
  if (showUnit.value && food.value && current.unitLabel !== entry.unitLabel) {
    const byId = resolveByLabel(food.value, current.unitLabel, current.quantity)
    return byId ? keyNutrients(byId, idToKey.value) : {}
  }
  return scaledPreview(entry.nutrients, entry.quantity, current.quantity)
})

const patch = computed(() => (props.entry && draft.value ? entryPatch(props.entry, draft.value) : {}))
const canSave = computed(
  () =>
    (draft.value?.quantity ?? 0) > 0 &&
    (!isQuickAdd.value || draft.value?.description.trim() !== '') &&
    Object.keys(patch.value).length > 0
)

function save() {
  if (!props.entry || !canSave.value) return
  emit('save', props.entry.id, patch.value)
  open.value = false
}
</script>

<template>
  <AppSheet v-model:open="open" :title="entry?.description ?? 'Entry'">
    <template #body>
      <div v-if="entry && draft" class="flex flex-col gap-3">
        <UFormField v-if="isQuickAdd" label="Description">
          <UInput
            v-model="draft.description"
            autocapitalize="words"
            :maxlength="255"
            class="w-full"
            data-test="entry-sheet-description"
          />
        </UFormField>
        <NutritionAmountInput
          v-if="showUnit && food"
          :model-value="{ quantity: draft.quantity, unitLabel: draft.unitLabel }"
          :food="food"
          quantity-test="entry-sheet-quantity"
          unit-test="entry-sheet-unit"
          @update:model-value="(value) => draft && Object.assign(draft, value)"
        />
        <div v-else class="grid grid-cols-2 gap-2">
          <UFormField label="Quantity">
            <AppNumberInput
              v-model="draft.quantity"
              :min="0"
              :step="0.5"
              class="w-full"
              data-test="entry-sheet-quantity"
            />
          </UFormField>
          <UFormField v-if="showUnit" label="Unit">
            <USelect
              :model-value="draft.unitLabel"
              :items="[draft.unitLabel]"
              disabled
              class="w-full"
              data-test="entry-sheet-unit"
            />
          </UFormField>
        </div>
        <div v-if="isQuickAdd" class="grid grid-cols-2 gap-2">
          <UFormField
            v-for="field in quickAddFields"
            :key="field.key"
            :label="`${field.name} (${field.unit})`"
          >
            <AppNumberInput
              :model-value="draft.nutrients[field.key] ?? null"
              :min="0"
              :placeholder="field.key === 'energy' ? 'From macros' : ''"
              class="w-full"
              :data-test="`entry-sheet-nutrient-${field.key}`"
              @update:model-value="(value) => draft && (draft.nutrients[field.key] = value)"
            />
          </UFormField>
        </div>
        <UFormField label="Meal">
          <USelect
            v-model="draft.containerId"
            :items="containerItems"
            class="w-full"
            data-test="entry-sheet-container"
          />
        </UFormField>
        <UFormField label="Note">
          <UTextarea v-model="draft.notes" :rows="2" :maxlength="2000" class="w-full" data-test="entry-sheet-notes" />
        </UFormField>
        <NutritionMacroText :nutrients="preview" with-energy data-test="entry-sheet-preview" />
        <p v-if="foodMissing" class="text-xs text-dimmed">This food was deleted, so only the amount can change.</p>
        <div v-if="!confirmingDelete" class="flex w-full gap-2">
          <UButton
            icon="i-lucide-trash-2"
            color="error"
            variant="soft"
            aria-label="Delete entry"
            data-test="entry-delete"
            @click="confirmingDelete = true"
          />
          <UButton
            icon="i-lucide-copy"
            color="neutral"
            variant="soft"
            label="Copy"
            data-test="entry-copy"
            @click="emit('copy', entry.id); open = false"
          />
          <UButton
            v-if="food"
            icon="i-lucide-pencil"
            color="neutral"
            variant="soft"
            label="Edit food"
            :to="`/nutrition/foods/${food.id}`"
            data-test="entry-edit-food"
          />
          <UButton label="Save" class="ml-auto" :disabled="!canSave" data-test="entry-save" @click="save" />
        </div>
      </div>
    </template>
    <template v-if="entry && confirmingDelete" #footer>
      <div class="flex w-full gap-2">
        <UButton label="Cancel" color="neutral" variant="outline" @click="confirmingDelete = false" />
        <UButton
          label="Delete entry"
          color="error"
          class="ml-auto"
          data-test="entry-delete-confirm"
          @click="emit('delete', entry.id); open = false"
        />
      </div>
    </template>
  </AppSheet>
</template>
