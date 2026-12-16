import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HtmlDeck } from '../src/main/html-deck'
import { DEFAULT_HTML_CANVAS } from '../src/shared/html-deck'

const electron = vi.hoisted(() => ({ sendInputEvent: vi.fn() }))
vi.mock('node:fs/promises', () => ({ readFile: async () => Buffer.from('<html></html>') }))
vi.mock('electron', () => ({
  BrowserWindow: class {
    webContents = {
      focus: vi.fn(),
      invalidate: vi.fn(),
      loadURL: vi.fn(),
      on: vi.fn(),
      sendInputEvent: electron.sendInputEvent,
      setAudioMuted: vi.fn(),
      setFrameRate: vi.fn(),
      setWebRTCIPHandlingPolicy: vi.fn(),
      setWindowOpenHandler: vi.fn(),
    }

    destroy() {}
    getSize() { return [1600, 900] }
    isDestroyed() { return false }
  },
  session: {
    fromPartition: () => ({
      on: vi.fn(),
      setDevicePermissionHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      setPermissionRequestHandler: vi.fn(),
      setProxy: vi.fn(),
      webRequest: { onBeforeRequest: vi.fn() },
      protocol: { handle: vi.fn() },
    }),
  },
}))

async function openDeck(): Promise<HtmlDeck> {
  const deck = new HtmlDeck('one', DEFAULT_HTML_CANVAS, 'preview')
  await deck.open('test.html')
  deck.frame = { deckId: deck.id, revision: 1, bytes: new Uint8Array(), ...DEFAULT_HTML_CANVAS }
  return deck
}

describe('HTML deck keyboard input in the main process', () => {
  beforeEach(() => electron.sendInputEvent.mockClear())

  it('releases each held key once when the deck moves to the other slot', async () => {
    const deck = await openDeck()
    deck.send({ type: 'keyDown', key: 'ArrowRight', shift: true })
    deck.send({ type: 'keyDown', key: 'ArrowRight', shift: true })
    deck.send({ type: 'keyDown', key: 'ArrowDown', shift: false })

    deck.setSlot('preview')
    expect(electron.sendInputEvent).toHaveBeenCalledTimes(3)

    deck.setSlot('program')
    deck.setSlot('preview')

    expect(electron.sendInputEvent.mock.calls).toEqual([
      [{ type: 'keyDown', keyCode: 'Right', modifiers: ['shift'] }],
      [{ type: 'keyDown', keyCode: 'Right', modifiers: ['shift'] }],
      [{ type: 'keyDown', keyCode: 'Down', modifiers: [] }],
      [{ type: 'keyUp', keyCode: 'Right', modifiers: ['shift'] }],
      [{ type: 'keyUp', keyCode: 'Down', modifiers: [] }],
    ])
    deck.close()
  })

  it('does not repeat normal key releases when a deck moves', async () => {
    const deck = await openDeck()
    deck.send({ type: 'keyDown', key: 'A', shift: true })
    deck.send({ type: 'keyUp', key: 'a', shift: false })
    deck.setSlot('program')

    expect(electron.sendInputEvent.mock.calls).toEqual([
      [{ type: 'keyDown', keyCode: 'A', modifiers: ['shift'] }],
      [{ type: 'char', keyCode: 'A', modifiers: ['shift'] }],
      [{ type: 'keyUp', keyCode: 'a', modifiers: [] }],
    ])
    deck.close()
  })
})
