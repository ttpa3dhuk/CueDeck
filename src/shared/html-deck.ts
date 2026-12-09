// Keep a 1600 × 900 viewport so fixed-size slide stages do not shrink before scaling.
export const HTML_DECK_WIDTH = 1600
export const HTML_DECK_HEIGHT = 900

export interface HtmlCanvasSize {
  width: number
  height: number
}

export const DEFAULT_HTML_CANVAS: HtmlCanvasSize = { width: HTML_DECK_WIDTH, height: HTML_DECK_HEIGHT }
export const MIN_HTML_CANVAS_SIDE = 128
export const MAX_HTML_CANVAS_SIDE = 4096
export const MAX_HTML_CANVAS_PIXELS = 4096 * 2160

export function sanitizeHtmlCanvasSize(value: unknown): HtmlCanvasSize | undefined {
  if (!value || typeof value !== 'object') return undefined
  const { width, height } = value as Partial<HtmlCanvasSize>
  if (typeof width !== 'number' || typeof height !== 'number' ||
      !Number.isInteger(width) || !Number.isInteger(height) ||
      width < MIN_HTML_CANVAS_SIDE || height < MIN_HTML_CANVAS_SIDE ||
      width > MAX_HTML_CANVAS_SIDE || height > MAX_HTML_CANVAS_SIDE ||
      width * height > MAX_HTML_CANVAS_PIXELS) return undefined
  return { width, height }
}

export type HtmlDeckSlot = 'program' | 'preview'
export type HtmlDeckFrame = { revision: number; deckId: string; bytes: Uint8Array; width: number; height: number }
export type HtmlDeckInput =
  | { type: 'click'; x: number; y: number; width: number; height: number }
  | { type: 'keyDown' | 'keyUp'; key: string; shift: boolean }
