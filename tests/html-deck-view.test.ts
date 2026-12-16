import { afterEach, describe, expect, it, vi } from 'vitest'
import { HtmlDeckView } from '../src/renderer/shared/html-deck'

class DeckImage extends EventTarget {
  classList = { add: vi.fn(), remove: vi.fn() }
  dataset = {}
  removeAttribute = vi.fn()
  blur = vi.fn(() => this.dispatchEvent(new Event('blur')))
}

function keyEvent(type: 'keydown' | 'keyup', key: string, code = key, modifiers: KeyboardEventInit = {}): Event {
  return Object.assign(new Event(type, { cancelable: true }), { key, code, shiftKey: false }, modifiers)
}

async function setup() {
  vi.useFakeTimers()
  const image = new DeckImage()
  const input = vi.fn()
  const frame = vi.fn().mockResolvedValue({
    revision: 1, deckId: 'deck', bytes: new Uint8Array([0]), width: 1600, height: 900,
  })
  const deckWindow = Object.assign(new EventTarget(), { api: { htmlDeck: { frame, input } } })
  vi.stubGlobal('window', deckWindow)
  const view = new HtmlDeckView()
  view.show(image as unknown as HTMLImageElement, 'preview', true)
  await vi.advanceTimersByTimeAsync(0)
  return { image, input, view, deckWindow }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('interactive HTML presentations', () => {
  it('releases Escape before leaving focus', async () => {
    const { image, input, view } = await setup()
    image.dispatchEvent(keyEvent('keydown', 'Escape'))
    image.dispatchEvent(keyEvent('keyup', 'Escape'))
    expect(image.blur).toHaveBeenCalledOnce()
    expect(input.mock.calls).toEqual([
      ['preview', 'deck', { type: 'keyDown', key: 'Escape', shift: false }],
      ['preview', 'deck', { type: 'keyUp', key: 'Escape', shift: false }],
    ])
    view.clear()
  })

  it('releases the original key when the modifiers change', async () => {
    const { image, input, view } = await setup()
    image.dispatchEvent(keyEvent('keydown', 'A', 'KeyA', { shiftKey: true }))
    image.dispatchEvent(keyEvent('keyup', 'a', 'KeyA', { shiftKey: false, ctrlKey: true }))
    image.dispatchEvent(keyEvent('keyup', 'a', 'KeyA'))
    image.dispatchEvent(keyEvent('keydown', 'b', 'KeyB', { ctrlKey: true }))
    image.dispatchEvent(keyEvent('keyup', 'b', 'KeyB'))
    expect(input.mock.calls).toEqual([
      ['preview', 'deck', { type: 'keyDown', key: 'A', shift: true }],
      ['preview', 'deck', { type: 'keyUp', key: 'A', shift: true }],
    ])
    view.clear()
  })

  it.each(['image', 'window', 'clear'] as const)('releases an arrow on %s and ignores late repeats and release', async trigger => {
    const { image, input, view, deckWindow } = await setup()
    image.dispatchEvent(keyEvent('keydown', 'ArrowRight', 'ArrowRight', { shiftKey: false }))
    image.dispatchEvent(keyEvent('keydown', 'ArrowRight', 'ArrowRight', { repeat: true }))
    if (trigger === 'clear') view.clear()
    else (trigger === 'image' ? image : deckWindow).dispatchEvent(new Event('blur'))
    image.dispatchEvent(keyEvent('keydown', 'ArrowRight', 'ArrowRight', { repeat: true }))
    image.dispatchEvent(keyEvent('keyup', 'ArrowRight'))
    expect(input.mock.calls).toEqual([
      ['preview', 'deck', { type: 'keyDown', key: 'ArrowRight', shift: false }],
      ['preview', 'deck', { type: 'keyDown', key: 'ArrowRight', shift: false }],
      ['preview', 'deck', { type: 'keyUp', key: 'ArrowRight', shift: false }],
    ])
    view.clear()
  })
})
