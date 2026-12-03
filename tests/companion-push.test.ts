import { afterEach, expect, it, vi } from 'vitest'
import { companionVars } from '../src/main/remote/companion-vars'
import { configureCompanionPush } from '../src/main/remote/companion-push'
import { initialState } from '../src/main/state'

vi.mock('../src/main/diag', () => ({ log: { info: vi.fn(), warn: vi.fn() } }))

afterEach(() => {
  configureCompanionPush(null, () => {})
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('keeps older Companion imports working and retries new variables after reimport', async () => {
  vi.useFakeTimers()
  let reimported = false
  const received = new Map<string, string>()
  const snapshot = companionVars(initialState(), Date.now(), 0)
  const fetch = vi.fn(async (url: string) => {
    const address = new URL(url)
    const key = decodeURIComponent(address.pathname.split('/')[3]) as keyof typeof snapshot
    if (!reimported && (key.startsWith('cuedeck_ndi_') || key === 'cuedeck_syphon_prompter_state')) return { status: 404, ok: false }
    received.set(key, address.searchParams.get('value')!)
    return { status: 200, ok: true }
  })
  vi.stubGlobal('fetch', fetch)
  const status = vi.fn()
  configureCompanionPush('127.0.0.1:8000', status)
  await vi.advanceTimersByTimeAsync(10)
  expect(status).toHaveBeenLastCalledWith({ state: 'on' })
  expect(received.get('cuedeck_timer')).toBe(snapshot.cuedeck_timer)
  expect(received.has('cuedeck_ndi_program_state')).toBe(false)

  reimported = true
  await vi.advanceTimersByTimeAsync(5250)
  expect(received.get('cuedeck_ndi_program_state')).toBe('off')
})

it('reports a missing import when Companion rejects the heartbeat variable', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 404, ok: false })))
  const status = vi.fn()
  configureCompanionPush('127.0.0.1:8000', status)
  await vi.advanceTimersByTimeAsync(10)
  expect(status).toHaveBeenLastCalledWith({ state: 'error', error: expect.stringContaining('cuedeck_seen') })
})
