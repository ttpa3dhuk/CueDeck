import { MAX_HTML_PACKAGE_BYTES, parseHtmlPackage } from './html-package.js'
import { readFile, stat } from 'node:fs/promises'
import { BrowserWindow, session } from 'electron'
import { fitOffscreenSize } from './offscreen-size.js'
import type { HtmlCanvasSize, HtmlDeckFrame, HtmlDeckInput, HtmlDeckSlot } from '../shared/html-deck.js'

export const HTML_DECK_SCHEME = 'cuedeck-html'

const policy = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

type HtmlResource = { bytes: Buffer; type: string }
const documents = new Map<string, { owner: number; files: Map<string, HtmlResource> }>()
function resourceOf(raw: string) {
  try {
    const url = new URL(raw)
    if (url.protocol !== HTML_DECK_SCHEME + ':') return undefined
    const deck = documents.get(url.host)
    const file = deck?.files.get(decodeURIComponent(url.pathname.slice(1)))
    return file && deck ? { ...file, owner: deck.owner } : undefined
  } catch { return undefined }
}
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
      const resource = resourceOf(request.url)
      callback({ cancel: (!resource || resource.owner !== request.webContentsId) && !/^(data|blob):/.test(request.url) })
    })
    isolated.protocol.handle(HTML_DECK_SCHEME, request => {
      const resource = resourceOf(request.url)
      if (!resource || request.method !== 'GET') return new Response(null, { status: 404 })
      const headers = new Headers({
        'Content-Type': resource.type,
        'Content-Security-Policy': policy,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      const range = request.headers.get('Range')
      if (range && /^(audio|video)\//.test(resource.type)) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range)
        const size = resource.bytes.length
        const start = match ? Number(match[1]) : size
        const end = match?.[2] ? Math.min(Number(match[2]), size - 1) : size - 1
        if (start >= size || end < start) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
        headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
        headers.set('Accept-Ranges', 'bytes')
        headers.set('Content-Length', String(end - start + 1))
        return new Response(resource.bytes.subarray(start, end + 1) as Uint8Array<ArrayBuffer>, { status: 206, headers })
      }
      headers.set('Content-Length', String(resource.bytes.length))
      return new Response(resource.bytes as Uint8Array<ArrayBuffer>, { headers })
    })
    return isolated
  })()
}

export class HtmlDeck {
  frame: HtmlDeckFrame | null = null
  private window: BrowserWindow | null = null
  private closed = false
  private readonly heldKeys = new Map<string, { keyCode: string; modifiers: Electron.KeyboardInputEvent['modifiers'] }>()

  constructor(readonly id: string, private size: HtmlCanvasSize, private slot: HtmlDeckSlot) {}

  async open(filePath: string): Promise<void> {
    const bundled = filePath.toLowerCase().endsWith('.cdhtml')
    if (bundled && (await stat(filePath)).size > MAX_HTML_PACKAGE_BYTES) throw new Error('HTML package exceeds 64 MiB')
    const [document, isolated] = await Promise.all([readFile(filePath), getSession()])
    if (this.closed) return
    const { entry, files } = bundled ? parseHtmlPackage(document) : {
      entry: 'index.html', files: new Map([['index.html', { bytes: document, type: 'text/html; charset=utf-8' }]]),
    }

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
    documents.set(this.id, { owner: contents.id, files })
    await contents.loadURL(`${HTML_DECK_SCHEME}://${this.id}/${entry.split('/').map(encodeURIComponent).join('/')}`)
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
    documents.delete(this.id)
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.window = null
    this.frame = null
  }
}
