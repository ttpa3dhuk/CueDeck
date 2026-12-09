import type { AppState } from '../../shared/types'
import { DxvPlayback } from './dxv-playback'

export class DxvOverlayView {
  private readonly canvas = document.createElement('canvas')
  private readonly playback: DxvPlayback
  private overlay: AppState['dxvOverlay'] = null

  constructor(parent: HTMLElement) {
    this.canvas.className = 'dxv-overlay-layer hidden'
    this.canvas.setAttribute('aria-hidden', 'true')
    parent.append(this.canvas)
    this.playback = new DxvPlayback(this.canvas, 'overlay', () => ({
      playing: Boolean(this.overlay),
      anchorAt: this.overlay?.at ?? null,
      anchorSec: 0,
      durationSec: this.overlay?.durationSec ?? 0,
      muted: true,
    }), { ended: () => this.canvas.classList.add('hidden') })
  }

  update(overlay: AppState['dxvOverlay']): void {
    if (this.overlay?.id === overlay?.id) return
    this.playback.clear()
    this.canvas.classList.add('hidden')
    this.overlay = overlay
    if (overlay) void this.playback.open(overlay.path, overlay.sha1, overlay.id)
  }
}
