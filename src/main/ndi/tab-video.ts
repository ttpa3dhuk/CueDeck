import { BrowserWindow, MessageChannelMain, nativeImage, session, type NativeImage } from 'electron'
import { fileURLToPath } from 'node:url'
import log from 'electron-log/main'

/** Capture the actual audience compositor with Chromium's media-track pipeline. */
export function captureNdiTab(
  target: BrowserWindow,
  height: number,
  fps: number,
  onFrame: (image: NativeImage) => void,
  onFailure: () => void,
): { release(): void } {
  const width = Math.round(height * 16 / 9)
  const partition = session.fromPartition('cuedeck-ndi-video')
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      session: partition, contextIsolation: true, sandbox: true, backgroundThrottling: false,
      preload: fileURLToPath(new URL('../preload/network-video.cjs', import.meta.url)),
    },
  })
  const { port1, port2 } = new MessageChannelMain()
  let released = false
  let transferred = false
  const startup = setTimeout(() => fail(new Error('first frame timed out')), 7000)
  function release(): void {
    if (released) return
    released = true
    clearTimeout(startup)
    partition.setDisplayMediaRequestHandler(null)
    port1.close()
    if (!transferred) port2.close()
    if (!win.isDestroyed()) win.destroy()
  }
  function fail(error: unknown): void {
    if (released) return
    log.warn('ndi: tab capture, using window capture', error)
    release()
    onFailure()
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('render-process-gone', (_event, details) => fail(details.reason))
  win.on('closed', () => fail('capture window closed'))
  partition.setDisplayMediaRequestHandler((req, reply) => {
    if (released || win.isDestroyed() || target.isDestroyed()) {
      reply({})
      return
    }
    const frame = win.webContents.mainFrame
    const authorized = req.frame?.processId === frame.processId && req.frame?.routingId === frame.routingId
    reply(authorized && req.videoRequested && !req.audioRequested
      ? { video: target.webContents.mainFrame } : {})
  })
  port1.on('message', ({ data }) => {
    if (released) return
    const { width: w, height: h, bytes } = data ?? {}
    if (!(bytes instanceof ArrayBuffer) || !Number.isInteger(w) || !Number.isInteger(h) ||
        w < 16 || h < 16 || w > width || h > height || bytes.byteLength !== w * h * 4) {
      fail(new Error(`invalid tab video frame ${w}x${h}; ${bytes?.constructor?.name} ${bytes?.byteLength} bytes`))
      return
    }
    try {
      const image = nativeImage.createFromBitmap(Buffer.from(bytes), { width: w, height: h })
      clearTimeout(startup)
      onFrame(image)
      port1.postMessage(null)
    } catch (error) { fail(error) }
  })
  port1.start()
  const dev = process.env.ELECTRON_RENDERER_URL
  const page = dev ? win.loadURL(new URL('network-video/index.html', dev).href)
    : win.loadFile(fileURLToPath(new URL('../renderer/network-video/index.html', import.meta.url)))
  void page.then(async () => {
    if (released) return
    win.webContents.postMessage('network-video:port', { width, height, fps }, [port2])
    transferred = true
    await win.webContents.executeJavaScript('window.startNetworkVideo()', true)
    fail(new Error('video track ended'))
  }).catch(fail)
  return { release }
}
