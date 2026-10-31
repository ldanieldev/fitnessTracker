<template>
  <UAlert
    color="warning"
    variant="subtle"
    title="Google Health needs to be reconnected"
    description="Access was revoked or expired. Syncing is paused until you reconnect."
    data-test="google-health-reconnect"
  >
    <template #actions>
      <UButton label="Reconnect" href="/api/integrations/google-health/connect" external size="sm" />
    </template>
  </UAlert>
</template>
