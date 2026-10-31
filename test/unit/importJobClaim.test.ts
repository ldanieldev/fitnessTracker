import { beforeEach, describe, expect, it, vi } from 'vitest'

const ops: string[] = []
const sets: unknown[] = []
const results: unknown[][] = []

// Each awaited Drizzle chain records its op and resolves to the next canned result.
function query(op: string) {
  const chain = {
    from: () => chain,
    where: () => chain,
    returning: () => chain,
    set: (values: unknown) => {
      sets.push(values)
      return chain
    },
    then<A, B = never>(onfulfilled?: (value: unknown[]) => A, onrejected?: (reason: unknown) => B) {
      ops.push(op)
      return Promise.resolve(results.shift() ?? []).then(onfulfilled, onrejected)
    }
  }
  return chain
}

const fakeDb = {
  select: () => query('select'),
  update: () => query('update'),
  execute: async () => {
    ops.push('execute')
  },
  transaction: async (run: (tx: typeof fakeDb) => Promise<unknown>) => run(fakeDb)
}

vi.mock('../../server/utils/db', () => ({ db: fakeDb }))
vi.mock('../../server/utils/inngest/client', () => ({ inngest: { send: vi.fn() } }))

beforeEach(() => {
  ops.length = 0
  sets.length = 0
  results.length = 0
})

describe('claimRefusal', () => {
  it.each([
    ['restore', [], null],
    ['restore', [{ source: 'mymacros', status: 'running' }], 'busy'],
    ['restore', [{ source: 'fitnotes', status: 'running' }], 'busy'],
    ['restore', [{ source: 'restore', status: 'running' }], 'busy'],
    ['restore', [{ source: 'fitnotes', status: 'queued' }], null],
    ['fitnotes', [], null],
    ['fitnotes', [{ source: 'fitnotes', status: 'running' }], 'busy'],
    ['fitnotes', [{ source: 'fitnotes', status: 'queued' }], null],
    ['fitnotes', [{ source: 'mymacros', status: 'running' }], null],
    ['fitnotes', [{ source: 'restore', status: 'queued' }], 'restoring'],
    ['fitnotes', [{ source: 'restore', status: 'running' }], 'restoring'],
    ['mymacros', [], null],
    ['mymacros', [{ source: 'mymacros', status: 'running' }], null],
    ['mymacros', [{ source: 'fitnotes', status: 'running' }], null],
    ['mymacros', [{ source: 'restore', status: 'queued' }], 'restoring'],
    ['mymacros', [{ source: 'restore', status: 'running' }], 'restoring']
  ] as const)('%s with %j refuses with %s', async (source, others, refusal) => {
    const { claimRefusal } = await import('../../server/utils/importClaim')
    expect(claimRefusal(source, [...others])).toBe(refusal)
  })
})

describe('claimImportJob', () => {
  it('expires a stale queued restore without moving it to running', async () => {
    const { claimImportJob } = await import('../../server/utils/importClaim')
    results.push([{ status: 'queued', stale: true }])
    await expect(claimImportJob(fakeDb as never, 42, 7, 'restore')).resolves.toEqual({ outcome: 'expired' })
    expect(sets).toEqual([])
  })

  it('claims a queued restore that is not stale', async () => {
    const { claimImportJob } = await import('../../server/utils/importClaim')
    results.push([{ status: 'queued', stale: false }], [], [{ id: 42 }])
    await expect(claimImportJob(fakeDb as never, 42, 7, 'restore')).resolves.toMatchObject({ outcome: 'claimed' })
  })

  it.each(['fitnotes', 'mymacros'] as const)('still claims a stale queued %s job', async (source) => {
    const { claimImportJob } = await import('../../server/utils/importClaim')
    results.push([{ status: 'queued', stale: true }], [], [{ id: 42 }])
    await expect(claimImportJob(fakeDb as never, 42, 7, source)).resolves.toMatchObject({ outcome: 'claimed' })
    expect(sets).toEqual([{ status: 'running' }])
  })
})

describe('runMyMacrosImport', () => {
  it('refuses a job that is not queued for that user without touching anything else', async () => {
    const { runMyMacrosImport } = await import('../../server/utils/nutrition/mymacros/run')
    results.push([])
    await expect(runMyMacrosImport(fakeDb as never, 42, 7)).rejects.toThrow(
      'Import job 42 is not a queued My Macros+ import for user 7'
    )
    expect(ops).toEqual(['execute', 'select'])
    expect(sets).toEqual([])
  })

  it.each(['queued', 'running'])('marks a queued job failed while a restore is %s', async (status) => {
    const { runMyMacrosImport } = await import('../../server/utils/nutrition/mymacros/run')
    results.push([{ status: 'queued' }], [{ source: 'restore', status }])
    const message = 'A restore is running; try this import again when it finishes'
    await expect(runMyMacrosImport(fakeDb as never, 42, 7)).rejects.toThrow(message)
    expect(sets).toEqual([{ status: 'failed', error: message, payload: {} }])
  })
})

describe('runFitNotesImport', () => {
  it('refuses a job that belongs to someone else', async () => {
    const { runFitNotesImport } = await import('../../server/utils/workouts/fitnotes/run')
    results.push([])
    await expect(runFitNotesImport(42, 7)).rejects.toThrow('FitNotes import job 42 not found for user 7')
    expect(ops).toEqual(['select'])
  })

  it.each(['running', 'done', 'failed'])('refuses a %s job and leaves its status alone', async (status) => {
    const { runFitNotesImport } = await import('../../server/utils/workouts/fitnotes/run')
    results.push([{ id: 42, userId: 7, status, payload: {} }], [{ status }])
    await expect(runFitNotesImport(42, 7)).rejects.toThrow('FitNotes import job 42 is not queued')
    expect(ops).toEqual(['select', 'execute', 'select'])
    expect(sets).toEqual([])
  })

  it('marks a queued job failed when another import of the same user is running', async () => {
    const { runFitNotesImport } = await import('../../server/utils/workouts/fitnotes/run')
    results.push(
      [{ id: 42, userId: 7, status: 'queued', payload: {} }],
      [{ status: 'queued' }],
      [{ source: 'fitnotes', status: 'running' }]
    )
    await expect(runFitNotesImport(42, 7)).rejects.toThrow('Another FitNotes import is still running')
    expect(ops).toEqual(['select', 'execute', 'select', 'select', 'update'])
    expect(sets).toEqual([
      {
        status: 'failed',
        error: 'Another FitNotes import is still running; try again when it finishes',
        payload: {}
      }
    ])
  })

  it.each(['queued', 'running'])('marks a queued job failed while a restore is %s', async (status) => {
    const { runFitNotesImport } = await import('../../server/utils/workouts/fitnotes/run')
    results.push(
      [{ id: 42, userId: 7, status: 'queued', payload: {} }],
      [{ status: 'queued' }],
      [{ source: 'restore', status }]
    )
    const message = 'A restore is running; try this import again when it finishes'
    await expect(runFitNotesImport(42, 7)).rejects.toThrow(message)
    expect(sets).toEqual([{ status: 'failed', error: message, payload: {} }])
  })
})
