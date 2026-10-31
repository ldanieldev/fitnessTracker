import { createError } from 'h3'
import { EXPORT_FORMAT, EXPORT_VERSION, accountTables } from '~~/server/utils/export/account'

export type Row = Record<string, unknown>

export interface RestoreFile {
  format: string
  version: number
  exportedAt: string
  tables: Record<string, Row[]>
  reference: Record<string, Row[]>
}

export interface RestoreSummary {
  exportedAt: string
  workouts: number
  sets: number
  diaryDays: number
  foods: number
  measurements: number
}

export const RESTORE_MAX_BYTES = 50 * 1024 * 1024

function refuse(message: string): never {
  throw createError({ statusCode: 400, statusMessage: message })
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRowMap(value: unknown): value is Record<string, Row[]> {
  return isObject(value) && Object.values(value).every(Array.isArray)
}

export function parseRestoreFile(input: unknown): RestoreFile {
  if (!isObject(input) || input.format !== EXPORT_FORMAT) refuse('This isn\'t a My Fitness Journal export')
  if (typeof input.version !== 'number' || input.version < EXPORT_VERSION) {
    refuse('This export is from an older version. Take a new export and try again.')
  }
  if (input.version > EXPORT_VERSION) refuse('This export is newer than this app. Update the app and try again.')
  if (input.range) refuse('This export covers a date range, so it can\'t restore a whole account')

  const { tables, reference } = input
  if (!isRowMap(tables) || !isRowMap(reference) || typeof input.exportedAt !== 'string') {
    refuse('This export is incomplete')
  }
  const expected = Object.keys(accountTables(0))
  if (expected.some((name) => !Array.isArray(tables[name]))) refuse('This export is incomplete')
  if (Object.keys(tables).some((name) => !expected.includes(name))) {
    refuse('This export doesn\'t match this version of the app')
  }
  if (tables.users!.length !== 1) refuse('This export is incomplete')

  return { format: input.format, version: input.version, exportedAt: input.exportedAt, tables, reference }
}

export function summarizeRestoreFile(file: RestoreFile): RestoreSummary {
  return {
    exportedAt: file.exportedAt,
    workouts: file.tables.workout_sessions?.length ?? 0,
    sets: file.tables.workout_sets?.length ?? 0,
    diaryDays: file.tables.diary_days?.length ?? 0,
    foods: file.tables.foods?.length ?? 0,
    measurements: file.tables.measurements?.length ?? 0
  }
}
