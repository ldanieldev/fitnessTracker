import { beforeEach, describe, expect, it, vi } from 'vitest'

const log = vi.hoisted(() => ({ error: vi.fn() }))
const send = vi.hoisted(() => vi.fn())
const sets = vi.hoisted(() => [] as unknown[])

vi.mock('../../server/utils/logger', () => ({ logger: log }))
vi.mock('../../server/utils/inngest/client', () => ({ inngest: { send } }))
vi.mock('../../server/utils/db', () => ({
  db: {
    update: () => ({
      set: (values: unknown) => {
        sets.push(values)
        return { where: async () => [] }
      }
    })
  }
}))

beforeEach(() => {
  vi.clearAllMocks()
  sets.length = 0
})

describe('queueRestore', () => {
  it('sends the event with ids only', async () => {
    const { queueRestore } = await import('../../server/utils/restore/queue')
    await queueRestore(42, 7)
    expect(send).toHaveBeenCalledWith({ name: 'restore/account.requested', data: { jobId: 42, userId: 7 } })
    expect(sets).toEqual([])
  })

  it('marks the job failed, clears the payload and rethrows when the event cannot be sent', async () => {
    const { queueRestore } = await import('../../server/utils/restore/queue')
    const err = new Error('inngest down')
    send.mockRejectedValue(err)
    await expect(queueRestore(42, 7)).rejects.toBe(err)
    expect(sets).toEqual([{ status: 'failed', error: 'Could not queue the restore job', payload: {} }])
    expect(log.error).toHaveBeenCalledWith(
      { err, jobId: 42, userId: 7, source: 'restore', sentryCaptured: true },
      'import job not queued'
    )
  })
})
