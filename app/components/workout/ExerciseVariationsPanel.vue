<script setup lang="ts">
import type { ExerciseDetail } from '~~/shared/types/workout'
import ExerciseVariationPicker from './ExerciseVariationPicker.vue'

interface VariationGroup {
  id: number
  name: string
  exerciseIds: number[]
}

const props = defineProps<{ exercise: ExerciseDetail }>()
const fail = useFailToast()

const { data: groups } = useExerciseFetch<VariationGroup[]>(EXERCISE_KEYS.variations, '/api/workouts/variations')
const group = computed(() => groups.value?.find((g) => g.exerciseIds.includes(props.exercise.id)))
const pickerOpen = ref(false)
const deleteOpen = ref(false)

async function saveGroup(title: string, fallback: string, request: () => Promise<unknown>) {
  try {
    await request()
    await invalidateExercises()
  } catch (err: unknown) {
    fail(title, err, fallback)
  }
}

function onLink(payload: { groupId?: number; name?: string; exerciseId: number }) {
  return saveGroup('Couldn\'t link variation', 'Could not link this variation', () => {
    if (payload.name) {
      return apiFetch('/api/workouts/variations', {
        method: 'POST',
        body: { name: payload.name, exerciseIds: [payload.exerciseId] }
      })
    }
    return apiFetch(`/api/workouts/variations/${payload.groupId}`, {
      method: 'PATCH',
      body: { addExerciseIds: [payload.exerciseId] }
    })
  })
}

function unlink(groupId: number) {
  return saveGroup('Couldn\'t unlink variation', 'Could not unlink this variation', () =>
    apiFetch(`/api/workouts/variations/${groupId}`, {
      method: 'PATCH',
      body: { removeExerciseIds: [props.exercise.id] }
    })
  )
}

function confirmDelete(groupId: number) {
  deleteOpen.value = false
  return saveGroup('Couldn\'t delete group', 'Could not delete this group', () =>
    apiFetch(`/api/workouts/variations/${groupId}`, { method: 'DELETE' })
  )
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <div data-test="variation-list" class="flex flex-col gap-2">
      <template v-if="group">
        <p class="text-sm font-medium wrap-anywhere text-highlighted">{{ group.name }}</p>
        <NuxtLink
          v-for="variation in exercise.variations"
          :key="variation.id"
          :to="`/workouts/exercises/${variation.id}`"
          class="flex min-h-10 items-center rounded-xl bg-elevated px-3 py-2 text-sm"
        >
          {{ variation.name }}
        </NuxtLink>
      </template>
      <p v-else class="text-sm text-dimmed">No variations linked yet</p>
    </div>
    <UButton
      label="Link variation"
      variant="soft"
      color="neutral"
      class="min-h-10 justify-center"
      data-test="variation-link"
      @click="pickerOpen = true"
    />
    <div v-if="group" class="flex gap-2">
      <UButton
        v-if="group.exerciseIds.length > 1"
        label="Unlink"
        variant="soft"
        color="neutral"
        class="min-h-10 flex-1 justify-center"
        data-test="variation-unlink"
        @click="unlink(group.id)"
      />
      <UButton
        label="Delete group"
        variant="soft"
        color="error"
        class="min-h-10 flex-1 justify-center"
        data-test="variation-delete"
        @click="deleteOpen = true"
      />
    </div>
    <ExerciseVariationPicker v-model:open="pickerOpen" :exercise="exercise" :groups="groups ?? []" @link="onLink" />
    <UModal
      v-if="group"
      v-model:open="deleteOpen"
      :title="`Delete ${clipName(group.name)}?`"
      description="Its exercises and their logged workouts stay."
      :ui="{ title: 'wrap-anywhere', description: 'wrap-anywhere', footer: 'justify-end' }"
    >
      <template #footer>
        <UButton label="Cancel" color="neutral" variant="outline" class="min-h-10" @click="deleteOpen = false" />
        <UButton
          label="Delete"
          color="error"
          class="min-h-10"
          data-test="variation-delete-confirm"
          @click="confirmDelete(group.id)"
        />
      </template>
    </UModal>
  </div>
</template>
