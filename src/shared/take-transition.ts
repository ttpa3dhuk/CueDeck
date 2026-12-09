export const DEFAULT_TAKE_FADE_MS = 300
export const FADE_MAX_MS = 400
export const TAKE_FADE_MAX_MS = FADE_MAX_MS

export function sanitizeTakeFadeMs(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(100, Math.min(TAKE_FADE_MAX_MS, Math.round(value)))
    : DEFAULT_TAKE_FADE_MS
}

/** One-shot event, never persisted or replayed when a window is created. */
export interface TakeTransition {
  id: string
  durationMs: number
  /** Keep the outgoing picture on a cut until the next video has decoded a frame. */
  holdUntilReady?: boolean
  /** In-place slide navigation keeps media on the program route. */
  scope?: 'slide'
  pushDirection?: import('./pptx-transition.js').PushDirection
  slideEffect?: Exclude<import('./pptx-transition.js').PptxSlideTransition, number>
  buildAnimation?: import('./types.js').SlideBuildAnimation
}
