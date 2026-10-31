import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

describe('useRestTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('should initialize with default values', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    expect(timer.isRunning.value).toBe(false)
    expect(timer.remainingSeconds.value).toBe(0)
    expect(timer.totalSeconds.value).toBe(60)
    expect(timer.progress.value).toBe(0)
  })

  it('should start countdown and tick down', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    expect(timer.isRunning.value).toBe(true)
    expect(timer.remainingSeconds.value).toBe(60)

    vi.advanceTimersByTime(1000)
    expect(timer.remainingSeconds.value).toBe(59)

    vi.advanceTimersByTime(5000)
    expect(timer.remainingSeconds.value).toBe(54)
  })

  it('should stop at zero and emit complete', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()
    const onComplete = vi.fn()
    timer.onComplete(onComplete)

    timer.start(3)
    vi.advanceTimersByTime(3000)

    expect(timer.remainingSeconds.value).toBe(0)
    expect(timer.isRunning.value).toBe(false)
    expect(onComplete).toHaveBeenCalledOnce()
  })

  it('counts down from the wall clock when ticks are delayed in the background', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    vi.setSystemTime(Date.now() + 30000)
    vi.advanceTimersByTime(1000)

    expect(timer.remainingSeconds.value).toBe(29)
    expect(timer.isRunning.value).toBe(true)
  })

  it('completes on the first tick after the rest ended while ticks were suspended', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()
    const onComplete = vi.fn()
    timer.onComplete(onComplete)

    timer.start(10)
    vi.setSystemTime(Date.now() + 45000)
    vi.advanceTimersByTime(1000)

    expect(timer.remainingSeconds.value).toBe(0)
    expect(timer.isRunning.value).toBe(false)
    expect(onComplete).toHaveBeenCalledOnce()
  })

  it('rounds a partly elapsed second up so the display does not skip ahead', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    vi.setSystemTime(Date.now() + 250)
    vi.advanceTimersByTime(1000)

    expect(timer.remainingSeconds.value).toBe(59)
  })

  it('keeps an adjusted time when later ticks read the clock', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    timer.adjustTime(5)
    vi.advanceTimersByTime(1000)

    expect(timer.remainingSeconds.value).toBe(64)
  })

  it('should skip (stop immediately)', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    timer.skip()

    expect(timer.isRunning.value).toBe(false)
    expect(timer.remainingSeconds.value).toBe(0)
  })

  it('should reset to current total', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    vi.advanceTimersByTime(10000)
    timer.reset()

    expect(timer.remainingSeconds.value).toBe(60)
    expect(timer.isRunning.value).toBe(true)
  })

  it('should adjust time with +5 / -5', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    timer.adjustTime(5)
    expect(timer.remainingSeconds.value).toBe(65)

    timer.adjustTime(-5)
    expect(timer.remainingSeconds.value).toBe(60)
  })

  it('should clamp adjusted time at 0', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(3)
    timer.adjustTime(-10)
    expect(timer.remainingSeconds.value).toBe(0)
  })

  it('should set preset duration', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    vi.advanceTimersByTime(10000)
    timer.setPreset(90)

    expect(timer.totalSeconds.value).toBe(90)
    expect(timer.remainingSeconds.value).toBe(90)
    expect(timer.isRunning.value).toBe(true)
  })

  it('should calculate progress as percentage', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(100)
    vi.advanceTimersByTime(50000)

    expect(timer.progress.value).toBe(50)
  })

  it('should format display as MM:SS', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(125)
    expect(timer.display.value).toBe('02:05')

    vi.advanceTimersByTime(60000)
    expect(timer.display.value).toBe('01:05')
  })

  it('moves the run length with ±5 s so the highlighted preset follows the countdown', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.start(60)
    timer.adjustTime(5)
    expect(timer.totalSeconds.value).toBe(65)
    expect(timer.progress.value).toBe(0)
    timer.adjustTime(-10)
    expect(timer.totalSeconds.value).toBe(55)
  })

  it('ignores ±5 s while idle', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()

    timer.adjustTime(5)
    expect(timer.totalSeconds.value).toBe(60)
    expect(timer.remainingSeconds.value).toBe(0)
    expect(timer.isRunning.value).toBe(false)
  })

  it('fires its completion handler once per finished rest, never on skip or reset', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()
    const onComplete = vi.fn()
    timer.onComplete(onComplete)

    timer.start(2)
    timer.skip()
    vi.advanceTimersByTime(3000)
    expect(onComplete).not.toHaveBeenCalled()

    timer.start(2)
    vi.advanceTimersByTime(1000)
    timer.reset()
    vi.advanceTimersByTime(1000)
    expect(onComplete).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(onComplete).toHaveBeenCalledOnce()

    vi.advanceTimersByTime(5000)
    expect(onComplete).toHaveBeenCalledOnce()
  })

  it('completes the rest when an adjustment runs it down to 0', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()
    const onComplete = vi.fn()
    timer.onComplete(onComplete)

    timer.start(5)
    timer.adjustTime(-5)
    expect(timer.isRunning.value).toBe(false)
    expect(onComplete).toHaveBeenCalledOnce()

    vi.advanceTimersByTime(5000)
    expect(onComplete).toHaveBeenCalledOnce()
  })

  it('stops ticking when its owning scope is disposed', async () => {
    const { effectScope } = await import('vue')
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const scope = effectScope()
    const timer = scope.run(() => useRestTimer())!
    const onComplete = vi.fn()
    timer.onComplete(onComplete)

    timer.start(3)
    scope.stop()
    vi.advanceTimersByTime(5000)
    expect(onComplete).not.toHaveBeenCalled()
  })

  it('reports how late a completion ran', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()
    const onComplete = vi.fn()
    timer.onComplete(onComplete)

    timer.start(10)
    vi.setSystemTime(Date.now() + 45000)
    vi.advanceTimersByTime(1000)

    expect(onComplete).toHaveBeenCalledWith(36000)
  })

  it('does not count an adjustment past zero as a late completion', async () => {
    const { useRestTimer } = await import('../../app/composables/useRestTimer')
    const timer = useRestTimer()
    const onComplete = vi.fn()
    timer.onComplete(onComplete)

    timer.start(1)
    timer.adjustTime(-5)

    expect(onComplete).toHaveBeenCalledWith(0)
  })

  describe('AppFacade background alert', () => {
    const postMessage = vi.fn()
    const posted = () => postMessage.mock.calls.map(([message]) => JSON.parse(message))
    const lastPosted = () => posted().at(-1)

    beforeEach(() => {
      postMessage.mockClear()
      vi.stubGlobal('window', { AppFacadeAlerts: { postMessage } })
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('schedules the end of the rest on start', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      const timer = useRestTimer()

      timer.start(60)

      expect(posted()).toEqual([{ action: 'schedule', at: Date.now() + 60000, text: 'Rest complete' }])
    })

    it('moves the alert to the new end on reset', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      const timer = useRestTimer()

      timer.start(60)
      vi.advanceTimersByTime(10000)
      timer.reset()

      expect(postMessage).toHaveBeenCalledTimes(2)
      expect(lastPosted()).toEqual({ action: 'schedule', at: Date.now() + 60000, text: 'Rest complete' })
    })

    it('moves the alert to the new end on a preset', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      const timer = useRestTimer()

      timer.start(60)
      vi.advanceTimersByTime(10000)
      timer.setPreset(90)

      expect(postMessage).toHaveBeenCalledTimes(2)
      expect(lastPosted()).toEqual({ action: 'schedule', at: Date.now() + 90000, text: 'Rest complete' })
    })

    it('cancels on skip', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      const timer = useRestTimer()

      timer.start(60)
      timer.skip()

      expect(lastPosted()).toEqual({ action: 'cancel' })
    })

    it('reschedules when an adjustment leaves time on the clock', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      const timer = useRestTimer()

      timer.start(60)
      timer.adjustTime(-5)

      expect(postMessage).toHaveBeenCalledTimes(2)
      expect(lastPosted()).toEqual({ action: 'schedule', at: Date.now() + 55000, text: 'Rest complete' })
    })

    it('cancels when an adjustment runs the rest down to 0', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      const timer = useRestTimer()

      timer.start(5)
      timer.adjustTime(-5)

      expect(lastPosted()).toEqual({ action: 'cancel' })
    })

    it('cancels instead of scheduling a past time, which AppFacade would ignore and keep the old alarm', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      const timer = useRestTimer()

      timer.start(60)
      timer.start(0)

      expect(lastPosted()).toEqual({ action: 'cancel' })
    })

    it('leaves the alert alone when the page reaches zero, so a slightly late alarm still fires', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      const timer = useRestTimer()

      timer.start(3)
      vi.advanceTimersByTime(3000)

      expect(timer.isRunning.value).toBe(false)
      expect(postMessage).toHaveBeenCalledOnce()
    })

    it('keeps working when AppFacade did not inject the bridge', async () => {
      const { useRestTimer } = await import('../../app/composables/useRestTimer')
      vi.stubGlobal('window', {})
      const timer = useRestTimer()

      timer.start(60)
      timer.adjustTime(5)
      timer.skip()

      expect(timer.isRunning.value).toBe(false)
    })
  })
})
