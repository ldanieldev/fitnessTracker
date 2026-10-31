import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { sql } from 'drizzle-orm'
import { expect, test } from '@nuxt/test-utils/playwright'
import { withAdminDb } from './adminDb'
import { apiFetch, makeUser, registerViaApi, tokenFetch, uniquePrefix } from './helpers'
import { RESTORE_MAX_BYTES } from '../../server/utils/restore/limits'

interface AccountExport {
  format: string
  version: number
  exportedAt: string
  range?: unknown
  tables: Record<string, Array<Record<string, unknown>>>
  reference: Record<string, Array<Record<string, unknown>>>
}

interface RestoreJob {
  id: number
  status: string
  result: Record<string, unknown> | null
  error: string | null
  warning: string | null
}

type Goto = (url: string, opts?: { waitUntil: 'hydration' }) => Promise<unknown>

async function signIn(page: Page, goto: Goto) {
  await goto('/', { waitUntil: 'hydration' })
  await registerViaApi(page, makeUser())
  return (await apiFetch<{ user: { id: number } }>(page, 'GET', '/api/_auth/session')).json.user.id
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
    const status = await tokenFetch(ctx, base, token, 'GET', `/api/settings/restore/${queued.json.jobId}`)
    expect(status.status).toBe(403)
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
const FITNOTES_CSV = readFileSync(new URL('../fixtures/fitnotes/sample.csv', import.meta.url), 'utf8')
const MYMACROS_FILE = {
  name: '2026-09-04.txt',
  text: readFileSync(new URL('../fixtures/mymacros/2026-09-04.txt', import.meta.url), 'utf8')
}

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
