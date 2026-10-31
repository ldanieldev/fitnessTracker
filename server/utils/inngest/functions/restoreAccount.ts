import { runRestore } from '../../restore/run'
import { inngest } from '../client'

export const restoreAccount = inngest.createFunction(
  // retries: 0 because a failed restore has rolled back and cleared its payload, so only a new upload can run it.
  { id: 'restore-account', triggers: [{ event: 'restore/account.requested' }], retries: 0 },
  async ({ event }) => runRestore(event.data.jobId, event.data.userId)
)
