import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRestTimer } from '../../app/composables/useRestTimer'
import plugin from '../../app/plugins/restTimer'

const vibrate = vi.fn()
const add = vi.fn()

vi.hoisted(() => vi.stubGlobal('defineNuxtPlugin', (setup: unknown) => setup))

function setup() {
  return (plugin as unknown as () => { provide: { restTimer: ReturnType<typeof useRestTimer> } })().provide.restTimer
}

describe('restTimer plugin', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vibrate.mockClear()
    add.mockClear()
    vi.stubGlobal('useRestTimer', useRestTimer)
    vi.stubGlobal('useToast', () => ({ add }))
    vi.stubGlobal('navigator', { vibrate })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('vibrates and toasts when the rest ends on screen', () => {
    const timer = setup()

    timer.start(3)
    vi.advanceTimersByTime(3000)

    expect(vibrate).toHaveBeenCalledOnce()
    expect(add).toHaveBeenCalledOnce()
  })

  it('only toasts when the page wakes up long after the rest ended', () => {
    const timer = setup()

    timer.start(10)
    vi.setSystemTime(Date.now() + 45000)
    vi.advanceTimersByTime(1000)

    expect(vibrate).not.toHaveBeenCalled()
    expect(add).toHaveBeenCalledOnce()
  })

  it('still vibrates when an adjustment runs the rest past zero', () => {
    const timer = setup()

    timer.start(1)
    timer.adjustTime(-5)

    expect(vibrate).toHaveBeenCalledOnce()
  })
})
