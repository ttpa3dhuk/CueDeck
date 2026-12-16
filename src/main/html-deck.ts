import { readFile } from 'node:fs/promises'
import { BrowserWindow, session } from 'electron'
import { fitOffscreenSize } from './offscreen-size.js'
import type { HtmlCanvasSize, HtmlDeckFrame, HtmlDeckInput, HtmlDeckSlot } from '../shared/html-deck.js'

export const HTML_DECK_SCHEME = 'cuedeck-html'

const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src data: blob:',
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

const documents = new Map<string, Uint8Array>()
let isolatedSession: Promise<Electron.Session> | undefined
let revision = 0

function getSession(): Promise<Electron.Session> {
  return isolatedSession ??= (async () => {
    const isolated = session.fromPartition('cuedeck-offline-html', { cache: false })
    await isolated.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' })
    isolated.setDevicePermissionHandler(() => false)
    isolated.setPermissionCheckHandler(() => false)
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    isolated.on('will-download', event => event.preventDefault())
    isolated.webRequest.onBeforeRequest((request, callback) => {
      callback({ cancel: !documents.has(request.url) && !/^(data|blob):/.test(request.url) })
    })
    isolated.protocol.handle(HTML_DECK_SCHEME, request => {
      const document = documents.get(request.url)
      if (!document || request.method !== 'GET') return new Response(null, { status: 404 })
      return new Response(document as BodyInit, {
        headers: {
          'Content-Type': 'text/html',
          'Content-Security-Policy': policy,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    })
    return isolated
  })()
}

export class HtmlDeck {
  frame: HtmlDeckFrame | null = null
  private window: BrowserWindow | null = null
  private closed = false
  private readonly url: string
  private readonly heldKeys = new Map<string, { keyCode: string; modifiers: Electron.KeyboardInputEvent['modifiers'] }>()

  constructor(readonly id: string, private size: HtmlCanvasSize, private slot: HtmlDeckSlot) {
    this.url = `${HTML_DECK_SCHEME}://${id}/index.html`
  }

  async open(filePath: string): Promise<void> {
    const [document, isolated] = await Promise.all([readFile(filePath), getSession()])
    if (this.closed) return

    const window = this.window = new BrowserWindow({
      show: false,
      width: this.size.width,
      height: this.size.height,
      frame: false,
      thickFrame: false,
      enableLargerThanScreen: true,
      webPreferences: {
        session: isolated,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        offscreen: { useSharedTexture: false, deviceScaleFactor: 1 },
        devTools: false,
      },
    })
    fitOffscreenSize(window, this.size.width, this.size.height, 'HTML deck')
    const contents = window.webContents
    contents.setAudioMuted(true)
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-frame-navigate', event => event.preventDefault())
    contents.on('will-redirect', event => event.preventDefault())
    contents.on('render-process-gone', () => this.close())
    contents.setFrameRate(24)
    contents.on('paint', (_event, _dirty, image) => {
      if (image.isEmpty()) return
      this.frame = { revision: ++revision, deckId: this.id, bytes: image.toJPEG(85), ...image.getSize() }
    })
    documents.set(this.url, new Uint8Array(document))
    await contents.loadURL(this.url)
    if (!window.isDestroyed()) contents.invalidate()
  }

  resize(size: HtmlCanvasSize): void {
    if (size.width === this.size.width && size.height === this.size.height) return
    this.size = size
    const window = this.window
    if (!window || window.isDestroyed()) return
    fitOffscreenSize(window, size.width, size.height, 'HTML deck')
    window.webContents.invalidate()
  }

  send(input: HtmlDeckInput): void {
    const contents = this.window?.webContents
    if (!contents || !this.frame) return
    contents.focus()
    if (input.type === 'click') {
      const { x, y, width, height } = input
      if (width !== this.frame.width || height !== this.frame.height) return
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 ||
          x >= width || y >= height) return
      contents.sendInputEvent({ type: 'mouseMove', x, y })
      contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
      contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
      return
    }
    if ((input.type !== 'keyDown' && input.type !== 'keyUp') || typeof input.key !== 'string') return
    const keyCode = input.key === ' ' ? 'Space' : input.key
    if (!/^(?:[a-z0-9]|Space|Enter|Arrow(?:Left|Right|Up|Down)|Page(?:Up|Down)|Home|End|Backspace|Escape|[.,])$/i.test(keyCode)) return
    const electronKey = keyCode.replace(/^Arrow/, '')
    const key = electronKey.toLowerCase()
    const modifiers: Electron.KeyboardInputEvent['modifiers'] = input.shift ? ['shift'] : []
    contents.sendInputEvent({ type: input.type, keyCode: electronKey, modifiers })
    if (input.type === 'keyDown') this.heldKeys.set(key, { keyCode: electronKey, modifiers })
    else this.heldKeys.delete(key)
    if (input.type === 'keyDown' && input.key.length === 1) {
      contents.sendInputEvent({ type: 'char', keyCode: input.key, modifiers })
    }
  }

  setSlot(slot: HtmlDeckSlot): void {
    if (slot === this.slot) return
    this.slot = slot
    // TAKE preserves the deck, but the old slot can no longer deliver its keyUp.
    const window = this.window
    if (window && !window.isDestroyed()) {
      for (const key of this.heldKeys.values()) {
        window.webContents.sendInputEvent({ type: 'keyUp', ...key })
      }
    }
    this.heldKeys.clear()
  }

  close(): void {
    this.closed = true
    this.heldKeys.clear()
    documents.delete(this.url)
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.window = null
    this.frame = null
  }
}
