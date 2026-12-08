<script setup lang="ts">
import type { StepWeek } from '~~/shared/types/steps'
import { formatSteps, stepCounts, stepsPaceText } from '~~/shared/utils/steps'

const today = useTodayOrNow()
const weeksFetch = useBodyFetch<StepWeek[]>(BODY_KEYS.stepWeeks(2), '/api/body/steps/weeks', {
  query: computed(() => ({ count: 2, to: today.value }))
})
await weeksFetch
const week = computed(() => weeksFetch.data.value?.[0] ?? null)
const lastWeek = computed(() => weeksFetch.data.value?.[1] ?? null)
const todaySteps = computed(() => week.value?.days.find((d) => d.date === today.value)?.steps ?? null)
const known = computed(() => stepCounts(weeksFetch.data.value ?? []))
const logOpen = ref(false)
const targetOpen = ref(false)

const slides = computed(() => {
  const out: Array<{ key: 'this' | 'last'; week: StepWeek }> = []
  if (week.value) out.push({ key: 'this', week: week.value })
  if (lastWeek.value) out.push({ key: 'last', week: lastWeek.value })
  return out
})
const active = ref(0)
const activeKey = computed(() => slides.value[active.value]?.key ?? 'this')

function lastWeekText(w: StepWeek): string | null {
  const avg = w.average === null ? null : `avg ${formatSteps(w.average)}/day`
  if (w.met === null) return avg
  return [w.met ? 'Target met' : 'Target missed', avg].filter(Boolean).join(' · ')
}
</script>

<template>
  <UCard class="relative" data-test="steps-card">
    <div class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <div class="flex min-w-0 flex-1 flex-col">
          <NuxtLink
            to="/body/steps"
            class="inline-flex min-h-10 items-center font-medium after:absolute after:inset-0"
            data-test="steps-link"
            >Steps</NuxtLink
          >
          <span class="text-xs tabular-nums text-muted" data-test="steps-today">
            <template v-if="activeKey === 'this'">Today {{ formatSteps(todaySteps) }}</template>
            <template v-else>Last week</template>
          </span>
        </div>
        <UButton
          icon="i-lucide-plus"
          label="Log"
          size="md"
          class="relative z-10 min-h-10"
          data-test="steps-log"
          @click="logOpen = true"
        />
      </div>
      <!-- Above the card's stretched link, so a swipe moves the carousel instead of opening the steps page. -->
      <UCarousel
        v-if="slides.length"
        v-slot="{ item }"
        :items="slides"
        :dots="slides.length > 1"
        class="relative z-10"
        :ui="{
          dots: 'static mt-2 gap-2',
          dot: 'size-2 bg-(--ui-text-dimmed)/40 not-data-[state=active]:hover:bg-(--ui-text-muted)'
        }"
        data-test="steps-slides"
        @select="(index: number) => (active = index)"
      >
        <div class="flex flex-col gap-2" :data-test="`steps-slide-${item.key}`">
          <div class="flex items-baseline gap-1 tabular-nums">
            <span
              class="text-lg font-semibold text-highlighted"
              :data-test="item.key === 'this' ? 'steps-total' : 'steps-last-total'"
              >{{ formatSteps(item.week.total) }}</span
            >
            <span
              v-if="item.week.budget != null"
              class="text-sm text-dimmed"
              :data-test="item.key === 'this' ? 'steps-budget' : 'steps-last-budget'"
              >/ {{ formatSteps(item.week.budget) }}</span
            >
          </div>
          <template v-if="item.week.budget != null">
            <UProgress
              :model-value="Math.min(item.week.total / item.week.budget, 1) * 100"
              :max="100"
              :color="
                (item.key === 'this' ? item.week.remaining === 0 : item.week.met) ? 'success' : 'primary'
              "
              size="sm"
            />
            <p
              v-if="item.key === 'this' && stepsPaceText(item.week)"
              class="text-xs text-dimmed"
              data-test="steps-pace"
            >
              {{ stepsPaceText(item.week) }}
            </p>
            <p
              v-else-if="item.key === 'last' && lastWeekText(item.week)"
              class="text-xs text-dimmed"
              data-test="steps-last-summary"
            >
              {{ lastWeekText(item.week) }}
            </p>
          </template>
          <UButton
            v-else-if="item.key === 'this'"
            label="Set a target"
            variant="link"
            class="relative z-10 min-h-10 self-start px-0"
            data-test="steps-set-target"
            @click="targetOpen = true"
          />
        </div>
      </UCarousel>
    </div>
    <BodyStepsSheet v-model:open="logOpen" :date="today" :known="known" />
    <BodyStepsTargetSheet v-model:open="targetOpen" :target="null" />
  </UCard>
</template>
