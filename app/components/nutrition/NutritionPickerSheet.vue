<script setup lang="ts">
import type { PickedFood } from '~/types/nutrition'
import NutritionFoodPicker from '~/components/nutrition/NutritionFoodPicker.vue'

withDefaults(defineProps<{ title?: string; multiple?: boolean }>(), { title: 'Add foods', multiple: true })
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ confirm: [picked: PickedFood[]] }>()

const picked = ref<PickedFood[]>([])
watch(open, (value) => {
  if (value) picked.value = []
})

const picker = ref<InstanceType<typeof NutritionFoodPicker>>()
const newFoodOpen = ref(false)

async function onFoodCreated(id: number) {
  newFoodOpen.value = false
  await picker.value?.runSearch()
  await picker.value?.select(id)
}

function confirm() {
  emit('confirm', picked.value)
  open.value = false
}
</script>

<template>
  <AppSheet v-model:open="open" :title="title" fullscreen>
    <template #body>
      <NutritionFoodPicker ref="picker" v-model="picked" :multiple="multiple" view-in-place>
        <template #actions>
          <UButton
            icon="i-lucide-plus"
            label="New food"
            size="sm"
            variant="soft"
            color="neutral"
            class="w-fit"
            data-test="picker-new-food"
            @click="newFoodOpen = true"
          />
        </template>
      </NutritionFoodPicker>
      <AppSheet v-model:open="newFoodOpen" title="New food" fullscreen>
        <template #body>
          <NutritionFoodForm v-if="newFoodOpen" in-sheet @created="onFoodCreated" />
        </template>
      </AppSheet>
    </template>
    <template #footer>
      <UButton
        block
        :label="picked.length ? `Add ${picked.length}` : 'Add'"
        :disabled="picked.length === 0 || picker?.pending"
        data-test="picker-confirm"
        @click="confirm"
      />
    </template>
  </AppSheet>
</template>
