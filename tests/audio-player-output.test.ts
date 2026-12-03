import { afterEach, describe, expect, it, vi } from 'vitest'
import { initialState } from '../src/main/state'
import type { AppState } from '../src/shared/types'
import type { AudioPlayerMix } from '../src/shared/audio-file'

describe('audio player in the audience output', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('follows playlist and pad voices, mutes the audience in solo, and follows it when streaming starts', async () => {
    vi.resetModules()
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    class AudioStub extends EventTarget {
      muted = true
      paused = true
      ended = false
      seeking = false
      currentTime = 0
      duration = 120
      readyState = 1
      volume = 1
      loop = false
      src = ''
      constructor() { super(); players.push(this) }
      play = vi.fn(async () => { this.paused = false })
      pause = vi.fn(() => { this.paused = true })
      load = vi.fn()
      removeAttribute = vi.fn(() => { this.src = '' })
    }
    const players: AudioStub[] = []
    let onPatch: (patch: Partial<AppState>) => void = () => undefined
    let onMix: (mix: AudioPlayerMix) => void = () => undefined
    const state = initialState()
    vi.stubGlobal('Audio', AudioStub)
    vi.stubGlobal('window', {
      setInterval, clearInterval, addEventListener: () => undefined,
      api: {
        state: {
          get: async () => state,
          onFull: () => undefined,
          onPatch: (cb: typeof onPatch) => { onPatch = cb },
        },
        audioPlayer: {
          getMix: async () => null,
          onMix: (cb: typeof onMix) => { onMix = cb },
          reportLevel: vi.fn(),
        },
      },
    })
    const { initBus } = await import('../src/renderer/shared/bus')
    const { startAudioPlayerOutput } = await import('../src/renderer/shared/audio-player-output')
    await initBus()
    startAudioPlayerOutput()

    const playlist = { path: '/show/music.mp3', position: 4, playing: true, volume: 0.5, loop: false, seek: 1 }
    const pad = { ...playlist, path: '/show/cue.wav', position: 0 }
    onMix({ at: Date.now(), muted: false, voices: [playlist, pad, null, null, null] })

    expect(players[0]).toMatchObject({ paused: false, muted: true, currentTime: 4, volume: 0.5 })
    expect(players[1]).toMatchObject({ paused: false, muted: true })
    onPatch({ stream: { ...state.stream, running: true } })
    expect(players[0].muted).toBe(false)
    expect(players[1].muted).toBe(false)

    onMix({ at: Date.now(), muted: false, voices: [{ ...playlist, position: 4.1, seek: 2 }, null, null, null, null] })
    expect(players[0]).toMatchObject({ paused: false, currentTime: 4.1 })
    expect(players[1]).toMatchObject({ paused: true, src: '' })

    onMix({ at: Date.now(), muted: true, voices: [playlist, null, null, null, null] })
    expect(players[0]).toMatchObject({ paused: false, muted: true })
    onMix({ at: Date.now(), muted: true, voices: Array(5).fill(null) })
    expect(players[0]).toMatchObject({ paused: true, src: '' })
  })
})
