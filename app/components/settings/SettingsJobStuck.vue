<script setup lang="ts">
defineProps<{ cancelling: boolean }>()
const emit = defineEmits<{ cancel: [] }>()
</script>

<template>
  <UAlert
    color="warning"
    variant="subtle"
    icon="i-lucide-hourglass"
    title="This hasn’t started yet"
    description="Background jobs may not be running. Cancel it and try again later; nothing has changed."
    data-test="job-stuck"
  >
    <template #actions>
      <UButton
        label="Cancel"
        size="xs"
        variant="outline"
        color="neutral"
        :loading="cancelling"
        data-test="job-stuck-cancel"
        @click="emit('cancel')"
      />
    </template>
  </UAlert>
</template>
