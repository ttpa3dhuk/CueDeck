import { PROGRAM_AUDIO_FRAMES, PROGRAM_AUDIO_PLANES, STREAM_AUDIO_RATE } from '../../shared/stream-program-audio'
import { elementAudioStream } from './live-stream'

declare class MediaStreamTrackProcessor<T> {
  constructor(init: { track: MediaStreamTrack })
  readonly readable: ReadableStream<T>
}

/** Captures the program sources upstream of Chromium's tab-audio resampler. */
export class ProgramAudioCapture {
  private nodes = new Set<AudioNode>()
  private attached = new Map<AudioNode, () => void>()
  private inputs = new Map<HTMLMediaElement, { track: MediaStreamTrack; source: MediaStreamAudioSourceNode; gain: GainNode }>()
  private context?: AudioContext

  addNode(node: AudioNode): () => void {
    this.nodes.add(node)
    return () => {
      this.nodes.delete(node)
      this.attached.get(node)?.()
      this.attached.delete(node)
    }
  }

  update(active: boolean, elements: Iterable<HTMLMediaElement>): void {
    if (!active) {
      this.stop()
      return
    }
    const context = this.context ?? this.start()
    const direct = new Set(elements)
    for (const [element, input] of this.inputs) {
      if (!direct.has(element)) {
        input.source.disconnect()
        input.gain.disconnect()
        this.inputs.delete(element)
      }
    }
    for (const element of direct) {
      const current = this.inputs.get(element)
      const stream = element.srcObject instanceof MediaStream ? element.srcObject : elementAudioStream(element)
      const track = stream?.getAudioTracks().find(track => track.readyState === 'live')
      if (current && current.track !== track) {
        current.source.disconnect()
        current.gain.disconnect()
        this.inputs.delete(element)
      }
      if (!track) continue
      const input = this.inputs.get(element) ?? this.attachElement(context, element, track)
      input.gain.gain.value = element.muted || element.paused || element.ended || element.seeking ? 0 : element.volume
    }
    for (const node of this.nodes) {
      if (this.attached.has(node)) continue
      const tap = (node.context as AudioContext).createMediaStreamDestination()
      node.connect(tap)
      const source = context.createMediaStreamSource(tap.stream)
      source.connect(this.output!)
      this.attached.set(node, () => {
        source.disconnect()
        node.disconnect(tap)
        tap.stream.getTracks().forEach(track => track.stop())
      })
    }
  }

  private output?: MediaStreamAudioDestinationNode

  private attachElement(context: AudioContext, element: HTMLMediaElement, track: MediaStreamTrack) {
    const source = context.createMediaStreamSource(new MediaStream([track]))
    const gain = context.createGain()
    gain.gain.value = 0
    source.connect(gain).connect(this.output!)
    const input = { track, source, gain }
    this.inputs.set(element, input)
    return input
  }

  private start(): AudioContext {
    const context = new AudioContext({ sampleRate: STREAM_AUDIO_RATE })
    this.context = context
    const output = context.createMediaStreamDestination()
    this.output = output
    void context.resume()
    void this.send(context, output).catch(error => {
      if (context !== this.context) return
      window.api.diag.log('error', 'program audio capture', String(error))
      this.stop()
    })
    return context
  }

  private async send(context: AudioContext, output: MediaStreamAudioDestinationNode): Promise<void> {
    const reader = new MediaStreamTrackProcessor<AudioData>({ track: output.stream.getAudioTracks()[0] }).readable.getReader()
    let packet = new Float32Array(PROGRAM_AUDIO_FRAMES * PROGRAM_AUDIO_PLANES)
    let filled = 0
    while (context === this.context) {
      const { value, done } = await reader.read()
      if (done) break
      try {
        for (let offset = 0; offset < value.numberOfFrames && context === this.context;) {
          const count = Math.min(value.numberOfFrames - offset, PROGRAM_AUDIO_FRAMES - filled)
          for (let channel = 0; channel < PROGRAM_AUDIO_PLANES; channel++) {
            const start = channel * PROGRAM_AUDIO_FRAMES + filled
            value.copyTo(packet.subarray(start, start + count), {
              planeIndex: Math.min(channel, value.numberOfChannels - 1), frameOffset: offset, frameCount: count, format: 'f32-planar',
            })
          }
          offset += count
          filled += count
          if (filled === PROGRAM_AUDIO_FRAMES) {
            window.api.streamEnc.sendProgramAudio(packet)
            packet = new Float32Array(packet.length)
            filled = 0
          }
        }
      } finally {
        value.close()
      }
    }
    await reader.cancel()
  }

  private stop(): void {
    const context = this.context
    if (!context) return
    for (const disconnect of this.attached.values()) disconnect()
    this.attached.clear()
    this.inputs.clear()
    this.context = undefined
    this.output?.stream.getTracks().forEach(track => track.stop())
    this.output = undefined
    void context.close()
  }
}

export type ProgramAudioTap = (node: AudioNode) => () => void
