import type { Page } from '@playwright/test'
import { sql } from 'drizzle-orm'
import { expect, test } from '@nuxt/test-utils/playwright'
import { withAdminDb } from './adminDb'
import { apiFetch, makeUser, registerViaApi, tokenFetch, uniquePrefix, type TestUser } from './helpers'
import {
  FITNOTES_CSV,
  forksOutsideFile,
  MYMACROS_FILE,
  normalize,
  seedAccount,
  seedMyMacrosImport,
  seedRivalSingletons,
  type AccountExport,
  type Row
} from './restoreSeed'
import { RESTORE_MAX_BYTES } from '../../shared/utils/restoreLimits'

interface RestoreJob {
  id: number
  status: string
  result: Record<string, unknown> | null
  error: string | null
  warning: string | null
}

type Goto = (url: string, opts?: { waitUntil: 'hydration' }) => Promise<unknown>

async function currentUserId(page: Page) {
  return (await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')).json.user.id
}

async function signIn(page: Page, goto: Goto) {
  await goto('/', { waitUntil: 'hydration' })
  await registerViaApi(page, makeUser())
  return currentUserId(page)
}

async function exportFile(page: Page) {
  return (await apiFetch<AccountExport>(page, 'GET', '/api/export')).json
}

async function queue(page: Page, file: unknown) {
  return apiFetch<{ jobId: number }>(page, 'POST', '/api/settings/restore', file)
}

async function runJob(page: Page, jobId: number) {
  return apiFetch(page, 'POST', '/api/settings/_test/run-restore', { jobId })
}

async function job(page: Page, jobId: number) {
  return apiFetch<RestoreJob>(page, 'GET', `/api/settings/restore/${jobId}`)
}

async function setJobs(userId: number, change: ReturnType<typeof sql>) {
  await withAdminDb((db) => db.execute(sql`update app.import_jobs set ${change} where user_id = ${userId}`))
}

async function sessionEpoch(userId: number) {
  return withAdminDb(async (db) => {
    const { rows } = await db.execute(sql`select session_epoch from app.users where id = ${userId}`)
    return rows[0]!.session_epoch
  })
}

async function storedPayload(jobId: number) {
  return withAdminDb(async (db) => {
    const { rows } = await db.execute(sql`select payload from app.import_jobs where id = ${jobId}`)
    return rows[0]!.payload
  })
}

test('preview summarizes a real export and refuses every bad file with a 400', async ({ page, goto }) => {
  await signIn(page, goto)
  await apiFetch(page, 'PUT', '/api/days/2026-10-04/note', { note: 'event day' })
  const file = await exportFile(page)

  const preview = await apiFetch(page, 'POST', '/api/settings/restore/preview', file)
  expect(preview.status).toBe(200)
  expect(preview.json).toEqual({
    exportedAt: file.exportedAt,
    workouts: 0,
    sets: 0,
    diaryDays: 0,
    foods: 0,
    measurements: 0
  })

  const { nutrients: _nutrients, ...partialReference } = file.reference
  const { foods: _foods, ...partialTables } = file.tables
  const refusals: Array<[string, unknown, string]> = [
    ['wrong format', { ...file, format: 'nope' }, 'This isn\'t a My Fitness Journal export'],
    ['older', { ...file, version: 1 }, 'This export is from an older version. Take a new export and try again.'],
    ['newer', { ...file, version: 3 }, 'This export is newer than this app. Update the app and try again.'],
    [
      'range',
      { ...file, range: { from: '2026-01-01', to: null } },
      'This export covers a date range, so it can\'t restore a whole account'
    ],
    ['null range', { ...file, range: null }, 'This export covers a date range, so it can\'t restore a whole account'],
    ['missing table', { ...file, tables: partialTables }, 'This export is incomplete'],
    ['missing reference', { ...file, reference: partialReference }, 'This export is incomplete'],
    ['no users row', { ...file, tables: { ...file.tables, users: [] } }, 'This export is incomplete'],
    [
      'two users rows',
      { ...file, tables: { ...file.tables, users: [...file.tables.users!, ...file.tables.users!] } },
      'This export is incomplete'
    ],
    ['bad row', { ...file, tables: { ...file.tables, foods: [null] } }, 'This export is incomplete'],
    [
      'unknown table',
      { ...file, tables: { ...file.tables, surprise: [] } },
      'This export doesn\'t match this version of the app'
    ]
  ]
  for (const [name, body, message] of refusals) {
    for (const path of ['/api/settings/restore/preview', '/api/settings/restore']) {
      const res = await page.evaluate(
        async ({ path, body }) => {
          const res = await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
          })
          return { status: res.status, text: res.statusText, json: await res.json() }
        },
        { path, body }
      )
      expect(res.status, `${name} ${path}`).toBe(400)
      expect(res.json.statusMessage ?? res.json.message, name).toBe(message)
    }
  }

  await apiFetch(page, 'DELETE', '/api/_auth/session')
  expect((await apiFetch(page, 'POST', '/api/settings/restore/preview', file)).status).toBe(401)
  expect((await queue(page, file)).status).toBe(401)
  expect((await job(page, 1)).status).toBe(401)
})

test('an access token gets a 403 from every restore route', async ({ page, goto, playwright }) => {
  await signIn(page, goto)
  const base = new URL(page.url()).origin
  const file = await exportFile(page)
  const queued = await queue(page, file)
  const created = await apiFetch<{ token: string }>(page, 'POST', '/api/tokens', { name: uniquePrefix('tok') })
  const ctx = await playwright.request.newContext()
  try {
    const token = created.json.token
    expect((await tokenFetch(ctx, base, token, 'POST', '/api/settings/restore/preview', file)).status).toBe(403)
    expect((await tokenFetch(ctx, base, token, 'POST', '/api/settings/restore', file)).status).toBe(403)
    const run = await tokenFetch(ctx, base, token, 'POST', '/api/settings/_test/run-restore', {
      jobId: queued.json.jobId
    })
    expect(run.status).toBe(403)
    const status = await tokenFetch(ctx, base, token, 'GET', `/api/settings/restore/${queued.json.jobId}`)
    expect(status.status).toBe(403)
    const cancel = await tokenFetch(ctx, base, token, 'DELETE', `/api/settings/restore/${queued.json.jobId}`)
    expect(cancel.status).toBe(403)
  } finally {
    await ctx.dispose()
  }
})

test('a second job is refused while one is queued or running, until the first goes stale', async ({ page, goto }) => {
  const userId = await signIn(page, goto)
  const file = await exportFile(page)

  const first = await queue(page, file)
  expect(first.status).toBe(201)
  expect((await job(page, first.json.jobId)).json).toEqual({
    id: first.json.jobId,
    status: 'queued',
    result: null,
    error: null,
    warning: null
  })
  expect((await queue(page, file)).status).toBe(409)

  await setJobs(userId, sql`status = 'running'`)
  expect((await queue(page, file)).status).toBe(409)

  await setJobs(userId, sql`updated_at = now() - interval '2 hours'`)
  expect((await queue(page, file)).status).toBe(201)
})

test('a queued restore past the hour is refused and changes nothing, and a fresh one runs', async ({ page, goto }) => {
  const userId = await signIn(page, goto)
  await apiFetch(page, 'PUT', '/api/days/2026-10-04/note', { note: 'in the file' })
  const file = await exportFile(page)
  await apiFetch(page, 'PUT', '/api/days/2026-10-05/note', { note: 'newer than the file' })
  const before = await exportFile(page)

  const stale = (await queue(page, file)).json.jobId
  await setJobs(userId, sql`updated_at = now() - interval '61 minutes'`)
  expect((await runJob(page, stale)).ok).toBe(false)

  expect((await job(page, stale)).json).toMatchObject({
    status: 'failed',
    error: 'This restore expired before it finished, so nothing changed. Upload the file again.',
    result: null
  })
  expect(await storedPayload(stale)).toEqual({})
  expect(withoutExportedAt(await exportFile(page))).toEqual(withoutExportedAt(before))

  const fresh = (await queue(page, file)).json.jobId
  await setJobs(userId, sql`updated_at = now() - interval '59 minutes'`)
  expect((await runJob(page, fresh)).status).toBe(200)
  expect((await job(page, fresh)).json.status).toBe('done')
  expect((await exportFile(page)).tables.day_notes!.map((n) => n.body)).toEqual(['in the file'])
})

for (const status of ['queued', 'running']) {
  test(`a new restore empties a stale ${status} job, and leaves other accounts' jobs alone`, async ({ page, goto }) => {
    const otherUser = await signIn(page, goto)
    const file = await exportFile(page)
    const otherJob = (await queue(page, file)).json.jobId
    await setJobs(otherUser, sql`updated_at = now() - interval '2 hours'`)

    await apiFetch(page, 'DELETE', '/api/_auth/session')
    await registerViaApi(page, makeUser())
    const userId = await currentUserId(page)
    const stale = (await queue(page, file)).json.jobId
    await setJobs(userId, sql`status = ${status}, updated_at = now() - interval '2 hours'`)
    expect(await storedPayload(stale)).toMatchObject({ exportedAt: file.exportedAt })

    const next = (await queue(page, file)).json.jobId
    expect((await job(page, stale)).json).toMatchObject({
      status: 'failed',
      error: 'This restore expired before it finished, so nothing changed. Upload the file again.'
    })
    expect(await storedPayload(stale)).toEqual({})
    expect(await storedPayload(next)).toMatchObject({ exportedAt: file.exportedAt })
    expect(await storedPayload(otherJob)).toMatchObject({ exportedAt: file.exportedAt })
  })
}

test('a stale queued FitNotes job still runs', async ({ page, goto }) => {
  const userId = await signIn(page, goto)
  const created = await apiFetch<{ jobId: number }>(page, 'POST', '/api/workouts/import/fitnotes', {
    csv: FITNOTES_CSV
  })
  await setJobs(userId, sql`updated_at = now() - interval '2 hours'`)
  const run = await apiFetch(page, 'POST', '/api/workouts/_test/run-fitnotes-import', { jobId: created.json.jobId })
  expect(run.status).toBe(200)
})

test('a queued FitNotes job blocks a restore too', async ({ page, goto }) => {
  const userId = await signIn(page, goto)
  const file = await exportFile(page)
  await withAdminDb((db) =>
    db.execute(sql`insert into app.import_jobs (user_id, source, status, file_count, payload)
      values (${userId}, 'fitnotes', 'queued', 1, '{}')`)
  )
  expect((await queue(page, file)).status).toBe(409)
})

test('two simultaneous uploads create one job', async ({ page, goto }) => {
  await signIn(page, goto)
  const file = await exportFile(page)
  const statuses = await page.evaluate(async (body) => {
    const post = () =>
      fetch('/api/settings/restore', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      }).then((res) => res.status)
    return Promise.all([post(), post(), post()])
  }, file)
  expect(statuses.sort()).toEqual([201, 409, 409])
})

test('cancelling a queued restore fails it, clears its file and frees the next upload', async ({ page, goto }) => {
  const userId = await signIn(page, goto)
  const file = await exportFile(page)
  const first = await queue(page, file)
  const url = `/api/settings/restore/${first.json.jobId}`

  expect((await apiFetch(page, 'DELETE', `/api/nutrition/import/mymacros/${first.json.jobId}`)).status).toBe(404)
  expect((await apiFetch(page, 'DELETE', url)).status).toBe(200)
  expect((await job(page, first.json.jobId)).json).toMatchObject({
    status: 'failed',
    error: 'Cancelled before it started, so nothing changed.'
  })
  expect(await storedPayload(first.json.jobId)).toEqual({})
  expect((await apiFetch(page, 'DELETE', url)).status).toBe(409)

  const second = await queue(page, file)
  expect(second.status).toBe(201)
  await setJobs(userId, sql`status = 'running'`)
  expect((await apiFetch(page, 'DELETE', `/api/settings/restore/${second.json.jobId}`)).status).toBe(409)
})

test('a cancelled FitNotes job never runs, even if its event arrives late', async ({ page, goto }) => {
  await signIn(page, goto)
  const created = await apiFetch<{ jobId: number }>(page, 'POST', '/api/workouts/import/fitnotes', {
    csv: FITNOTES_CSV
  })
  const url = `/api/workouts/import/fitnotes/${created.json.jobId}`
  expect((await apiFetch(page, 'DELETE', url)).status).toBe(200)
  await apiFetch(page, 'POST', '/api/workouts/_test/run-fitnotes-import', { jobId: created.json.jobId })
  expect((await apiFetch<{ status: string }>(page, 'GET', url)).json.status).toBe('failed')
  const sessions = await apiFetch<unknown[]>(page, 'GET', '/api/workouts/sessions')
  expect(sessions.json).toHaveLength(0)
})

test('job ids stay with their owner and their source', async ({ page, goto }) => {
  await signIn(page, goto)
  const queued = await queue(page, await exportFile(page))
  const { jobId } = queued.json
  expect((await job(page, jobId)).status).toBe(200)
  expect((await apiFetch(page, 'GET', `/api/nutrition/import/mymacros/${jobId}`)).status).toBe(404)
  expect((await apiFetch(page, 'GET', `/api/workouts/import/fitnotes/${jobId}`)).status).toBe(404)

  await apiFetch(page, 'DELETE', '/api/_auth/session')
  await registerViaApi(page, makeUser())
  expect((await job(page, jobId)).status).toBe(404)
  expect((await runJob(page, jobId)).status).toBe(404)
})

test('a job restores the file, clears its payload, runs once and refreshes the session', async ({ page, goto }) => {
  await signIn(page, goto)
  await apiFetch(page, 'PUT', '/api/days/2026-10-04/note', { note: 'kept in the file' })
  const file = await exportFile(page)
  file.tables.users![0]!.name = 'Restored Name'
  await apiFetch(page, 'PUT', '/api/days/2026-10-05/note', { note: 'made after the export' })

  const queued = await queue(page, file)
  expect((await storedPayload(queued.json.jobId)) as AccountExport).toMatchObject({ exportedAt: file.exportedAt })
  const run = await runJob(page, queued.json.jobId)
  expect(run.status).toBe(200)

  const before = await apiFetch<{ user: { name: string } }>(page, 'GET', '/api/_auth/session')
  expect(before.json.user.name).not.toBe('Restored Name')
  const done = await job(page, queued.json.jobId)
  expect(done.json).toMatchObject({ status: 'done', error: null, warning: null })
  expect(done.json.result).toMatchObject({ rows: expect.any(Number) })
  const after = await apiFetch<{ user: { name: string } }>(page, 'GET', '/api/_auth/session')
  expect(after.json.user.name).toBe('Restored Name')
  expect(after.json.user).not.toHaveProperty('password')

  expect(await storedPayload(queued.json.jobId)).toEqual({})
  const notes = (await exportFile(page)).tables.day_notes!
  expect(notes.map((n) => n.body)).toEqual(['kept in the file'])

  expect((await runJob(page, queued.json.jobId)).status).toBe(500)
  expect((await job(page, queued.json.jobId)).json.status).toBe('done')
})

test('a damaged file fails the job with its message and leaves the account alone', async ({ page, goto }) => {
  await signIn(page, goto)
  await apiFetch(page, 'PUT', '/api/days/2026-10-04/note', { note: 'still here' })
  const file = await exportFile(page)
  file.tables.food_servings = [{ id: 1, foodId: 99999999 }]

  const queued = await queue(page, file)
  expect((await runJob(page, queued.json.jobId)).ok).toBe(false)

  expect((await job(page, queued.json.jobId)).json).toMatchObject({
    status: 'failed',
    error: 'food_servings.foodId points at a foods row not in this file',
    result: null
  })
  expect(await storedPayload(queued.json.jobId)).toEqual({})
  expect((await exportFile(page)).tables.day_notes!.map((n) => n.body)).toEqual(['still here'])
})

test('a row error stores no file value, and a NUL in the file is refused up front', async ({ page, goto }) => {
  await signIn(page, goto)
  const file = await exportFile(page)
  const damaged = { ...file, tables: { ...file.tables, food_servings: [{ id: 1, foodId: 'private' }] } }
  const queued = await queue(page, damaged)
  expect((await runJob(page, queued.json.jobId)).ok).toBe(false)
  expect((await job(page, queued.json.jobId)).json.error).toBe(
    'food_servings.foodId points at a foods row not in this file'
  )

  const withNul = { ...file, tables: { ...file.tables, day_notes: [{ id: 1, body: 'a\0b' }] } }
  const preview = await apiFetch(page, 'POST', '/api/settings/restore/preview', withNul)
  expect(preview.status).toBe(400)
  expect((await queue(page, withNul)).status).toBe(400)
})

test('a database refusal stores the generic message, not the row', async ({ page, goto }) => {
  await signIn(page, goto)
  await apiFetch(page, 'PUT', '/api/days/2026-10-04/note', { note: 'still here' })
  const file = await exportFile(page)
  file.tables.users![0]!.weekStart = 9

  const queued = await queue(page, file)
  expect((await runJob(page, queued.json.jobId)).ok).toBe(false)

  expect((await job(page, queued.json.jobId)).json).toMatchObject({ status: 'failed', error: 'The restore failed' })
  expect((await exportFile(page)).tables.day_notes!.map((n) => n.body)).toEqual(['still here'])
})

test('a job refuses to start while another of any source is running, and a stale one does not block', async ({
  page,
  goto
}) => {
  const userId = await signIn(page, goto)
  const file = await exportFile(page)
  const queued = await queue(page, file)
  const insertRunning = (age: ReturnType<typeof sql>) =>
    withAdminDb((db) =>
      db.execute(sql`insert into app.import_jobs (user_id, source, status, file_count, payload, updated_at)
        values (${userId}, 'mymacros', 'running', 1, '{}', now() - ${age})`)
    )

  await insertRunning(sql`interval '2 hours'`)
  expect((await runJob(page, queued.json.jobId)).status).toBe(200)

  const second = await queue(page, file)
  await insertRunning(sql`interval '1 minute'`)
  expect((await runJob(page, second.json.jobId)).ok).toBe(false)
  expect((await job(page, second.json.jobId)).json).toMatchObject({
    status: 'failed',
    error: 'Another import or restore is still running; try again when it finishes'
  })
})

async function insertRestore(userId: number, status: string, age: ReturnType<typeof sql>) {
  await withAdminDb((db) =>
    db.execute(sql`insert into app.import_jobs (user_id, source, status, file_count, payload, updated_at)
      values (${userId}, 'restore', ${status}, 1, '{}', now() - ${age})`)
  )
}

const IMPORT_REFUSED = 'A restore is running; try this import again when it finishes'

for (const status of ['queued', 'running']) {
  test(`a FitNotes job is refused while a restore is ${status}, and a stale restore does not block`, async ({
    page,
    goto
  }) => {
    const userId = await signIn(page, goto)
    const post = () => apiFetch<{ jobId: number }>(page, 'POST', '/api/workouts/import/fitnotes', { csv: FITNOTES_CSV })
    const run = (jobId: number) => apiFetch(page, 'POST', '/api/workouts/_test/run-fitnotes-import', { jobId })

    await insertRestore(userId, status, sql`interval '1 minute'`)
    const refused = (await post()).json.jobId
    expect((await run(refused)).ok).toBe(false)
    const row = await apiFetch(page, 'GET', `/api/workouts/import/fitnotes/${refused}`)
    expect(row.json).toMatchObject({ status: 'failed', error: IMPORT_REFUSED })
    expect(await storedPayload(refused)).toEqual({})

    await setJobs(userId, sql`updated_at = now() - interval '2 hours'`)
    expect((await run((await post()).json.jobId)).status).toBe(200)
  })

  test(`a My Macros job is refused while a restore is ${status}, and a stale restore does not block`, async ({
    page,
    goto
  }) => {
    const userId = await signIn(page, goto)
    const post = () =>
      apiFetch<{ jobId: number }>(page, 'POST', '/api/nutrition/_test/import-job', { files: [MYMACROS_FILE] })
    const run = (jobId: number) => apiFetch(page, 'POST', '/api/nutrition/_test/run-import', { jobId })

    await insertRestore(userId, status, sql`interval '1 minute'`)
    const refused = (await post()).json.jobId
    expect((await run(refused)).ok).toBe(false)
    const row = await apiFetch(page, 'GET', `/api/nutrition/import/mymacros/${refused}`)
    expect(row.json).toMatchObject({ status: 'failed', error: IMPORT_REFUSED })
    expect(await storedPayload(refused)).toEqual({})

    await setJobs(userId, sql`updated_at = now() - interval '2 hours'`)
    expect((await run((await post()).json.jobId)).status).toBe(200)
  })
}

test('a restore refuses to start while a FitNotes import is running', async ({ page, goto }) => {
  const userId = await signIn(page, goto)
  const queued = await queue(page, await exportFile(page))
  await withAdminDb((db) =>
    db.execute(sql`insert into app.import_jobs (user_id, source, status, file_count, payload)
      values (${userId}, 'fitnotes', 'running', 1, '{}')`)
  )
  expect((await runJob(page, queued.json.jobId)).ok).toBe(false)
  expect((await job(page, queued.json.jobId)).json).toMatchObject({
    status: 'failed',
    error: 'Another import or restore is still running; try again when it finishes'
  })
})

test('a body at the 50 MB cap reaches the handler and one byte more gets a 413', async ({ page, goto }) => {
  test.setTimeout(120_000)
  await signIn(page, goto)
  const post = (bytes: number) =>
    page.evaluate(async (bytes) => {
      const file = await (await fetch('/api/export')).json()
      const base = new Blob([JSON.stringify({ ...file, padding: '' })]).size
      const body = JSON.stringify({ ...file, padding: 'x'.repeat(bytes - base) })
      const res = await fetch('/api/settings/restore/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body
      })
      return { status: res.status, sent: new Blob([body]).size }
    }, bytes)

  expect(await post(RESTORE_MAX_BYTES)).toEqual({ status: 200, sent: RESTORE_MAX_BYTES })
  expect(await post(RESTORE_MAX_BYTES + 1)).toEqual({ status: 413, sent: RESTORE_MAX_BYTES + 1 })
})

async function signInAgain(page: Page, user: TestUser = makeUser()) {
  await apiFetch(page, 'DELETE', '/api/_auth/session')
  await registerViaApi(page, user)
  return (await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')).json.user.id
}

async function restore(page: Page, file: unknown) {
  const queued = await queue(page, file)
  expect(queued.status).toBe(201)
  const run = await runJob(page, queued.json.jobId)
  expect(run.status, JSON.stringify(run.json)).toBe(200)
  const done = await job(page, queued.json.jobId)
  expect(done.json).toMatchObject({ status: 'done', error: null, warning: null })
  return done.json
}

function withoutExportedAt({ exportedAt: _exportedAt, ...file }: AccountExport) {
  return file
}

function rowCount(file: AccountExport) {
  const skipped = ['users', 'auth_providers']
  const owned = Object.entries(file.tables).filter(([name]) => !skipped.includes(name))
  const shared = ['foods', 'food_servings', 'food_nutrients'].map((name) => file.reference[name]!.length)
  return [...owned.map(([, rows]) => rows.length), ...shared].reduce((sum, count) => sum + count, 0)
}

async function records(page: Page, exerciseId: number) {
  const res = await apiFetch<{ highlights: Row[]; repMax: Row[] }>(
    page,
    'GET',
    `/api/workouts/exercises/${exerciseId}/records`
  )
  expect(res.status).toBe(200)
  const withoutSession = ({ sessionId, ...rest }: Row) => ({ ...rest, hasSession: sessionId !== null })
  const { highlights, repMax } = res.json
  return { ...res.json, highlights: highlights.map(withoutSession), repMax: repMax.map(withoutSession) }
}

function exerciseIdNamed(file: AccountExport, name: string) {
  return file.tables.exercises!.find((row) => row.name === name)!.id as number
}

test.describe('restored data', () => {
  test.setTimeout(180_000)

  test('round trip: a second account ends up holding exactly what the first exported', async ({ page, goto }) => {
    await signIn(page, goto)
    const seeded = await seedAccount(page)
    const source = await exportFile(page)

    const empty = Object.entries(source.tables).filter(([, rows]) => !rows.length)
    expect(empty.map(([name]) => name)).toEqual([])
    expect(source.reference.foods!.map((food) => food.id)).toContain(seeded.snapshotOnlyFood)
    const barcoded = source.reference.foods!.find((food) => typeof food.barcode === 'string')!
    expect(barcoded).toBeDefined()
    expect(source.reference.foods!.map((food) => food.id)).not.toContain(seeded.forkOnlyFood)
    expect(forksOutsideFile(source)).toEqual([seeded.forkOnlyFood])
    const snapshot = source.tables.diary_entries!.find((row) => row.entryType === 'recipe')!.ingredientSnapshot as Row[]
    expect(snapshot.map((item) => item.foodId)).toContain(seeded.snapshotOnlyFood)
    expect(source.tables.foods!.filter((food) => food.forkedFromFoodId !== null)).toHaveLength(3)
    expect(source.tables.foods!.some((food) => food.deletedAt !== null)).toBe(true)
    expect(source.tables.exercises!.some((row) => row.deletedAt !== null)).toBe(true)
    expect(source.tables.routines!.filter((row) => row.nextDayId !== null)).toHaveLength(2)
    expect(source.tables.routines!.filter((row) => row.active)).toHaveLength(1)
    expect(source.tables.user_program_enrollments!.filter((row) => row.status === 'active')).toHaveLength(1)
    expect(source.tables.user_program_enrollments![0]!.currentPhaseId).not.toBeNull()
    const open = source.tables.workout_sessions!.filter((row) => row.endedAt === null)
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({ routineDayId: expect.any(Number), enrollmentId: expect.any(Number) })

    const bId = await signInAgain(page)
    await seedRivalSingletons(page)
    const done = await restore(page, source)
    expect(done.result).toEqual({
      rows: rowCount(source),
      exercisesCreated: 0,
      foodsCreated: source.reference.foods!.length,
      snapshotItemsDropped: 0,
      rollups: 'done'
    })

    const restored = await exportFile(page)
    expect(restored.reference.foods).toEqual([])
    const recreated = restored.tables.foods!.find((food) => food.name === barcoded.name)!
    expect(recreated).toMatchObject({ barcode: barcoded.barcode, externalId: null })
    expect(restored.reference.food_servings).toEqual([])
    expect(restored.reference.food_nutrients).toEqual([])
    for (const rows of Object.values(restored.tables)) {
      for (const row of rows) {
        for (const owner of ['userId', 'createdByUserId']) {
          if (owner in row) expect(row[owner]).toBe(bId)
        }
      }
    }
    expect(restored.tables.diary_entries!.every((row) => row.importKey === null)).toBe(true)
    expect(normalize(restored)).toEqual(normalize(source))

    const ownIds = new Set(restored.tables.foods!.map((food) => food.id))
    const restoredSnapshot = restored.tables.diary_entries!.find((row) => row.entryType === 'recipe')!
    for (const item of restoredSnapshot.ingredientSnapshot as Row[]) expect(ownIds.has(item.foodId)).toBe(true)

    const active = await apiFetch<{ id: number } | null>(page, 'GET', '/api/workouts/sessions/active')
    expect(active.json?.id).toBe(restored.tables.workout_sessions!.find((row) => row.endedAt === null)!.id)
  })

  test('the same file restores into two accounts on one database, and the source stays intact', async ({
    page,
    goto
  }) => {
    const owner = makeUser()
    await goto('/', { waitUntil: 'hydration' })
    await registerViaApi(page, owner)
    await seedAccount(page)
    await seedMyMacrosImport(page)
    const source = await exportFile(page)
    expect(source.tables.diary_entries!.some((row) => row.importKey !== null)).toBe(true)
    expect(source.tables.workout_sessions!.some((row) => row.importKey !== null)).toBe(true)

    await signInAgain(page)
    await restore(page, source)
    const first = await exportFile(page)
    await signInAgain(page)
    await restore(page, source)
    const second = await exportFile(page)
    expect(normalize(first)).toEqual(normalize(source))
    expect(normalize(second)).toEqual(normalize(source))

    await apiFetch(page, 'DELETE', '/api/_auth/session')
    await apiFetch(page, 'POST', '/api/auth/login', { email: owner.email, password: owner.password })
    expect(withoutExportedAt(await exportFile(page))).toEqual(withoutExportedAt(source))
  })

  test('restoring an account over itself gives the same data on new ids', async ({ page, goto }) => {
    await signIn(page, goto)
    await seedAccount(page)
    const source = await exportFile(page)
    await restore(page, source)
    const restored = await exportFile(page)
    expect(normalize(restored)).toEqual(normalize(source))
    expect(restored.tables.foods!.some((food) => source.tables.foods!.some((old) => old.id === food.id))).toBe(false)
  })

  test('a third account is untouched by a restore, and by the wipe that comes first', async ({ page, goto }) => {
    await signIn(page, goto)
    await seedAccount(page)
    const source = await exportFile(page)

    const third = makeUser()
    await signInAgain(page, third)
    await seedAccount(page)
    const before = await exportFile(page)

    await signInAgain(page)
    await seedRivalSingletons(page)
    await restore(page, source)

    await apiFetch(page, 'DELETE', '/api/_auth/session')
    await apiFetch(page, 'POST', '/api/auth/login', { email: third.email, password: third.password })
    expect(withoutExportedAt(await exportFile(page))).toEqual(withoutExportedAt(before))
  })

  test('a file that fails in its last table leaves the account exactly as it was', async ({ page, goto }) => {
    await signIn(page, goto)
    await seedAccount(page)
    const source = await exportFile(page)
    const lastSet = source.tables.workout_sets!.length - 1
    source.tables.workout_sets![lastSet]!.entryId = 999999
    source.tables.users![0]!.name = 'Should Not Land'

    await signInAgain(page)
    await seedRivalSingletons(page)
    const before = await exportFile(page)
    const session = await apiFetch(page, 'GET', '/api/_auth/session')

    const queued = await queue(page, source)
    expect((await runJob(page, queued.json.jobId)).ok).toBe(false)
    expect((await job(page, queued.json.jobId)).json).toMatchObject({
      status: 'failed',
      error: 'workout_sets.entryId points at a workout_entries row not in this file',
      result: null
    })

    expect(withoutExportedAt(await exportFile(page))).toEqual(withoutExportedAt(before))
    expect((await apiFetch(page, 'GET', '/api/_auth/session')).json).toEqual(session.json)
  })

  test('sign-in, role and tokens stay with the account, whatever the file says', async ({ page, goto, playwright }) => {
    await signIn(page, goto)
    await seedAccount(page)
    const source = await exportFile(page)
    Object.assign(source.tables.users![0]!, {
      email: 'file-owner@example.com',
      isAdmin: true,
      isActive: false,
      avatarUrl: 'https://example.com/file.png',
      sessionEpoch: 9
    })

    const user = makeUser()
    const bId = await signInAgain(page, user)
    const created = await apiFetch<{ token: string }>(page, 'POST', '/api/tokens', { name: uniquePrefix('tok') })
    const before = (await exportFile(page)).tables
    const epochBefore = await sessionEpoch(bId)
    expect(epochBefore).not.toBe(9)
    await restore(page, source)

    const after = (await exportFile(page)).tables
    expect(await sessionEpoch(bId)).toBe(epochBefore)
    expect(after.users![0]).toMatchObject({
      id: bId,
      email: user.email,
      isAdmin: false,
      isActive: true,
      avatarUrl: before.users![0]!.avatarUrl,
      createdAt: before.users![0]!.createdAt
    })
    expect(after.auth_providers).toEqual(before.auth_providers)

    const ctx = await playwright.request.newContext()
    try {
      const base = new URL(page.url()).origin
      const viaToken = await tokenFetch<AccountExport>(ctx, base, created.json.token, 'GET', '/api/export')
      expect(viaToken.status).toBe(200)
      expect(viaToken.json.tables.users![0]!.id).toBe(bId)
    } finally {
      await ctx.dispose()
    }

    await apiFetch(page, 'DELETE', '/api/_auth/session')
    expect((await apiFetch(page, 'POST', '/api/auth/login', user)).status).toBe(200)
    const session = await apiFetch<{ user: { id: number; email: string } }>(page, 'GET', '/api/_auth/session')
    expect(session.json.user).toMatchObject({ id: bId, email: user.email })
  })

  test('rows keep their relative id order, whatever order the file lists them in', async ({ page, goto }) => {
    await signIn(page, goto)
    await seedAccount(page)
    const source = await exportFile(page)
    const sets = source.tables.workout_sets!
    expect(sets.length).toBeGreaterThan(1)
    const inIdOrder = [...sets].sort((a, b) => (a.id as number) - (b.id as number))
    source.tables.workout_sets = [...inIdOrder].reverse()

    await signInAgain(page)
    await restore(page, source)

    const restored = [...(await exportFile(page)).tables.workout_sets!]
    restored.sort((a, b) => (a.id as number) - (b.id as number))
    const shape = ({ reps, weight, createdAt }: Row) => ({ reps, weight, createdAt })
    expect(restored.map(shape)).toEqual(inIdOrder.map(shape))
  })

  test('the first status read after done puts the file\'s settings in the session', async ({ page, goto }) => {
    await signIn(page, goto)
    await seedAccount(page)
    const source = await exportFile(page)
    expect(source.tables.users![0]!.plateSizes).toEqual(['25', '10', '2.5'])

    await signInAgain(page)
    const queued = await queue(page, source)
    await runJob(page, queued.json.jobId)
    type SessionUser = { user: { plateSizes: unknown; oneRepMaxRepCap: number } }
    const stale = await apiFetch<SessionUser>(page, 'GET', '/api/_auth/session')
    expect(stale.json.user.plateSizes).not.toEqual([25, 10, 2.5])

    expect((await job(page, queued.json.jobId)).json.status).toBe('done')
    const fresh = await apiFetch<SessionUser>(page, 'GET', '/api/_auth/session')
    expect(fresh.json.user.plateSizes).toEqual([25, 10, 2.5])
    expect(fresh.json.user.oneRepMaxRepCap).toBe(8)
  })

  test('records come back the same, for own and catalogue exercises', async ({ page, goto }) => {
    await signIn(page, goto)
    const seeded = await seedAccount(page)
    const source = await exportFile(page)
    const own = await records(page, seeded.curlId)
    const catalogue = await records(page, seeded.squatId)
    expect(own.highlights.some((row) => row.value !== null)).toBe(true)
    expect(catalogue.highlights.some((row) => row.value !== null)).toBe(true)
    expect(own.repMax.length).toBeGreaterThan(0)
    expect(catalogue.repMax.length).toBeGreaterThan(0)

    await signInAgain(page)
    await restore(page, source)
    const restored = await exportFile(page)
    expect(await records(page, exerciseIdNamed(restored, 'Own Curl'))).toEqual(own)
    expect(await records(page, seeded.squatId)).toEqual(catalogue)
  })

  test('a snapshot item with no food is dropped and counted, and the rest of the entry stays', async ({
    page,
    goto
  }) => {
    await signIn(page, goto)
    await seedAccount(page)
    const source = await exportFile(page)
    const entry = source.tables.diary_entries!.find((row) => row.entryType === 'recipe')!
    const items = entry.ingredientSnapshot as Row[]
    const kept = items.length
    items.push({ ...items[0]!, foodId: 99999999 })

    await signInAgain(page)
    const done = await restore(page, source)
    expect(done.result).toMatchObject({ snapshotItemsDropped: 1 })
    const restored = await exportFile(page)
    const after = restored.tables.diary_entries!.find((row) => row.entryType === 'recipe')!
    expect(after.ingredientSnapshot).toHaveLength(kept)
  })

  test('a catalogue exercise this database lacks comes back as the user\'s own, with its history', async ({
    page,
    goto
  }) => {
    await signIn(page, goto)
    const seeded = await seedAccount(page)
    const source = await exportFile(page)
    const squat = source.reference.exercises!.find((row) => row.id === seeded.squatId)!
    squat.externalId = uniquePrefix('gone-')

    await signInAgain(page)
    const done = await restore(page, source)
    expect(done.result).toMatchObject({ exercisesCreated: 1 })

    const restored = await exportFile(page)
    const own = restored.tables.exercises!.find((row) => row.name === 'Barbell Squat')!
    expect(own.externalId).toBeNull()
    expect(restored.reference.exercises!.map((row) => row.id)).not.toContain(seeded.squatId)
    const logged = restored.tables.workout_entries!.filter((row) => row.exerciseId === own.id)
    const sourceLogged = source.tables.workout_entries!.filter((row) => row.exerciseId === seeded.squatId)
    expect(logged).toHaveLength(sourceLogged.length)
    expect(restored.tables.exercise_muscles!.some((row) => row.exerciseId === own.id)).toBe(true)
    expect(restored.tables.exercise_equipment!.some((row) => row.exerciseId === own.id)).toBe(true)
  })
})
