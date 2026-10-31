import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const ROW_VALUE = 'my private note'

const log = vi.hoisted(() => {
  const l = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: () => l }
  return l
})
const applyRestore = vi.hoisted(() => vi.fn())
const rebuildUserRollups = vi.hoisted(() => vi.fn())

const ops: string[] = []
const sets: Array<Record<string, unknown>> = []
const results: unknown[][] = []

// Each awaited Drizzle chain records its client and op, then resolves to the next canned result.
function query(client: string, op: string) {
  const chain = {
    from: () => chain,
    where: () => chain,
    returning: () => chain,
    set: (values: Record<string, unknown>) => {
      sets.push(values)
      return chain
    },
    then<A, B = never>(onfulfilled?: (value: unknown[]) => A, onrejected?: (reason: unknown) => B) {
      ops.push(`${client}.${op}`)
      return Promise.resolve(results.shift() ?? []).then(onfulfilled, onrejected)
    }
  }
  return chain
}

function client(name: string) {
  return {
    select: () => query(name, 'select'),
    update: () => query(name, 'update'),
    execute: async () => {
      ops.push(`${name}.lock`)
    }
  }
}

const tx = client('tx')
const fakeDb = {
  ...client('db'),
  transaction: async (run: (tx: unknown) => Promise<unknown>) => {
    ops.push('begin')
    try {
      const out = await run(tx)
      ops.push('commit')
      return out
    } catch (err) {
      ops.push('rollback')
      throw err
    }
  }
}

vi.mock('../../server/utils/db', () => ({ db: fakeDb }))
vi.mock('../../server/utils/logger', () => ({ logger: log }))
vi.mock('../../server/utils/inngest/client', () => ({ inngest: { send: vi.fn() } }))
vi.mock('../../server/utils/restore/apply', () => ({ applyRestore }))
vi.mock('../../server/utils/workouts/rollups', () => ({ rebuildUserRollups }))

const EXPORTED_AT = '2026-10-31T10:00:00.000Z'
let payload: Record<string, unknown>

beforeAll(async () => {
  const { EXPORT_FORMAT, EXPORT_VERSION, accountTables } = await import('../../server/utils/export/account')
  const tableNames = Object.keys(accountTables(0))
  payload = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: EXPORTED_AT,
    tables: Object.fromEntries(tableNames.map((name) => [name, name === 'users' ? [{ id: 1 }] : []])),
    reference: Object.fromEntries(
      [
        'nutrients',
        'muscles',
        'equipment',
        'food_sources',
        'exercise_categories',
        'measurement_types',
        'exercises',
        'exercise_muscles',
        'exercise_equipment',
        'foods',
        'food_servings',
        'food_nutrients'
      ].map((name) => [name, []])
    )
  }
})
const applied = { rows: 3, exercisesCreated: 0, foodsCreated: 1, snapshotItemsDropped: 0 }
const restored = { ...applied, rollups: 'done' }

function queuedJob() {
  results.push([{ id: 42 }], [{ status: 'queued' }], [], [{ id: 42, userId: 7, payload }])
}

function queryError() {
  const pgError = Object.assign(new Error(`invalid input syntax: "${ROW_VALUE}"`), {
    code: '23514',
    table: 'users',
    constraint: 'users_week_start_check',
    detail: `Failing row contains (${ROW_VALUE}).`
  })
  return Object.assign(new Error(`Failed query: insert\nparams: ${ROW_VALUE}`), { cause: pgError })
}

beforeEach(() => {
  vi.clearAllMocks()
  ops.length = 0
  sets.length = 0
  results.length = 0
  applyRestore.mockImplementation(async () => {
    ops.push('apply')
    return applied
  })
  rebuildUserRollups.mockImplementation(async () => {
    ops.push('rollups')
    return { rows: 2 }
  })
})

async function run() {
  const { runRestore } = await import('../../server/utils/restore/run')
  return runRestore(42, 7)
}

describe('runRestore', () => {
  it('commits the claim first, then applies and writes done in one transaction, then rebuilds rollups', async () => {
    queuedJob()
    await expect(run()).resolves.toEqual(restored)
    expect(ops).toEqual([
      'db.select',
      'begin',
      'tx.lock',
      'tx.select',
      'tx.select',
      'tx.update',
      'commit',
      'begin',
      'apply',
      'tx.update',
      'commit',
      'rollups',
      'db.update'
    ])
    expect(sets).toEqual([
      { status: 'running' },
      { status: 'done', result: applied, payload: {} },
      { result: restored }
    ])
    expect(applyRestore).toHaveBeenCalledWith(tx, 7, expect.objectContaining({ exportedAt: EXPORTED_AT }))
  })

  it('refuses a job that belongs to someone else', async () => {
    results.push([])
    await expect(run()).rejects.toThrow('Restore job 42 not found for user 7')
    expect(ops).toEqual(['db.select'])
  })

  it.each(['running', 'done', 'failed'])('refuses a %s job and leaves its status alone', async (status) => {
    results.push([{ id: 42 }], [{ status }])
    await expect(run()).rejects.toThrow('Restore job 42 is not queued')
    expect(sets).toEqual([])
    expect(applyRestore).not.toHaveBeenCalled()
  })

  it('fails a queued job past the hour with its expiry message, without applying it', async () => {
    const { RESTORE_EXPIRED } = await import('../../server/utils/importClaim')
    results.push([{ id: 42 }], [{ status: 'queued', stale: true }])
    await expect(run()).rejects.toThrow(RESTORE_EXPIRED)
    expect(RESTORE_EXPIRED).toContain('expired')
    expect(RESTORE_EXPIRED).toContain('nothing changed')
    expect(sets).toEqual([{ status: 'failed', error: RESTORE_EXPIRED, payload: {} }])
    expect(applyRestore).not.toHaveBeenCalled()
    expect(rebuildUserRollups).not.toHaveBeenCalled()
  })

  it.each(['mymacros', 'fitnotes', 'restore'])('fails a queued job untouched while a %s job runs', async (source) => {
    results.push([{ id: 42 }], [{ status: 'queued' }], [{ source, status: 'running' }])
    await expect(run()).rejects.toThrow('Another import or restore is still running')
    expect(sets).toEqual([
      { status: 'failed', error: 'Another import or restore is still running; try again when it finishes', payload: {} }
    ])
    expect(applyRestore).not.toHaveBeenCalled()
    expect(rebuildUserRollups).not.toHaveBeenCalled()
  })

  it('passes a row-level message through to the job', async () => {
    const { RestoreRowError } = await import('../../server/utils/restore/rowError')
    const message = 'workout_sets.entryId points at a workout_entries row not in this file'
    applyRestore.mockRejectedValue(new RestoreRowError(message, 'workout_sets'))
    queuedJob()
    await expect(run()).rejects.toThrow()
    expect(ops).toContain('rollback')
    expect(sets.at(-1)).toEqual({ status: 'failed', error: message, payload: {} })
    expect(rebuildUserRollups).not.toHaveBeenCalled()
  })

  it('stores a generic message for a query error and keeps row values out of the log', async () => {
    const { wasReported } = await import('../../server/utils/inngest/reported')
    applyRestore.mockRejectedValue(queryError())
    queuedJob()

    const thrown = (await run().catch((err: unknown) => err)) as Error

    expect(sets.at(-1)).toEqual({ status: 'failed', error: 'The restore failed', payload: {} })
    expect(JSON.stringify(sets)).not.toContain(ROW_VALUE)
    expect(wasReported(thrown)).toBe(true)
    const [fields, message] = log.error.mock.calls[0]!
    expect(message).toBe('import job failed')
    expect(fields).toMatchObject({ jobId: 42, userId: 7, source: 'restore' })
    expect(fields.err).toBe(thrown)
    expect(fields.err.cause).toBeUndefined()
    expect(`${thrown.message}\n${thrown.stack}`).not.toContain(ROW_VALUE)
    expect(thrown.message).toContain('23514')
    expect(thrown.message).toContain('users_week_start_check')
    expect(Object.keys(thrown)).toEqual([])
  })

  it('logs a row-level failure by table, without the message that quotes the file', async () => {
    const { RestoreRowError } = await import('../../server/utils/restore/rowError')
    applyRestore.mockRejectedValue(new RestoreRowError(`Restore needs nutrients "${ROW_VALUE}"`, 'nutrients'))
    queuedJob()
    const thrown = (await run().catch((err: unknown) => err)) as Error
    expect(`${thrown.message}\n${thrown.stack}`).not.toContain(ROW_VALUE)
    expect(thrown.message).toContain('nutrients')
  })

  it('stores a row error from a real file value without that value', async () => {
    const { transformRow } = await import('../../server/utils/restore/transform')
    const { RESTORE_TABLES } = await import('../../server/utils/restore/tables')
    const spec = RESTORE_TABLES.find((table) => table.name === 'food_servings')!
    applyRestore.mockImplementation(async () => transformRow(spec, { id: 1, foodId: ROW_VALUE }, new Map(), 7))
    queuedJob()
    await expect(run()).rejects.toThrow()
    expect(sets.at(-1)).toEqual({
      status: 'failed',
      error: 'food_servings.foodId points at a foods row not in this file',
      payload: {}
    })
  })

  it('drops the frames of a wrapped error with no SQLSTATE, since its text can hold a line like a frame', async () => {
    const multiLine = Object.assign(new Error(`Failed query: insert\nparams: x\n    at ${ROW_VALUE}`), {
      cause: new Error('connection lost')
    })
    multiLine.stack = multiLine.message
    applyRestore.mockRejectedValue(multiLine)
    queuedJob()
    const thrown = (await run().catch((err: unknown) => err)) as Error
    expect(`${thrown.message}\n${thrown.stack}`).not.toContain(ROW_VALUE)
  })

  it('stores a generic message for a programming error and keeps its frames', async () => {
    applyRestore.mockRejectedValue(new TypeError('boom'))
    queuedJob()
    const thrown = (await run().catch((err: unknown) => err)) as Error
    expect(sets.at(-1)).toMatchObject({ error: 'The restore failed' })
    expect(thrown.message).toContain('TypeError')
    expect(thrown.stack).toContain('restoreRun.test')
  })

  it('fails a queued job whose stored payload no longer parses, before opening the transaction', async () => {
    results.push([{ id: 42 }], [{ status: 'queued' }], [], [{ id: 42, userId: 7, payload: {} }])
    await expect(run()).rejects.toThrow()
    expect(sets.at(-1)).toEqual({ status: 'failed', error: 'The restore failed', payload: {} })
    expect(applyRestore).not.toHaveBeenCalled()
  })

  it('rethrows when the failed status cannot be written', async () => {
    applyRestore.mockRejectedValue(new TypeError('boom'))
    queuedJob()
    const update = fakeDb.update
    fakeDb.update = () => {
      const chain = query('db', 'update')
      return { ...chain, set: () => ({ where: () => Promise.reject(new Error('db down')) }) } as never
    }
    try {
      await expect(run()).rejects.toThrow('TypeError')
    } finally {
      fakeDb.update = update
    }
    expect(log.error.mock.calls.map((call) => call[1])).toEqual([
      'import job failed',
      'failed import job not marked failed'
    ])
  })

  it('keeps the job done with a warning when the rollup rebuild fails', async () => {
    const err = new Error('rollups down')
    rebuildUserRollups.mockRejectedValue(err)
    queuedJob()

    const result = await run()

    expect(result.warning).toEqual(expect.any(String))
    expect(result).toMatchObject({ ...applied, rollups: 'failed' })
    expect(sets).toEqual([
      { status: 'running' },
      { status: 'done', result: applied, payload: {} },
      { result: { ...applied, rollups: 'failed', warning: result.warning } }
    ])
    expect(log.error.mock.calls[0]![1]).toBe('restore rollup rebuild failed')
  })

  it('still resolves when the marker cannot be stored', async () => {
    rebuildUserRollups.mockRejectedValue(new Error('rollups down'))
    queuedJob()
    const update = fakeDb.update
    fakeDb.update = () => {
      const chain = query('db', 'update')
      return { ...chain, set: () => ({ where: () => Promise.reject(new Error('db down')) }) } as never
    }
    try {
      await expect(run()).resolves.toMatchObject({ ...applied, rollups: 'failed' })
    } finally {
      fakeDb.update = update
    }
    expect(log.error.mock.calls.map((call) => call[1])).toEqual([
      'restore rollup rebuild failed',
      'restore rollup marker not stored'
    ])
  })
})
