import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({ enabled: true }))
vi.mock('electron', () => ({
  app: { getVersion: () => 'test' },
  BrowserWindow: {}, dialog: {}, shell: {},
  ipcMain: { handle: vi.fn() },
}))
vi.mock('../src/main/diag', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../src/main/display-mapping', () => ({
  getRemoteSettings: () => ({ enabled: runtime.enabled, httpPort: 0, oscPort: 0, lan: false, companionPush: false, companionHost: '127.0.0.1:8000' }),
  getMidiInputs: () => [], setMidiInputs: vi.fn(), setRemoteSettings: vi.fn(), validHost: () => null,
}))
vi.mock('../src/main/remote/companion-push', () => ({ configureCompanionPush: vi.fn() }))

import { ipcMain } from 'electron'
import { initialState, store } from '../src/main/state'
import { captureIpcHandlers, initRemote } from '../src/main/remote/server'

let port: number
const configureNdi = vi.fn((_event: unknown, patch: { enabled: { program: boolean } }) => {
  const ndi = store.get().ndi
  const enabled = patch.enabled.program
  store.patch({ ndi: {
    ...ndi,
    enabled: { ...ndi.enabled, program: enabled },
    outputs: {
      ...ndi.outputs,
      program: { ...ndi.outputs.program, state: enabled ? 'on' : 'off',
        receivers: enabled ? 2 : 0, program: enabled, preview: false },
    },
  } })
  return { ok: true }
})
const starts = vi.fn(() => store.patchTimer({ running: true, startedAt: Date.now() }))
const servers: http.Server[] = []
const originalCreateServer = http.createServer
const createServer = vi.spyOn(http, 'createServer').mockImplementation((...args: Parameters<typeof http.createServer>) => {
  const server = originalCreateServer(...args)
  servers.push(server)
  return server
})

function request(method: string, path: string, headers: http.OutgoingHttpHeaders = {}) {
  return new Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path, headers, agent: false }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(2000, () => req.destroy(new Error('test HTTP timeout')))
    req.end()
  })
}

beforeAll(async () => {
  captureIpcHandlers()
  ipcMain.handle('timer:start', starts)
  ipcMain.handle('ndi:configure', configureNdi)
  await initRemote()
  const server = servers.find(s => (s.address() as AddressInfo | null)?.family === 'IPv4')
  if (!server) throw new Error('test server did not bind IPv4 loopback')
  port = (server.address() as AddressInfo).port
})
beforeEach(() => {
  store.patch(initialState())
  starts.mockClear()
})
afterAll(async () => {
  runtime.enabled = false
  await initRemote()
  createServer.mockRestore()
})

describe('remote HTTP method compatibility', () => {
  it.each(['GET', 'POST'])('rejects cross-site %s without executing a command when the key is off', async method => {
    const res = await request(method, '/api/timer/start', { origin: 'https://attacker.example', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' })
    expect(res.status).toBe(403)
    expect(starts).not.toHaveBeenCalled()
    expect(store.get().timer.running).toBe(false)
  })
  it.each(['GET', 'POST'])('%s still executes an existing controller command exactly once', async method => {
    const res = await request(method, '/api/timer/start')
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, command: 'timer/start' })
    expect(starts).toHaveBeenCalledTimes(1)
    expect(store.get().timer.running).toBe(true)
  })

  it('HEAD on a command does not execute it', async () => {
    const res = await request('HEAD', '/api/timer/start')
    expect(starts).not.toHaveBeenCalled()
    expect(store.get().timer.running).toBe(false)
    expect(res.status).toBe(405)
    expect(res.headers.allow).toBe('GET, POST')
    expect(res.body).toBe('')
  })

  it.each(['/', '/api/state', '/api/timer/text'])('HEAD on %s remains read-only and available', async path => {
    const res = await request('HEAD', path)
    expect(res.status).toBe(200)
    expect(res.body).toBe('')
    expect(starts).not.toHaveBeenCalled()
    expect(store.get().timer.running).toBe(false)
  })

  it.each(['OPTIONS', 'PUT', 'DELETE'])('%s cannot execute a command', async method => {
    expect((await request(method, '/api/timer/start')).status).toBe(405)
    expect(starts).not.toHaveBeenCalled()
  })
})

it('dispatches NDI commands over HTTP and exposes actual tally separately from the enabled setting', async () => {
  const on = await request('POST', '/api/ndi/program/on')
  expect(on.status).toBe(200)
  expect(configureNdi).toHaveBeenLastCalledWith(expect.anything(), { enabled: { program: true } })
  const state = JSON.parse((await request('GET', '/api/state')).body)
  expect(state.ndi.program).toEqual({ enabled: true, on: true, state: 'on', receivers: 2, program: true, preview: false })
  expect(state.ndi.timer).toMatchObject({ enabled: false, on: false })
  expect(state.ndi.prompter).toMatchObject({ enabled: false, on: false })

  expect((await request('POST', '/api/ndi/program/toggle')).status).toBe(200)
  expect(configureNdi).toHaveBeenLastCalledWith(expect.anything(), { enabled: { program: false } })
  expect(JSON.parse((await request('GET', '/api/state')).body).ndi.program).toMatchObject({ enabled: false, on: false, receivers: 0, program: false })
})
