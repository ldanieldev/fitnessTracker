import { describe, expect, it } from 'vitest'
import { EXPORT_FORMAT, EXPORT_VERSION, accountTables } from '../../server/utils/export/account'
import { parseRestoreFile, summarizeRestoreFile } from '../../server/utils/restore/validate'

const names = Object.keys(accountTables(0))
const fullTables = Object.fromEntries(names.map((name) => [name, name === 'users' ? [{ id: 1 }] : []]))
const validFile = {
  format: EXPORT_FORMAT,
  version: EXPORT_VERSION,
  exportedAt: '2026-10-31T10:00:00.000Z',
  tables: fullTables,
  reference: { nutrients: [] }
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
    ['a missing table', { tables: {} }, 'This export is incomplete'],
    ['a table that is not an array', { tables: { ...fullTables, foods: {} } }, 'This export is incomplete'],
    ['a missing reference block', { reference: undefined }, 'This export is incomplete'],
    [
      'an unknown table',
      { tables: { ...fullTables, surprise: [] } },
      'This export doesn\'t match this version of the app'
    ],
    ['no users row', { tables: { ...fullTables, users: [] } }, 'This export is incomplete'],
    ['two users rows', { tables: { ...fullTables, users: [{ id: 1 }, { id: 2 }] } }, 'This export is incomplete']
  ])('refuses %s', (_name, patch, message) => {
    expect(() => parseRestoreFile({ ...validFile, ...patch })).toThrow(message)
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
