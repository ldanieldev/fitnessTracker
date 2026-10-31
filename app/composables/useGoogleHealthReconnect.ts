import type { GoogleHealthStatus } from '~~/shared/types/googleHealth'

export function useGoogleHealthReconnect() {
  const { data } = useFetch<GoogleHealthStatus>('/api/integrations/google-health', {
    key: 'google-health',
    lazy: true
  })
  return computed(() => data.value?.connection?.status === 'reconnect_required')
}
