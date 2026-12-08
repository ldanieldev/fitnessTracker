const STUCK_AFTER_MS = 60_000

/** Flags a job still `queued` a minute after polling first saw it, and cancels it through its DELETE route. */
export function useStuckJob() {
  const fail = useFailToast()
  const stuck = ref(false)
  const cancelling = ref(false)
  let queuedSince: number | null = null

  function reset() {
    queuedSince = null
    stuck.value = false
  }

  function track(status: string) {
    if (status !== 'queued') return reset()
    queuedSince ??= Date.now()
    stuck.value = Date.now() - queuedSince >= STUCK_AFTER_MS
  }

  async function cancel(url: string): Promise<'cancelled' | 'started' | 'failed'> {
    cancelling.value = true
    try {
      await apiFetch(url, { method: 'DELETE' })
      reset()
      return 'cancelled'
    } catch (err: unknown) {
      if ((err as { statusCode?: number } | null)?.statusCode === 409) {
        reset()
        return 'started'
      }
      fail('Cancel failed', err, 'Could not cancel this job')
      return 'failed'
    } finally {
      cancelling.value = false
    }
  }

  return { stuck, cancelling, track, reset, cancel }
}
