import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockNuxtImport, mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { createError, readBody } from 'h3'
import SettingsAccountRestore from '../../app/components/settings/SettingsAccountRestore.vue'

const { toastAdd, reload, pollOverride } = vi.hoisted(() => ({
  toastAdd: vi.fn(),
  reload: vi.fn(),
  pollOverride: { current: null as null | ((handlers: { onGiveUp: (e: unknown, running: boolean) => void }) => void) }
}))
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useJobPoll', (original) => () => {
  const real = original() as { start: (...a: unknown[]) => void; stop: () => void }
  return {
    stop: real.stop,
    start: (url: string, handlers: never) =>
      pollOverride.current ? pollOverride.current(handlers) : real.start(url, handlers)
  }
})
mockNuxtImport('reloadNuxtApp', () => reload)

const summary = {
  exportedAt: '2026-10-20T08:30:00.000Z',
  workouts: 12,
  sets: 1234,
  diaryDays: 40,
  foods: 7,
  measurements: 3
}
const exportFile = { format: 'my-fitness-journal-export', version: 2, tables: {} }

function selectFile(wrapper: Awaited<ReturnType<typeof mountSuspended>>, text: string, size?: number) {
  const input = wrapper.find('input[data-test="restore-file"]').element as HTMLInputElement
  const file = new File([text], 'export.json', { type: 'application/json' })
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size })
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  input.dispatchEvent(new Event('change'))
}

async function pickValid(wrapper: Awaited<ReturnType<typeof mountSuspended>>) {
  selectFile(wrapper, JSON.stringify(exportFile))
  await vi.waitFor(() => expect(wrapper.find('[data-test="restore-summary"]').exists()).toBe(true))
}

afterEach(() => {
  toastAdd.mockReset()
  reload.mockReset()
  pollOverride.current = null
})

describe('SettingsAccountRestore', () => {
  it('posts the parsed file to preview and shows the counts and export date', async () => {
    let body: unknown = null
    registerEndpoint('/api/settings/restore/preview', {
      method: 'POST',
      handler: async (event) => {
        body = await readBody(event)
        return summary
      }
    })
    const wrapper = await mountSuspended(SettingsAccountRestore)
    await pickValid(wrapper)
    expect(body).toEqual(exportFile)
    const text = wrapper.find('[data-test="restore-summary"]').text()
    expect(text).toContain('12 workouts')
    expect(text).toContain('1,234 sets')
    expect(text).toContain('40 diary days')
    expect(text).toContain('Oct')
    expect(wrapper.find('[data-test="restore-confirm"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows a preview error inline and no confirm control', async () => {
    registerEndpoint('/api/settings/restore/preview', {
      method: 'POST',
      handler: () => {
        throw createError({ statusCode: 400, statusMessage: 'This export is from a newer version.' })
      }
    })
    const wrapper = await mountSuspended(SettingsAccountRestore)
    selectFile(wrapper, JSON.stringify(exportFile))
    await vi.waitFor(() => expect(wrapper.find('[data-test="restore-error"]').exists()).toBe(true))
    expect(wrapper.find('[data-test="restore-error"]').text()).toContain('This export is from a newer version.')
    expect(wrapper.find('[data-test="restore-confirm"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('refuses a non-JSON file inline without calling the server', async () => {
    let calls = 0
    registerEndpoint('/api/settings/restore/preview', {
      method: 'POST',
      handler: () => {
        calls++
        return summary
      }
    })
    const wrapper = await mountSuspended(SettingsAccountRestore)
    selectFile(wrapper, 'not json')
    await vi.waitFor(() => expect(wrapper.find('[data-test="restore-error"]').exists()).toBe(true))
    expect(wrapper.find('[data-test="restore-error"]').text()).toContain(
      'This file isn\'t a My Fitness Journal export.'
    )
    expect(calls).toBe(0)
    wrapper.unmount()
  })

  it('refuses a file over the cap before reading it', async () => {
    const wrapper = await mountSuspended(SettingsAccountRestore)
    selectFile(wrapper, '{}', 50 * 1024 * 1024 + 1)
    await vi.waitFor(() => expect(wrapper.find('[data-test="restore-error"]').exists()).toBe(true))
    expect(wrapper.find('[data-test="restore-error"]').text()).toContain('This export is larger than 50 MB.')
    wrapper.unmount()
  })

  it('keeps Restore disabled until the input is exactly RESTORE', async () => {
    registerEndpoint('/api/settings/restore/preview', { method: 'POST', handler: () => summary })
    const wrapper = await mountSuspended(SettingsAccountRestore)
    await pickValid(wrapper)
    const submit = () => wrapper.find('[data-test="restore-submit"]').attributes('disabled')
    expect(submit()).toBeDefined()
    const input = wrapper.find('input[data-test="restore-confirm"]')
    await input.setValue('restore')
    expect(submit()).toBeDefined()
    await input.setValue('RESTORE')
    expect(submit()).toBeUndefined()
    wrapper.unmount()
  })

  it('posts the parsed file once and shows a failed job error with Nothing was changed.', async () => {
    let posts = 0
    let body: unknown = null
    registerEndpoint('/api/settings/restore/preview', { method: 'POST', handler: () => summary })
    registerEndpoint('/api/settings/restore', {
      method: 'POST',
      handler: async (event) => {
        posts++
        body = await readBody(event)
        return { jobId: 5 }
      }
    })
    registerEndpoint('/api/settings/restore/5', () => ({
      id: 5,
      status: 'failed',
      result: null,
      error: 'Row 3 is broken',
      warning: null
    }))
    const wrapper = await mountSuspended(SettingsAccountRestore)
    await pickValid(wrapper)
    await wrapper.find('input[data-test="restore-confirm"]').setValue('RESTORE')
    await wrapper.find('[data-test="restore-submit"]').trigger('click')
    await wrapper.find('[data-test="restore-submit"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-test="restore-error"]').exists()).toBe(true), {
      timeout: 4000
    })
    expect(posts).toBe(1)
    expect(body).toEqual(exportFile)
    const text = wrapper.find('[data-test="restore-error"]').text()
    expect(text).toContain('Row 3 is broken')
    expect(text).toContain('Nothing was changed.')
    expect(reload).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('shows the server message inline on a 409', async () => {
    registerEndpoint('/api/settings/restore/preview', { method: 'POST', handler: () => summary })
    registerEndpoint('/api/settings/restore', {
      method: 'POST',
      handler: () => {
        throw createError({ statusCode: 409, statusMessage: 'A restore is already running.' })
      }
    })
    const wrapper = await mountSuspended(SettingsAccountRestore)
    await pickValid(wrapper)
    await wrapper.find('input[data-test="restore-confirm"]').setValue('RESTORE')
    await wrapper.find('[data-test="restore-submit"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-test="restore-error"]').exists()).toBe(true))
    expect(wrapper.find('[data-test="restore-error"]').text()).toContain('A restore is already running.')
    wrapper.unmount()
  })

  it('reloads the app when the job is done', async () => {
    registerEndpoint('/api/settings/restore/preview', { method: 'POST', handler: () => summary })
    registerEndpoint('/api/settings/restore', { method: 'POST', handler: () => ({ jobId: 6 }) })
    registerEndpoint('/api/settings/restore/6', () => ({
      id: 6,
      status: 'done',
      result: {},
      error: null,
      warning: null
    }))
    const wrapper = await mountSuspended(SettingsAccountRestore)
    await pickValid(wrapper)
    await wrapper.find('input[data-test="restore-confirm"]').setValue('RESTORE')
    await wrapper.find('[data-test="restore-submit"]').trigger('click')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1), { timeout: 4000 })
    wrapper.unmount()
  })

  it('does not claim nothing changed when a retry loses the job to a definite poll error', async () => {
    let jobs = 0
    registerEndpoint('/api/settings/restore/preview', { method: 'POST', handler: () => summary })
    registerEndpoint('/api/settings/restore', { method: 'POST', handler: () => ({ jobId: ++jobs + 10 }) })
    registerEndpoint('/api/settings/restore/11', () => ({
      id: 11,
      status: 'failed',
      result: null,
      error: 'Row 3 is broken',
      warning: null
    }))
    registerEndpoint('/api/settings/restore/12', () => {
      throw createError({ statusCode: 404, statusMessage: 'Not found' })
    })
    const wrapper = await mountSuspended(SettingsAccountRestore)
    await pickValid(wrapper)
    await wrapper.find('input[data-test="restore-confirm"]').setValue('RESTORE')
    await wrapper.find('[data-test="restore-submit"]').trigger('click')
    await vi.waitFor(
      () => expect(wrapper.find('[data-test="restore-error"]').text()).toContain('Nothing was changed.'),
      { timeout: 4000 }
    )
    await wrapper.find('[data-test="restore-submit"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-test="restore-error"]').text()).not.toContain('Row 3'), {
      timeout: 4000
    })
    expect(wrapper.find('[data-test="restore-error"]').text()).not.toContain('Nothing was changed.')
    wrapper.unmount()
  })

  it('keeps Restore disabled once the job is done', async () => {
    registerEndpoint('/api/settings/restore/preview', { method: 'POST', handler: () => summary })
    registerEndpoint('/api/settings/restore', { method: 'POST', handler: () => ({ jobId: 6 }) })
    registerEndpoint('/api/settings/restore/6', () => ({
      id: 6,
      status: 'done',
      result: {},
      error: null,
      warning: null
    }))
    const wrapper = await mountSuspended(SettingsAccountRestore)
    await pickValid(wrapper)
    await wrapper.find('input[data-test="restore-confirm"]').setValue('RESTORE')
    await wrapper.find('[data-test="restore-submit"]').trigger('click')
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1), { timeout: 4000 })
    expect(wrapper.find('[data-test="restore-submit"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('when the poll may still be running, warns, keeps submit and Choose another file disabled', async () => {
    registerEndpoint('/api/settings/restore/preview', { method: 'POST', handler: () => summary })
    registerEndpoint('/api/settings/restore', { method: 'POST', handler: () => ({ jobId: 9 }) })
    pollOverride.current = (handlers) => handlers.onGiveUp(new Error('network'), true)
    const wrapper = await mountSuspended(SettingsAccountRestore)
    await pickValid(wrapper)
    await wrapper.find('input[data-test="restore-confirm"]').setValue('RESTORE')
    await wrapper.find('[data-test="restore-submit"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-test="restore-lost"]').exists()).toBe(true))
    expect(wrapper.find('[data-test="restore-lost"]').text()).toContain('It may still be running.')
    expect(wrapper.text()).not.toContain('Nothing was changed.')
    expect(wrapper.find('[data-test="restore-submit"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="restore-reset"]').attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})
