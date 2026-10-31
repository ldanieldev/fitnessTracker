<script setup lang="ts">
const props = defineProps<{ title?: string; back?: string; backToParent?: boolean }>()
const backOrTo = useBackOrTo()
const needsReconnect = useGoogleHealthReconnect()
</script>

<template>
  <UDashboardNavbar :title="props.title" :toggle="!props.back">
    <template #leading>
      <UDashboardSidebarCollapse />
      <UButton
        v-if="props.back"
        icon="i-lucide-chevron-left"
        variant="ghost"
        color="neutral"
        class="min-h-10 min-w-10 justify-center"
        aria-label="Back"
        data-test="navbar-back"
        @click="props.backToParent ? navigateTo(props.back) : backOrTo(props.back)"
      />
    </template>
    <template v-if="$slots.title" #title>
      <slot name="title" />
    </template>
    <template #right>
      <UButton
        v-if="needsReconnect"
        to="/settings/data"
        icon="i-lucide-unplug"
        variant="ghost"
        color="warning"
        class="min-h-10 min-w-10 justify-center"
        aria-label="Google Health needs to be reconnected"
        data-test="navbar-google-health"
      />
      <slot name="right" />
    </template>
  </UDashboardNavbar>
</template>
