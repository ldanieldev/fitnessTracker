import { describe, expect, it } from 'vitest'
import { formatNapLength, isNap } from '../../shared/utils/sleepNaps'

describe('isNap', () => {
  it('trusts Google when the session is not main sleep', () => {
    expect(isNap({ mainSleep: false, minutesAsleep: 400 })).toBe(true)
  })

  it('treats a short session as a nap even when it is the day\'s only sleep', () => {
    expect(isNap({ mainSleep: true, minutesAsleep: 64 })).toBe(true)
    expect(isNap({ mainSleep: true, minutesAsleep: 179 })).toBe(true)
  })

  it('leaves a full night alone', () => {
    expect(isNap({ mainSleep: true, minutesAsleep: 180 })).toBe(false)
  })
})

describe('formatNapLength', () => {
  it('uses hours and minutes', () => {
    expect(formatNapLength(64)).toBe('1h 4m')
    expect(formatNapLength(120)).toBe('2h')
    expect(formatNapLength(45)).toBe('45m')
  })
})
