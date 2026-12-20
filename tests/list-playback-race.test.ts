import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { findEnabledListPosition } from '../src/shared/list-playback'
import { afterEach, expect, it, vi } from 'vitest'
import type { OpenPdfResult, PlaylistEntry } from '../src/shared/types'

const ipc = readFileSync(new URL('../src/main/ipc.ts', import.meta.url), 'utf8')
const listPlayback = ipc.slice(ipc.indexOf('let listTimer:'), ipc.indexOf('/** Load a file straight to the PROGRAM'))

// Run the production list controller with the file load and state store substituted.
const controller = new Function('store', 'openFile', 'findEnabledListPosition', ts.transpileModule(`
  ${listPlayback.replace(/^export /gm, '')}
  return { startListPlayback, stopListPlayback, stepList }
`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText)

function harness() {
  vi.useFakeTimers()
  const playlist: PlaylistEntry[] = ['first', 'second'].map(id => ({
    id, kind: 'list', photoSec: 2, filePath: '', fileName: id, displayName: id, speakerName: '', durationMs: 0,
    items: [{ path: `${id}.mp4`, fileName: 'video', kind: 'video' }, { path: `${id}.png`, fileName: 'photo', kind: 'image' }],
  }))
  const state = { playlist, listPos: -1, listIndex: -1 }
  const store = {
    get: () => state,
    patch: (patch: Partial<typeof state>) => Object.assign(state, patch),
    patchVideo: vi.fn(),
  }
  const openFile = vi.fn<(path: string) => Promise<OpenPdfResult>>()
  openFile.mockResolvedValue({ ok: true })
  const api: {
    startListPlayback: (id: PlaylistEntry['id']) => Promise<void>
    stopListPlayback: () => void
    stepList: (direction: number) => Promise<void>
  } = controller(store, openFile, findEnabledListPosition)
  return { ...api, state, playlist, openFile, patchVideo: store.patchVideo }
}

function deferredLoad() {
  let finish!: (result: OpenPdfResult) => void
  const result = new Promise<OpenPdfResult>(resolve => { finish = resolve })
  return { result, finish }
}

afterEach(() => vi.useRealTimers())

it('does not retry a cancelled item after another command takes over the program', async () => {
  const h = harness()
  const slow = deferredLoad()
  h.openFile.mockReturnValueOnce(slow.result)
  const pending = h.startListPlayback('first')

  h.stopListPlayback()
  slow.finish({ ok: false, cancelled: true })
  await pending
  await vi.advanceTimersByTimeAsync(2000)

  expect(h.openFile.mock.calls.map(([path]) => path)).toEqual(['first.mp4'])
  expect(h.patchVideo).not.toHaveBeenCalled()
})

it('does not replace the current photo timer when an older step for the same list finishes', async () => {
  const h = harness()
  const slow = deferredLoad()
  h.openFile.mockReturnValueOnce(slow.result)
  const pending = h.startListPlayback('first')
  await h.stepList(1)
  slow.finish({ ok: false, cancelled: true })
  await pending

  await vi.advanceTimersByTimeAsync(500)
  expect(h.openFile.mock.calls.map(([path]) => path)).toEqual(['first.mp4', 'first.png'])
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(1500)
  expect(vi.getTimerCount()).toBe(0)
})

it('does not start a video after its list was replaced', async () => {
  const h = harness()
  const slow = deferredLoad()
  h.openFile.mockReturnValueOnce(slow.result)
  const pending = h.startListPlayback('first')
  await h.startListPlayback('second')
  slow.finish({ ok: true })
  await pending

  expect(h.patchVideo).toHaveBeenCalledOnce()
})

it('still skips a bad file in the current list after half a second', async () => {
  const h = harness()
  h.openFile.mockResolvedValueOnce({ ok: false, error: 'Bad file' })
  await h.startListPlayback('first')
  await vi.advanceTimersByTimeAsync(499)
  expect(h.openFile).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  expect(h.openFile.mock.calls.map(([path]) => path)).toEqual(['first.mp4', 'first.png'])
})

it('applies checkbox changes to the next tick of a running loop', async () => {
  const h = harness()
  const entry = h.playlist[0]
  entry.listMode = 'loop'
  entry.items![0].kind = 'image'
  await h.startListPlayback('first')
  entry.items![1].enabled = false
  await vi.advanceTimersByTimeAsync(2000)
  entry.items![1].enabled = true
  await vi.advanceTimersByTimeAsync(2000)
  expect(h.openFile.mock.calls.map(([path]) => path)).toEqual(['first.mp4', 'first.mp4', 'first.png'])
})

it('clears the last position when a finished one-pass list gives way to a presentation', async () => {
  const h = harness()
  h.playlist[0].listMode = 'once'
  await h.startListPlayback('first')
  await h.stepList(1)
  await vi.advanceTimersByTimeAsync(2000)
  expect(h.state.listPos).toBe(1) // the final photo is still on air
  h.stopListPlayback() // openFile and TAKE both do this before changing the program
  expect(h.state).toMatchObject({ listIndex: -1, listPos: -1 })
})
