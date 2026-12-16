import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { StateStore, initialDeckState, initialVideoState } from '../src/main/state'
import { videoReportId } from '../src/shared/program-source'
import { clampVideoPosition, endVideo, normalizeVideoRange } from '../src/shared/video-range'
import type { SlideMedia, VideoDeck } from '../src/shared/types'

function setup() {
  const store = new StateStore()
  const source = readFileSync(new URL('../src/main/ipc.ts', import.meta.url), 'utf8')
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const block = (first: string, last: string): string =>
    source.slice(source.indexOf(`ipcMain.handle('${first}'`), source.indexOf(`ipcMain.handle('${last}'`))
  const autoVideoAdvance = { run: vi.fn(() => false) }
  const stepList = vi.fn()
  const modes = { list: false, auto: false }
  const bindings = {
    ipcMain: { handle: (name: string, handler: (...args: unknown[]) => unknown) => handlers.set(name, handler) },
    store, videoReportId, clampVideoPosition, endVideo, normalizeVideoRange,
    autoVideoPending: null, autoVideoTarget: () => modes.auto, autoVideoAdvance, isListPlaying: () => modes.list, stepList,
  }
  const body = block('preview:video:set-duration', 'note:update') + block('video:set-duration', 'video:set-loop')
  new Function(...Object.keys(bindings), ts.transpile(body, { target: ts.ScriptTarget.ES2022 }))(...Object.values(bindings))
  return {
    store, modes, autoVideoAdvance, stepList,
    video: (deck: VideoDeck) => deck === 'program' ? store.get().video : store.get().preview.video,
    load(deck: VideoDeck, sha1: string) {
      const video = { ...initialVideoState(), playing: true, anchorAt: Date.now() }
      if (deck === 'program') store.patch({ pdfPath: '/video.mp4', pdfSha1: sha1, fileKind: 'video', video })
      else store.patchPreview({ ...initialDeckState(), path: '/video.mp4', sha1, kind: 'video', video })
    },
    send(deck: VideoDeck, event: 'set-duration' | 'ended', ...args: unknown[]) {
      return handlers.get(`${deck === 'preview' ? 'preview:' : ''}video:${event}`)!(null, ...args)
    },
  }
}

describe('decoder reports after a deck change', () => {
  it.each(['program', 'preview'] as const)('rejects late duration and EOF on %s after reloading the same file', deck => {
    const qa = setup()
    qa.load(deck, 'sha')
    const oldDuration = videoReportId(qa.store.get(), deck, 'duration')
    const oldEnd = videoReportId(qa.store.get(), deck, 'ended')
    qa.load(deck, 'sha')
    qa.send(deck, 'set-duration', 31, oldDuration)
    qa.send(deck, 'ended', oldEnd)
    expect(qa.video(deck)).toMatchObject({ durationSec: 0, playing: true })
    qa.send(deck, 'set-duration', 12, videoReportId(qa.store.get(), deck, 'duration'))
    expect(qa.video(deck).durationSec).toBe(12)
    qa.send(deck, 'ended', videoReportId(qa.store.get(), deck, 'ended'))
    expect(qa.video(deck).playing).toBe(false)
  })

  it('rejects old EOF before auto-advance and list playback', () => {
    const qa = setup()
    qa.load('program', 'old')
    const oldEnd = videoReportId(qa.store.get(), 'program', 'ended')
    qa.load('program', 'new')
    qa.modes.auto = qa.modes.list = true
    qa.send('program', 'ended', oldEnd)
    expect(qa.autoVideoAdvance.run).not.toHaveBeenCalled()
    expect(qa.stepList).not.toHaveBeenCalled()
    qa.send('program', 'ended', videoReportId(qa.store.get(), 'program', 'ended'))
    expect(qa.autoVideoAdvance.run).toHaveBeenCalledOnce()
    expect(qa.stepList).toHaveBeenCalledWith(1)
  })

  it('keeps metadata valid across a seek and drops the previous EOF', () => {
    const qa = setup()
    qa.load('program', 'sha')
    const duration = videoReportId(qa.store.get(), 'program', 'duration')
    const ended = videoReportId(qa.store.get(), 'program', 'ended')
    qa.store.patchVideo({ anchorSec: 3 })
    qa.send('program', 'set-duration', 12, duration)
    qa.send('program', 'ended', ended)
    expect(qa.video('program')).toMatchObject({ durationSec: 12, playing: true })
  })

  it('updates the playback revision on PPTX slide changes even if the embedded clip URL is reused', () => {
    const qa = setup()
    const clip = (slide: number): SlideMedia => ({ slide, file: 'clip.mp4', rect: { x: 0, y: 0, w: 1, h: 1 } })
    qa.store.patch({ pdfPath: '/slides.pptx', pdfSha1: 'deck', fileKind: 'pptx', currentSlide: 1, slideMedia: [clip(1), clip(2)] })
    const first = videoReportId(qa.store.get(), 'program', 'duration')
    expect(first).toBeTruthy()
    qa.store.patch({ currentSlide: 2 })
    expect(videoReportId(qa.store.get(), 'program', 'duration')).not.toBe(first)
    expect(videoReportId(qa.store.get(), 'program', 'duration', 'cuedeck-media://stream/program?v=old')).toBeNull()
    qa.send('program', 'set-duration', 31, first)
    expect(qa.video('program').durationSec).toBe(0)
    qa.send('program', 'set-duration', 12, videoReportId(qa.store.get(), 'program', 'duration'))
    expect(qa.video('program').durationSec).toBe(12)
  })
})
