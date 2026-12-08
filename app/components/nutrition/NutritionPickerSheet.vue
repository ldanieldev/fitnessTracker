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
const scanOpen = ref(false)
const newFoodBarcode = ref<string | undefined>()

async function onFoodCreated(id: number) {
  newFoodOpen.value = false
  await picker.value?.runSearch()
  await picker.value?.select(id)
}

async function onScanFound(id: number) {
  scanOpen.value = false
  await picker.value?.select(id)
}

function onScanMissing(code: string) {
  scanOpen.value = false
  newFoodBarcode.value = code
  newFoodOpen.value = true
}

function openNewFood() {
  newFoodBarcode.value = undefined
  newFoodOpen.value = true
}

function confirm() {
  emit('confirm', picked.value)
  open.value = false
}
</script>

<template>
  <AppSheet v-model:open="open" :title="title" fullscreen>
    <template #body>
      <NutritionFoodPicker
        ref="picker"
        v-model="picked"
        :multiple="multiple"
        view-in-place
        scan-in-place
        @scan="scanOpen = true"
      >
        <template #actions>
          <UButton
            icon="i-lucide-plus"
            label="New food"
            size="sm"
            variant="soft"
            color="neutral"
            class="w-fit"
            data-test="picker-new-food"
            @click="openNewFood"
          />
        </template>
      </NutritionFoodPicker>
      <AppSheet v-model:open="newFoodOpen" title="New food" fullscreen>
        <template #body>
          <NutritionFoodForm
            v-if="newFoodOpen"
            in-sheet
            :prefill="{ barcode: newFoodBarcode }"
            @created="onFoodCreated"
          />
        </template>
      </AppSheet>
      <AppSheet v-model:open="scanOpen" title="Scan barcode" fullscreen>
        <template #body>
          <NutritionBarcodeScanner v-if="scanOpen" @found="onScanFound" @missing="onScanMissing" />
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
