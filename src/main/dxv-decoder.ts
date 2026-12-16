import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { resolveFfprobeCommand } from './frame-timeline.js'

const probeFile = promisify(execFile)

/** DXV needs FFmpeg in addition to the probe shipped for frame stepping. */
export function resolveDxvTools(): { ffmpeg: string; ffprobe: string } | null {
  const configured = process.env.CUEDECK_FFMPEG?.trim()
  if (configured) {
    if (!isAbsolute(configured) || !existsSync(configured)) return null
    return { ffmpeg: configured, ffprobe: resolveFfprobeCommand() }
  }
  if (process.platform !== 'darwin') return null

  for (const directory of ['/opt/homebrew/bin', '/usr/local/bin']) {
    const ffmpeg = join(directory, 'ffmpeg')
    const ffprobe = join(directory, 'ffprobe')
    if (existsSync(ffmpeg) && existsSync(ffprobe)) return { ffmpeg, ffprobe }
  }
  return null
}

export interface DxvVideo {
  width: number
  height: number
  fps: number
  durationSec: number
}

export async function probeDxv(ffprobe: string, filePath: string): Promise<DxvVideo | null> {
  const { stdout } = await probeFile(ffprobe, [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,avg_frame_rate,duration',
    '-of', 'json', filePath,
  ], { timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true })
  const stream = JSON.parse(stdout).streams?.[0]
  if (stream?.codec_name !== 'dxv') return null

  const { width, height } = stream
  const [numerator, denominator] = String(stream.avg_frame_rate).split('/').map(Number)
  const fps = numerator / denominator
  const durationSec = Number(stream.duration)
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 ||
    width * height > 7680 * 4320 || !Number.isFinite(fps) || fps <= 0 ||
    !Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('Invalid DXV video metadata')
  }
  return { width, height, fps, durationSec }
}

/** Decode the original MOV into RGBA frames. The consumer controls backpressure. */
export async function* decodeDxvFrames(
  ffmpeg: string,
  filePath: string,
  video: DxvVideo,
  startSec = 0,
  signal?: AbortSignal,
): AsyncGenerator<Buffer> {
  signal?.throwIfAborted()
  const child = spawn(ffmpeg, [
    '-nostdin', '-v', 'error', '-ss', String(startSec), '-i', filePath,
    '-map', '0:v:0', '-an', '-c:v', 'rawvideo', '-threads:v', '1',
    '-pix_fmt', 'rgba', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'ignore'], signal, windowsHide: true })
  let failure: Error | undefined
  const closed = new Promise<number | null>(resolve => {
    child.once('error', error => { failure = error })
    child.once('close', resolve)
  })
  const frameSize = video.width * video.height * 4
  let frame = Buffer.allocUnsafe(frameSize)
  let filled = 0
  try {
    for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
      let offset = 0
      while (offset < chunk.length) {
        const size = Math.min(chunk.length - offset, frameSize - filled)
        chunk.copy(frame, filled, offset, offset + size)
        filled += size
        offset += size
        if (filled === frameSize) {
          yield frame
          frame = Buffer.allocUnsafe(frameSize)
          filled = 0
        }
      }
    }
    const code = await closed
    if (failure) throw failure
    if (code !== 0 || filled !== 0) throw new Error('DXV decoder did not finish a complete frame stream')
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  }
}
