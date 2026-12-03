declare class MediaStreamTrackProcessor {
  constructor(options: { track: MediaStreamTrack; maxBufferSize: number })
  readonly readable: ReadableStream<VideoFrame>
}

interface CaptureSettings { width: number; height: number; fps: number }
let connection: { port: MessagePort; settings: CaptureSettings } | undefined
window.addEventListener('message', event => {
  if (event.source !== window || event.data?.type !== 'network-video:port' || !event.ports[0] || connection) return
  connection = { port: event.ports[0], settings: event.data.settings }
})

async function capture({ port, settings }: NonNullable<typeof connection>): Promise<void> {
  const { width, height, fps } = settings
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { width: { ideal: width, max: width }, height: { ideal: height, max: height },
      frameRate: { ideal: fps, max: fps } },
    audio: false,
  })
  const track = stream.getVideoTracks()[0]
  let ready = true
  port.onmessage = () => { ready = true }
  const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 2 }).readable.getReader()
  try {
    for (;;) {
      const { value: frame, done } = await reader.read()
      if (done) return
      try {
        if (!ready) continue
        const { width, height } = frame.visibleRect ?? { width: frame.displayWidth, height: frame.displayHeight }
        const options: VideoFrameCopyToOptions = { format: 'BGRA', layout: [{ offset: 0, stride: width * 4 }] }
        const bytes = new ArrayBuffer(frame.allocationSize(options))
        await frame.copyTo(bytes, options)
        ready = false
        port.postMessage({ width, height, bytes })
      } finally {
        frame.close()
      }
    }
  } finally {
    track.stop()
    await reader.cancel()
  }
}

// The isolated capture window starts this with an Electron user gesture.
Object.assign(window, {
  startNetworkVideo: async () => {
    while (!connection) await new Promise(resolve => setTimeout(resolve, 5))
    await capture(connection)
  },
})

export {}
