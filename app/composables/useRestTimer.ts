import { ref, computed, readonly, getCurrentScope, onScopeDispose } from 'vue'

export function useRestTimer() {
  const isRunning = ref(false)
  const remainingSeconds = ref(0)
  const totalSeconds = ref(60)
  let intervalId: ReturnType<typeof setInterval> | null = null
  let endsAt = 0
  let completeCallback: ((lateMs: number) => void) | null = null

  const progress = computed(() => {
    if (totalSeconds.value === 0 || remainingSeconds.value === 0) return 0
    return Math.round(((totalSeconds.value - remainingSeconds.value) / totalSeconds.value) * 100)
  })

  const display = computed(() => {
    const mins = Math.floor(remainingSeconds.value / 60)
    const secs = remainingSeconds.value % 60
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  })

  function clearTimer() {
    if (intervalId !== null) {
      clearInterval(intervalId)
      intervalId = null
    }
  }

  function secondsLeft() {
    return Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
  }

  // Reads the clock instead of decrementing because browsers throttle intervals on hidden pages.
  function tick() {
    remainingSeconds.value = secondsLeft()
    if (remainingSeconds.value <= 0) {
      clearTimer()
      isRunning.value = false
      completeCallback?.(Date.now() - endsAt)
    }
  }

  // A hidden page can't vibrate, so AppFacade alerts natively. It ignores a past `at`, so that case cancels.
  function syncAlert() {
    const alert =
      isRunning.value && endsAt > Date.now()
        ? { action: 'schedule', at: endsAt, text: 'Rest complete' }
        : { action: 'cancel' }
    globalThis.window?.AppFacadeAlerts?.postMessage(JSON.stringify(alert))
  }

  function run(seconds: number) {
    clearTimer()
    endsAt = Date.now() + seconds * 1000
    remainingSeconds.value = seconds
    isRunning.value = true
    intervalId = setInterval(tick, 1000)
    syncAlert()
  }

  function start(seconds: number) {
    totalSeconds.value = seconds
    run(seconds)
  }

  function skip() {
    clearTimer()
    isRunning.value = false
    remainingSeconds.value = 0
    syncAlert()
  }

  function reset() {
    run(totalSeconds.value)
  }

  function adjustTime(delta: number) {
    if (!isRunning.value) return
    // Clamped so running the clock out by hand doesn't read as a late completion.
    endsAt = Math.max(Date.now(), endsAt + delta * 1000)
    totalSeconds.value = Math.max(0, totalSeconds.value + delta)
    tick()
    syncAlert()
  }

  function setPreset(seconds: number) {
    start(seconds)
  }

  function onComplete(cb: (lateMs: number) => void) {
    completeCallback = cb
  }

  if (getCurrentScope()) onScopeDispose(clearTimer)

  return {
    isRunning: readonly(isRunning),
    remainingSeconds: readonly(remainingSeconds),
    totalSeconds: readonly(totalSeconds),
    progress,
    display,
    start,
    skip,
    reset,
    adjustTime,
    setPreset,
    onComplete
  }
}

export type RestTimer = ReturnType<typeof useRestTimer>
