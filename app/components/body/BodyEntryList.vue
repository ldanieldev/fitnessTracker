<script setup lang="ts">
import { format } from 'date-fns'
import type { MeasurementDirection, MeasurementEntry, MeasurementType, SleepNap } from '~~/shared/types/body'
import { deltaTone, formatDelta, formatValue } from '~~/shared/utils/bodyMetrics'
import { formatNapLength } from '~~/shared/utils/sleepNaps'

const props = defineProps<{
  entries: MeasurementEntry[]
  type: MeasurementType
  direction?: MeasurementDirection
  naps?: SleepNap[]
}>()
const emit = defineEmits<{ edit: [entry: MeasurementEntry] }>()

interface Row {
  entry: MeasurementEntry
  delta: number | null
}

interface Group {
  date: string
  label: string
  rows: Row[]
  naps: SleepNap[]
}

const newGroup = (date: string): Group => ({
  date,
  label: format(new Date(`${date}T00:00:00`), 'EEEE, MMMM d yyyy'),
  rows: [],
  naps: []
})

// Entries arrive newest first, so the chronologically previous reading is the next element.
const groups = computed<Group[]>(() => {
  const byDate = new Map<string, Group>()
  const groupFor = (date: string) => {
    const group = byDate.get(date) ?? newGroup(date)
    byDate.set(date, group)
    return group
  }
  props.entries.forEach((entry, i) => {
    const prev = props.entries[i + 1]
    groupFor(entry.measuredOn).rows.push({ entry, delta: prev ? entry.value - prev.value : null })
  })
  for (const nap of props.naps ?? []) groupFor(nap.day).naps.push(nap)
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date))
})

const tone = (delta: number) => deltaTone(delta, props.direction ?? props.type.direction)
</script>

<template>
  <div class="flex flex-col gap-3" data-test="entry-list">
    <p v-if="groups.length === 0" class="text-sm text-dimmed">No readings in this range</p>
    <section v-for="group in groups" :key="group.date" class="flex flex-col gap-1">
      <h2 class="text-xs font-medium uppercase text-dimmed">{{ group.label }}</h2>
      <button
        v-for="row in group.rows"
        :key="row.entry.id"
        type="button"
        class="flex min-h-12 items-center gap-3 rounded-md px-2 py-1 text-left active:bg-accented"
        :data-test="`entry-row-${row.entry.id}`"
        @click="emit('edit', row.entry)"
      >
        <span class="flex-1 text-sm text-dimmed">
          <ClientOnly>{{ format(new Date(row.entry.measuredAt), 'h:mm a') }}</ClientOnly>
        </span>
        <span class="font-medium tabular-nums">
          {{ formatValue(row.entry.value, type.precision) }} <span class="text-xs text-muted">{{ type.unit }}</span>
        </span>
        <UBadge v-if="row.entry.source === 'google'" color="neutral" variant="outline" size="sm">Google</UBadge>
        <UBadge v-if="row.delta !== null" :color="tone(row.delta)" variant="subtle" class="tabular-nums">
          {{ formatDelta(row.delta, type.precision) }}
        </UBadge>
        <UIcon name="i-lucide-chevron-right" class="size-4 text-dimmed" />
      </button>
      <div
        v-for="nap in group.naps"
        :key="nap.id"
        class="flex min-h-12 items-center gap-3 px-2 py-1"
        :data-test="`nap-row-${nap.id}`"
      >
        <span class="flex-1 text-sm text-dimmed">
          Nap
          <ClientOnly>
            · {{ format(new Date(nap.startAt), 'h:mm a') }}–{{ format(new Date(nap.endAt), 'h:mm a') }}
          </ClientOnly>
        </span>
        <span class="font-medium tabular-nums">{{ formatNapLength(nap.minutesAsleep) }}</span>
      </div>
    </section>
  </div>
</template>
