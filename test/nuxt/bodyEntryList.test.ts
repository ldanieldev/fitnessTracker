import { describe, expect, it } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import type { MeasurementEntry, MeasurementType, SleepNap } from '../../shared/types/body'
import BodyEntryList from '../../app/components/body/BodyEntryList.vue'

const type: MeasurementType = {
  id: 4,
  key: 'sleep',
  name: 'Sleep',
  unit: 'h',
  precision: 1,
  direction: 'higher',
  builtIn: true,
  hidden: false,
  sortOrder: null
}
const entry = (id: number, measuredOn: string, value: number) =>
  ({ id, measuredOn, value, measuredAt: `${measuredOn}T12:00:00.000Z`, source: 'manual' }) as MeasurementEntry
const nap = (id: number, day: string): SleepNap => ({
  id,
  day,
  startAt: `${day}T19:31:00.000Z`,
  endAt: `${day}T20:49:00.000Z`,
  minutesAsleep: 64
})

describe('BodyEntryList naps', () => {
  it('shows a nap under its day without changing the deltas', async () => {
    const wrapper = await mountSuspended(BodyEntryList, {
      props: { type, entries: [entry(2, '2026-10-31', 8), entry(1, '2026-10-30', 5)], naps: [nap(9, '2026-10-31')] }
    })
    const days = wrapper.findAll('section')
    expect(days).toHaveLength(2)
    expect(days[0]!.find('[data-test="nap-row-9"]').text()).toContain('1h 4m')
    expect(days[1]!.find('[data-test^="nap-row-"]').exists()).toBe(false)
    expect(days[0]!.text()).toContain('+3')
  })

  it('gives a nap its own day when that day has no reading, in date order', async () => {
    const wrapper = await mountSuspended(BodyEntryList, {
      props: {
        type,
        entries: [entry(3, '2026-10-31', 8), entry(1, '2026-10-29', 5)],
        naps: [nap(9, '2026-10-30')]
      }
    })
    const headings = wrapper.findAll('h2').map((h) => h.text())
    expect(headings).toEqual(['Saturday, October 31 2026', 'Friday, October 30 2026', 'Thursday, October 29 2026'])
  })

  it('does not call an empty range empty when it holds a nap', async () => {
    const wrapper = await mountSuspended(BodyEntryList, {
      props: { type, entries: [], naps: [nap(9, '2026-10-30')] }
    })
    expect(wrapper.text()).not.toContain('No readings in this range')
  })
})
