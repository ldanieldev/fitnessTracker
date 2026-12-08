<script setup lang="ts">
import { format } from 'date-fns'
import type { StepWeek } from '~~/shared/types/steps'
import { formatSteps } from '~~/shared/utils/steps'

const props = defineProps<{ weeks: StepWeek[]; today: string }>()
const emit = defineEmits<{ pick: [date: string] }>()

// Oldest first so swiping right goes back in time; the carousel opens on the newest (this) week.
const slides = computed(() => [...props.weeks].reverse())
const last = computed(() => slides.value.length - 1)
const active = ref(last.value)
const week = computed(() => slides.value[active.value] ?? slides.value[last.value]!)
const isCurrent = computed(() => active.value === last.value)
const lastWeekTotal = computed(() => (props.weeks[1]?.logged ? props.weeks[1].total : null))

// SSR can't apply Embla's startIndex and paints the oldest week first; render this week alone until mounted.
const mounted = ref(false)
onMounted(() => (mounted.value = true))

const carousel = useTemplateRef<{ emblaApi: { scrollPrev: () => void; scrollNext: () => void } | null }>(
  'carousel'
)

const day = (date: string) => format(new Date(`${date}T00:00:00`), 'MMM d')
const range = computed(() => `${day(week.value.start)} – ${day(week.value.end)}`)
</script>

<template>
  <div class="flex flex-col gap-3" data-test="steps-weeks">
    <div class="flex items-center gap-1">
      <UButton
        icon="i-lucide-chevron-left"
        variant="ghost"
        color="neutral"
        size="sm"
        aria-label="Previous week"
        :disabled="active === 0"
        data-test="steps-week-prev"
        @click="carousel?.emblaApi?.scrollPrev()"
      />
      <h2 class="font-medium whitespace-nowrap" data-test="steps-week-title">{{ isCurrent ? 'This week' : range }}</h2>
      <UButton
        icon="i-lucide-chevron-right"
        variant="ghost"
        color="neutral"
        size="sm"
        aria-label="Next week"
        :disabled="isCurrent"
        data-test="steps-week-next"
        @click="carousel?.emblaApi?.scrollNext()"
      />
      <p v-if="isCurrent" class="ml-auto text-sm whitespace-nowrap text-muted">
        Last week
        <span class="ml-1 font-semibold tabular-nums text-toned" data-test="steps-last-week">
          {{ lastWeekTotal ? formatSteps(lastWeekTotal) : '—' }}
        </span>
      </p>
      <p
        v-else
        class="ml-auto flex items-center gap-2 text-sm whitespace-nowrap text-muted"
        data-test="steps-week-summary"
      >
        <span class="tabular-nums">
          <span class="font-semibold text-toned">{{ formatSteps(week.total) }}</span>
          <span v-if="week.budget !== null" class="hidden sm:inline"> / {{ formatSteps(week.budget) }}</span>
        </span>
        <UBadge
          v-if="week.met !== null"
          :label="week.met ? 'Met' : 'Missed'"
          :color="week.met ? 'success' : 'error'"
          variant="subtle"
        />
      </p>
    </div>
    <BodyStepsWeekChart
      v-if="!mounted"
      :week="slides[last]!"
      :today="today"
      :show-header="false"
      @pick="(date) => emit('pick', date)"
    />
    <UCarousel
      v-else
      ref="carousel"
      v-slot="{ item }"
      :items="slides"
      :start-index="last"
      data-test="steps-week-slides"
      @select="(index: number) => (active = index)"
    >
      <BodyStepsWeekChart :week="item" :today="today" :show-header="false" @pick="(date) => emit('pick', date)" />
    </UCarousel>
  </div>
</template>
