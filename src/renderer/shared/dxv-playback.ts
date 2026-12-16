import type { VideoState } from '../../shared/types'
import { videoPosition } from './video'
import { dxvEnabled } from '../../shared/dxv-enabled'

type DxvInfo = { width: number; height: number; fps: number; durationSec: number }
type Source = { sha1: string; info: DxvInfo; playbackKey?: string }

export class DxvPlayback {
  private source: Source | null = null
  private playback: AbortController | null = null
  private generation = 0
  ready = false
  private query = ''

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly deck: 'preview' | 'program' | 'overlay',
    private readonly getVideo: () => VideoState,
    private readonly callbacks: {
      duration?: (seconds: number) => void
      ended?: () => void
      frame?: () => void
      error?: () => void
    } = {},
  ) {}

  clear(): void {
    this.generation++
    this.playback?.abort()
    this.playback = null
    this.source = null
    this.ready = false
  }

  async open(path: string | null | undefined, sha1: string | null | undefined, id?: string): Promise<void> {
    if (!dxvEnabled || !sha1 || !path?.toLowerCase().endsWith('.mov')) return
    const generation = this.generation
    try {
      const query = new URLSearchParams({ v: sha1, deck: this.deck })
      if (id) query.set('id', id)
      const response = await fetch(`cuedeck-media://dxv-preview/info?${query}`)
      if (!response.ok) return
      const info = await response.json() as DxvInfo
      if (generation !== this.generation) return
      this.query = query.toString()
      this.source = { sha1, info }
      this.callbacks.duration?.(info.durationSec)
      this.sync(this.getVideo())
    } catch {
      // The standard media failure remains visible.
    }
  }

  sync(video: VideoState): void {
    const source = this.source
    if (!source) return
    const key = JSON.stringify([video.playing, video.anchorSec, video.anchorAt, video.seekSeq, video.range])
    if (source.playbackKey === key) return
    source.playbackKey = key
    this.playback?.abort()
    const controller = new AbortController()
    this.playback = controller
    const canvas = this.canvas
    const context = canvas.getContext('2d')
    if (!context) return
    const { width, height, fps, durationSec } = source.info
    const end = video.range?.outSec ?? durationSec
    const start = Math.max(0, Math.min(videoPosition(video), durationSec - 1 / fps))

    void (async () => {
      const response = await fetch(
        `cuedeck-media://dxv-preview/frames?${this.query}&start=${start}&packing=gzip`,
        { signal: controller.signal },
      )
      if (!response.ok || !response.body) throw new Error('DXV preview stream unavailable')
      const body = response.headers.get('Content-Type') === 'application/gzip'
        ? response.body.pipeThrough(new DecompressionStream('gzip'))
        : response.body
      const reader = body.getReader()
      const frame = new ImageData(width, height)
      let filled = 0
      let index = 0
      try {
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read()
          if (done) break
          for (let offset = 0; offset < value.length;) {
            const size = Math.min(value.length - offset, frame.data.length - filled)
            frame.data.set(value.subarray(offset, offset + size), filled)
            offset += size
            filled += size
            if (filled !== frame.data.length) continue

            const at = start + index / fps
            if (index && at >= end) {
              this.callbacks.ended?.()
              return
            }
            if (video.playing) {
              const due = (video.anchorAt ?? Date.now()) + (at - video.anchorSec) * 1000
              const delay = due - Date.now()
              if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
            }
            if (controller.signal.aborted) return
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width
              canvas.height = height
            }
            context.putImageData(frame, 0, 0)
            canvas.classList.remove('hidden')
            this.ready = true
            this.callbacks.frame?.()
            if (!video.playing) return
            filled = 0
            index++
          }
        }
        if (!controller.signal.aborted && video.playing) this.callbacks.ended?.()
      } finally {
        await reader.cancel().catch(() => undefined)
      }
    })().catch(error => {
      if (controller.signal.aborted) return
      window.api.diag.log('error', 'DXV playback failed', String(error))
      canvas.classList.add('hidden')
      this.callbacks.error?.()
    })
  }
}
