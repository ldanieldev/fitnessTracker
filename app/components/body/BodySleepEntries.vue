<script setup lang="ts">
import type { MeasurementDirection, MeasurementEntry, MeasurementType, SleepNap } from '~~/shared/types/body'

const props = defineProps<{
  entries: MeasurementEntry[]
  type: MeasurementType
  direction?: MeasurementDirection
  from: string | null
  to: string
}>()
const emit = defineEmits<{ edit: [entry: MeasurementEntry] }>()

const query = computed(() => (props.from ? { from: props.from, to: props.to } : { to: props.to }))
const { data: naps } = useBodyFetch<SleepNap[]>(() => BODY_KEYS.naps(props.from, props.to), '/api/body/naps', {
  query,
  lazy: true
})
</script>

<template>
  <BodyEntryList
    :entries="entries"
    :type="type"
    :direction="direction"
    :naps="naps ?? []"
    @edit="(entry) => emit('edit', entry)"
  />
</template>
