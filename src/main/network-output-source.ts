import { ipcMain, screen, type BrowserWindow, type NativeImage } from 'electron'
import log from 'electron-log/main'
import { acquireFrameTap, type FrameTapLease } from './frame-tap.js'
import { isGpuAudienceActive } from './gpu-audience-arbiter.js'
import { allowAudienceCapture } from './stream/streamer.js'
import { acquireGhost, createHiddenAudienceWindow, createHiddenSpeakerWindow, createOmtAudioWindow,
  getActiveWindows, ghostWindow, releaseGhost } from './windows.js'
import { ProgramAudioTimeline, ProgramVideoTimeline, type ProgramVideoCursor } from './program-playout.js'
import { captureNdiTab } from './ndi/tab-video.js'
import { clearProgramBitmapCache } from './program-bitmap-cache.js'

type Role = 'audience' | 'speaker'
type Listener = (image: NativeImage) => void
interface VideoSource {
  sizes: Map<Listener, { height: number; fps: number }>
  win: BrowserWindow | null
  tap: FrameTapLease | null
  fast: { key: string; active: boolean; release?: () => void } | null
  watch: NodeJS.Timeout | null
  latest: NativeImage | null
}
const sources = new Map<Role, VideoSource>()
const networkAudienceWindows = new WeakSet<BrowserWindow>()

function deliver(source: VideoSource, image: NativeImage): void {
  source.latest = image
  for (const listener of source.sizes.keys()) {
    try { listener(image) } catch (error) { log.warn('network video sink:', error) }
  }
}

function followFast(source: VideoSource, target: BrowserWindow, height: number): void {
  const fps = Math.max(...Array.from(source.sizes.values(), sink => sink.fps))
  // Full-HD readback through the capture renderer improves NDI on Mac.
  // On Shuttle, the same path reduced throughput below the window subscription.
  const key = process.platform === 'darwin' && height <= 1080 && fps > 30 ? `${height}:${fps}` : ''
  if (key === (source.fast?.key ?? '')) return
  if (source.fast?.active) programVideo.markCut()
  source.fast?.release?.()
  source.fast = null
  if (!key) return
  const fast: NonNullable<VideoSource['fast']> = { key, active: false }
  source.fast = fast
  try {
    fast.release = captureNdiTab(target, height, fps, image => {
      if (source.fast !== fast) return
      if (!fast.active) programVideo.markCut()
      fast.active = true
      deliver(source, image)
    }, () => {
      if (source.fast === fast && fast.active) {
        fast.active = false
        programVideo.markCut()
      }
    }).release
  } catch (error) { log.warn('ndi: could not start tab capture', error) }
}

function follow(role: Role, source: VideoSource): void {
  const holder = 'network-output'
  const height = Math.max(...Array.from(source.sizes.values(), sink => sink.height))
  const gpu = role === 'audience' && isGpuAudienceActive()
  const existing = gpu ? ghostWindow(role) : getActiveWindows().get(role)
  let target: BrowserWindow
  if (existing && !existing.isDestroyed()) {
    releaseGhost(role, holder)
    target = existing
  } else {
    if (gpu) return
    const scale = screen.getPrimaryDisplay().scaleFactor || 1
    const widthDip = Math.round(height * 16 / 9 / scale)
    const heightDip = Math.round(height / scale)
    target = acquireGhost(role, holder, () => {
      if (role === 'speaker') return createHiddenSpeakerWindow()
      const win = createHiddenAudienceWindow(widthDip, heightDip)
      networkAudienceWindows.add(win)
      return win
    })
    if (networkAudienceWindows.has(target)) {
      const [width, currentHeight] = target.getContentSize()
      if (width !== widthDip || currentHeight !== heightDip) target.setContentSize(widthDip, heightDip)
    }
  }
  if (source.win === target && source.tap) {
    if (role === 'audience') followFast(source, target, height)
    return
  }
  if (role === 'audience' && source.win && programVideoUsers > 0) programVideo.markCut()
  source.tap?.release()
  source.fast?.release?.()
  source.fast = null
  source.tap = null
  source.win = target
  source.latest = null
  source.tap = acquireFrameTap(target.webContents, holder, image => {
    if (!source.fast?.active) deliver(source, image)
  })
  if (role === 'audience') followFast(source, target, height)
  const kick = (): void => {
    if (source.win === target && !target.isDestroyed()) target.webContents.invalidate()
  }
  if (target.webContents.isLoading()) target.webContents.once('did-finish-load', kick)
  else kick()
}

/** Both encoders sample the same compositor. Senders pace their own output. */
export function acquireNetworkVideo(role: Role, fps: number, listener: Listener, height: number): { release(): void; setFps(fps: number): void } {
  let source = sources.get(role)
  if (!source) {
    source = { sizes: new Map(), win: null, tap: null, fast: null, watch: null, latest: null }
    sources.set(role, source)
  }
  const current = source
  const release = (): void => {
    if (!current.sizes.delete(listener) || current.sizes.size) return
    if (current.watch) clearInterval(current.watch)
    current.tap?.release()
    current.fast?.release?.()
    current.win = null
    current.latest = null
    sources.delete(role)
    releaseGhost(role, 'network-output')
  }
  current.sizes.set(listener, { height, fps })
  try {
    follow(role, current)
    if (current.latest) listener(current.latest)
    if (!current.watch) current.watch = setInterval(() => {
      try { follow(role, current) }
      catch (error) { log.warn('network video capture:', error) }
    }, 250)
  } catch (error) { release(); throw error }
  return { release, setFps: (fps) => {
    const sink = current.sizes.get(listener)
    if (!sink || sink.fps === fps) return
    sink.fps = fps
    follow(role, current)
  } }
}

const programVideo = new ProgramVideoTimeline()
let programVideoUsers = 0
let lastProgramImage: NativeImage | null = null

export function markProgramTransition(): void { programVideo.markCut() }

/** Both program encoders read one bounded capture timeline at their own free slots. */
export function acquireProgramVideo(fps: number, height: number): { cursor: ProgramVideoCursor; release(): void; setFps(fps: number): void } {
  const lease = acquireNetworkVideo('audience', fps, image => {
    if (image === lastProgramImage) return
    lastProgramImage = image
    programVideo.push(image)
  }, height)
  programVideoUsers++
  const cursor = programVideo.consumer()
  let released = false
  return { cursor, setFps: lease.setFps, release: () => {
    if (released) return
    released = true
    lease.release()
    if (--programVideoUsers === 0) {
      programVideo.reset()
      clearProgramBitmapCache()
      lastProgramImage = null
    }
  } }
}

export interface ProgramAudioChunk {
  sampleRate: number
  channels: number
  frames: number
  data: Float32Array
}
const audio = new Set<(chunk: ProgramAudioChunk) => void>()
const programAudio = new ProgramAudioTimeline()
let audioWindow: BrowserWindow | null = null
let registered = false
let audioPump: NodeJS.Timeout | null = null

function scheduleAudio(): void {
  if (audioPump || !audio.size) return
  const due = programAudio.nextDueAt()
  if (due === null) return
  audioPump = setTimeout(() => {
    audioPump = null
    const chunk = programAudio.due()
    if (chunk) for (const sink of audio) {
      try { sink(chunk) } catch (error) { log.warn('network audio sink:', error) }
    }
    scheduleAudio()
  }, Math.max(1, due - performance.now()))
}

/** One tab audio capture and resampler; both transports receive the same planar PCM. */
export function acquireProgramAudio(fn: (chunk: ProgramAudioChunk) => void): () => void {
  if (!registered) {
    ipcMain.on('omt:audio', (event, chunk: ProgramAudioChunk) => {
      if (!audioWindow || event.sender !== audioWindow.webContents || !(chunk?.data instanceof Float32Array)) return
      if (chunk.channels !== 2 || chunk.sampleRate !== 48000 || chunk.frames <= 0 || chunk.data.length !== chunk.frames * 2) return
      programAudio.push(chunk)
      scheduleAudio()
    })
    registered = true
  }
  if (!audioWindow || audioWindow.isDestroyed()) {
    const win = createOmtAudioWindow()
    allowAudienceCapture(win)
    audioWindow = win
    win.on('closed', () => { if (audioWindow === win) { audioWindow = null; programAudio.reset() } })
  }
  audio.add(fn)
  return () => {
    if (!audio.delete(fn) || audio.size) return
    if (audioPump) clearTimeout(audioPump)
    audioPump = null
    programAudio.reset()
    if (audioWindow && !audioWindow.isDestroyed()) audioWindow.destroy()
    audioWindow = null
  }
}
