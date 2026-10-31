import { describe, expect, it } from 'vitest'
import { EXPORT_FORMAT, EXPORT_VERSION, accountTables } from '../../server/utils/export/account'
import {
  parseRestoreFile,
  readRestoreFile,
  summarizeRestoreFile
} from '../../server/utils/restore/validate'

const names = Object.keys(accountTables(0))
const fullTables = Object.fromEntries(names.map((name) => [name, name === 'users' ? [{ id: 1 }] : []]))
const referenceNames = [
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
]
const fullReference = Object.fromEntries(referenceNames.map((name) => [name, []]))
const validFile = {
  format: EXPORT_FORMAT,
  version: EXPORT_VERSION,
  exportedAt: '2026-10-31T10:00:00.000Z',
  tables: fullTables,
  reference: fullReference
}

describe('parseRestoreFile', () => {
  it('accepts a complete version 2 file', () => {
    expect(parseRestoreFile(validFile).exportedAt).toBe('2026-10-31T10:00:00.000Z')
  })

  it.each([
    ['a wrong format', { format: 'nope' }, 'This isn\'t a My Fitness Journal export'],
    ['an older version', { version: 1 }, 'This export is from an older version. Take a new export and try again.'],
    ['a newer version', { version: 3 }, 'This export is newer than this app. Update the app and try again.'],
    [
      'a date range',
      { range: { from: '2026-01-01', to: null } },
      'This export covers a date range, so it can\'t restore a whole account'
    ],
    ['a null range', { range: null }, 'This export covers a date range, so it can\'t restore a whole account'],
    ['a missing table', { tables: {} }, 'This export is incomplete'],
    ['a table that is not an array', { tables: { ...fullTables, foods: {} } }, 'This export is incomplete'],
    ['a missing reference block', { reference: undefined }, 'This export is incomplete'],
    [
      'an unknown table',
      { tables: { ...fullTables, surprise: [] } },
      'This export doesn\'t match this version of the app'
    ],
    ['no users row', { tables: { ...fullTables, users: [] } }, 'This export is incomplete'],
    ['two users rows', { tables: { ...fullTables, users: [{ id: 1 }, { id: 2 }] } }, 'This export is incomplete'],
    ['a null table row', { tables: { ...fullTables, foods: [null] } }, 'This export is incomplete'],
    ['an array table row', { tables: { ...fullTables, foods: [[]] } }, 'This export is incomplete'],
    ['a scalar table row', { tables: { ...fullTables, foods: [4] } }, 'This export is incomplete'],
    ['a null reference row', { reference: { ...fullReference, foods: [null] } }, 'This export is incomplete'],
    ['an array reference row', { reference: { ...fullReference, foods: [[]] } }, 'This export is incomplete'],
    ['an unread reference row', { reference: { ...fullReference, extra: ['x'] } }, 'This export is incomplete'],
    ['a NUL in a table value', { tables: { ...fullTables, foods: [{ name: 'a\0b' }] } }, 'This export is incomplete'],
    ['a NUL in a table key', { tables: { ...fullTables, foods: [{ 'a\0b': 1 }] } }, 'This export is incomplete'],
    [
      'a NUL nested in a JSON column',
      { tables: { ...fullTables, diary_entries: [{ ingredientSnapshot: [{ name: ['a\0b'] }] }] } },
      'This export is incomplete'
    ],
    [
      'a NUL in a reference value',
      { reference: { ...fullReference, foods: [{ name: '\0' }] } },
      'This export is incomplete'
    ],
    ['a NUL in the export date', { exportedAt: '2026\0' }, 'This export is incomplete']
  ])('refuses %s', (_name, patch, message) => {
    expect(() => parseRestoreFile({ ...validFile, ...patch })).toThrow(message)
  })

  it('keeps a note that spells out a backslash-u0000 as text', () => {
    const file = { ...validFile, tables: { ...fullTables, day_notes: [{ body: 'see \\u0000 here' }] } }
    expect(parseRestoreFile(file).tables.day_notes).toHaveLength(1)
  })

  it.each(referenceNames)('refuses a file whose reference lacks %s', (name) => {
    const { [name]: _dropped, ...reference } = fullReference
    expect(() => parseRestoreFile({ ...validFile, reference })).toThrow('This export is incomplete')
  })

  it.each(referenceNames)('refuses a file whose reference %s is not an array', (name) => {
    const reference = { ...fullReference, [name]: {} }
    expect(() => parseRestoreFile({ ...validFile, reference })).toThrow('This export is incomplete')
  })

  it.each([null, [], 'text', 4])('refuses a non-object input (%j) as the wrong format', (input) => {
    expect(() => parseRestoreFile(input)).toThrow('This isn\'t a My Fitness Journal export')
  })

  it('throws a 400', () => {
    try {
      parseRestoreFile({ ...validFile, format: 'nope' })
    } catch (error) {
      expect((error as { statusCode: number }).statusCode).toBe(400)
      return
    }
    throw new Error('did not throw')
  })
})

describe('readRestoreFile', () => {
  const eventWith = (body: string, headers: Record<string, string>) =>
    ({ node: { req: { headers, method: 'POST', body } }, method: 'POST', headers: new Headers(headers) }) as never

  it('reads and validates the body whatever length it declares', async () => {
    const file = await readRestoreFile(eventWith(JSON.stringify(validFile), { 'content-length': '999999999' }))
    expect(file.exportedAt).toBe(validFile.exportedAt)
  })

  it('refuses a body that is not JSON as the wrong format', async () => {
    await expect(readRestoreFile(eventWith('not json', {}))).rejects.toMatchObject({
      statusCode: 400,
      statusMessage: 'This isn\'t a My Fitness Journal export'
    })
  })
})

describe('summarizeRestoreFile', () => {
  it('counts the main tables', () => {
    const file = parseRestoreFile({
      ...validFile,
      tables: {
        ...fullTables,
        workout_sessions: [{}, {}],
        workout_sets: [{}, {}, {}],
        diary_days: [{}],
        foods: [{}, {}],
        measurements: [{}, {}, {}, {}]
      }
    })
    expect(summarizeRestoreFile(file)).toEqual({
      exportedAt: '2026-10-31T10:00:00.000Z',
      workouts: 2,
      sets: 3,
      diaryDays: 1,
      foods: 2,
      measurements: 4
    })
  })
})
