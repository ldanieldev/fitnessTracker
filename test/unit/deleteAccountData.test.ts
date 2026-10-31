import { describe, expect, it } from 'vitest'

describe('account data wipe coverage', () => {
  it('keeps only the credential, token and user rows', async () => {
    const { ACCOUNT_DATA_KEPT_TABLES } = await import('../../server/utils/deleteAccount')
    expect([...ACCOUNT_DATA_KEPT_TABLES]).toEqual([
      'access_tokens',
      'auth_providers',
      'google_health_connections',
      'import_jobs',
      'users'
    ])
  })

  it('wipes every other user-owned table exactly once', async () => {
    const { ACCOUNT_DATA_KEPT_TABLES, ACCOUNT_WIPE_ORDER } = await import('../../server/utils/deleteAccount')
    const { accountTables } = await import('../../server/utils/export/account')
    const kept: readonly string[] = ACCOUNT_DATA_KEPT_TABLES
    const owned = Object.keys(accountTables(1)).filter((name) => !kept.includes(name))
    expect([...ACCOUNT_WIPE_ORDER].sort()).toEqual([...owned, 'workout_exercise_rollups'].sort())
  })
})
