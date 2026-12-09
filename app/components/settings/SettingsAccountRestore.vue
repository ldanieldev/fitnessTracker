<script setup lang="ts">
import type { RestoreSummary } from '~~/shared/types/restore'
import { RESTORE_MAX_BYTES } from '~~/shared/utils/restoreLimits'
import { errorMessage } from '~/utils/apiError'

type JobStatus = 'queued' | 'running' | 'done' | 'failed'

interface RestoreJob {
  id: number
  status: JobStatus
  result: { rollups?: 'done' | 'failed' } | null
  error: string | null
  warning: string | null
}

const CONFIRM_WORD = 'RESTORE'
const WARNING =
  'Your email, password and sign-in methods stay the same. Google Health and access tokens aren\'t in the file.'
const LOST_MESSAGE = 'It may still be running. Reload this page later before restoring again.'
const ROLLUP_WAIT_MS = 30_000

const toast = useToast()
const today = useTodayOrNow()

const file = ref<File | null>(null)
const fileName = ref('')
const reading = ref(false)
const parsed = ref<Record<string, unknown> | null>(null)
const summary = ref<RestoreSummary | null>(null)
const typed = ref('')
const status = ref<JobStatus | null>(null)
const error = ref<string | null>(null)
const nothingChanged = ref(false)
const lost = ref(false)
const rollupWarning = ref<string | null>(null)
const poller = useJobPoll<RestoreJob>()
const stuckJob = useStuckJob()
const jobId = ref<number | null>(null)
let previewRun = 0
let reloadTimer: ReturnType<typeof setTimeout> | undefined

const running = computed(() => status.value === 'queued' || status.value === 'running')
const canSubmit = computed(
  () => typed.value === CONFIRM_WORD && !running.value && status.value !== 'done' && !lost.value
)
const exportedOn = computed(() =>
  summary.value
    ? new Date(summary.value.exportedAt).toLocaleDateString('en-US', { dateStyle: 'medium' })
    : ''
)

function counted(value: number, noun: string) {
  return `${value.toLocaleString('en-US')} ${noun}${value === 1 ? '' : 's'}`
}

function clearRestore() {
  previewRun++
  reading.value = false
  poller.stop()
  parsed.value = null
  summary.value = null
  typed.value = ''
  status.value = null
  error.value = null
  nothingChanged.value = false
  lost.value = false
  fileName.value = ''
  jobId.value = null
  stuckJob.reset()
}

function reset() {
  clearRestore()
  file.value = null
}

watch(file, async (picked) => {
  if (!picked) return
  clearRestore()
  fileName.value = picked.name
  if (picked.size > RESTORE_MAX_BYTES) {
    error.value = 'This export is larger than 50 MB.'
    file.value = null
    return
  }
  const current = ++previewRun
  reading.value = true
  try {
    let body: Record<string, unknown>
    try {
      body = JSON.parse(await picked.text()) as Record<string, unknown>
    } catch {
      if (current === previewRun) error.value = 'This file isn\'t a My Fitness Journal export.'
      return
    }
    const data = await apiFetch<RestoreSummary>('/api/settings/restore/preview', { method: 'POST', body })
    if (current !== previewRun) return
    parsed.value = body
    summary.value = data
  } catch (err: unknown) {
    if (current === previewRun) error.value = errorMessage(err, 'Couldn’t read this file')
  } finally {
    if (current === previewRun) {
      reading.value = false
      if (!summary.value) file.value = null
    }
  }
})

function reloadAfterRestore() {
  clearTimeout(reloadTimer)
  poller.stop()
  reloadNuxtApp()
}

function waitForRollups(job: RestoreJob) {
  const rollups = job.result?.rollups
  if (rollups === 'failed') {
    clearTimeout(reloadTimer)
    rollupWarning.value = job.warning
    return true
  }
  if (rollups === 'done') {
    reloadAfterRestore()
    return true
  }
  reloadTimer ??= setTimeout(reloadAfterRestore, ROLLUP_WAIT_MS)
  return false
}

function poll(id: number) {
  jobId.value = id
  poller.start(`/api/settings/restore/${id}`, {
    onJob: (job) => {
      status.value = job.status
      stuckJob.track(job.status)
      if (job.status === 'done') return waitForRollups(job)
      if (job.status === 'failed') {
        error.value = job.error ?? 'The restore failed.'
        nothingChanged.value = true
        return true
      }
      return false
    },
    onGiveUp: (err, mayBeRunning) => {
      if (status.value === 'done') {
        reloadAfterRestore()
        return
      }
      status.value = null
      if (mayBeRunning) {
        lost.value = true
        toast.add({ title: 'Lost track of the restore', description: LOST_MESSAGE, color: 'error' })
      } else {
        error.value = errorMessage(err, 'The restore failed.')
      }
    }
  })
}

onBeforeUnmount(() => clearTimeout(reloadTimer))

async function cancelStuck() {
  if (jobId.value === null) return
  if ((await stuckJob.cancel(`/api/settings/restore/${jobId.value}`)) !== 'cancelled') return
  poller.stop()
  status.value = 'failed'
  error.value = 'You cancelled the restore before it started.'
  nothingChanged.value = true
}

async function submit() {
  if (!parsed.value || !canSubmit.value) return
  status.value = 'queued'
  error.value = null
  nothingChanged.value = false
  try {
    const started = await apiFetch<{ jobId: number }>('/api/settings/restore', { method: 'POST', body: parsed.value })
    poll(started.jobId)
  } catch (err: unknown) {
    status.value = null
    error.value = errorMessage(err, 'Couldn’t start the restore')
  }
}
</script>

<template>
  <div class="flex w-full min-w-0 flex-col gap-4">
    <UFormField v-if="!summary" label="Export file (.json)" name="restoreFile">
      <UFileUpload
        v-model="file"
        accept=".json,application/json"
        layout="list"
        label="Drop your export .json here"
        description="or tap to choose it"
        :file-image="false"
        :file-delete="false"
        file-icon="i-lucide-file-json"
        :disabled="reading"
        class="w-full"
        data-test="restore-file"
        @reject="error = 'This file isn\'t a My Fitness Journal export.'"
      />
    </UFormField>
    <p v-if="reading" class="text-sm text-dimmed" data-test="restore-reading">Reading the export…</p>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      title="Can’t restore"
      :description="nothingChanged ? `${error} Nothing was changed.` : error"
      data-test="restore-error"
    />

    <template v-if="summary">
      <div class="flex min-w-0 flex-col gap-1 text-sm wrap-anywhere" data-test="restore-summary">
        <p class="text-highlighted">Exported {{ exportedOn }}</p>
        <p class="text-dimmed">
          {{ counted(summary.workouts, 'workout') }} · {{ counted(summary.sets, 'set') }} ·
          {{ counted(summary.diaryDays, 'diary day') }} · {{ counted(summary.foods, 'food') }} ·
          {{ counted(summary.measurements, 'measurement') }}
        </p>
        <p class="text-dimmed">{{ fileName }}</p>
      </div>

      <UAlert
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="This replaces all the data in this account."
        :description="WARNING"
      >
        <template #actions>
          <UButton
            label="Download a backup first"
            icon="i-lucide-download"
            :href="`/api/export?today=${today}`"
            external
            download
            size="xs"
            variant="outline"
            color="neutral"
            data-test="restore-backup"
          />
        </template>
      </UAlert>

      <UFormField :label="`Type ${CONFIRM_WORD} to confirm`" name="restoreConfirm">
        <UInput
          v-model="typed"
          :disabled="running"
          autocomplete="off"
          autocapitalize="characters"
          class="w-full"
          data-test="restore-confirm"
        />
      </UFormField>

      <div class="flex flex-wrap gap-2">
        <UButton
          label="Restore"
          color="error"
          :loading="running"
          :disabled="!canSubmit"
          data-test="restore-submit"
          @click="submit"
        />
        <UButton
          label="Choose another file"
          variant="ghost"
          color="neutral"
          :disabled="running || lost || status === 'done'"
          data-test="restore-reset"
          @click="reset"
        />
      </div>
      <p v-if="running" class="text-sm text-dimmed" data-test="restore-status">
        Restoring… this can take a few minutes for years of history.
      </p>
      <SettingsJobStuck
        v-if="running && stuckJob.stuck.value"
        :cancelling="stuckJob.cancelling.value"
        @cancel="cancelStuck"
      />
      <p v-if="status === 'done' && !rollupWarning" class="text-sm text-dimmed" data-test="restore-finishing">
        Restored. Updating your workout stats…
      </p>
      <UAlert
        v-if="rollupWarning"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="Restored, with a warning"
        :description="rollupWarning"
        data-test="restore-warning"
      >
        <template #actions>
          <UButton
            label="Reload"
            icon="i-lucide-refresh-cw"
            size="xs"
            variant="outline"
            color="neutral"
            data-test="restore-reload"
            @click="reloadNuxtApp()"
          />
        </template>
      </UAlert>
      <p v-if="lost" class="text-sm text-warning" data-test="restore-lost">
        Lost track of the restore. {{ LOST_MESSAGE }}
      </p>
    </template>
  </div>
</template>
