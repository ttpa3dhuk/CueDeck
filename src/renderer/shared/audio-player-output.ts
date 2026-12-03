import { audioPlayerMediaUrl, type AudioPlayerMix } from '../../shared/audio-file'
import { getState, subscribe } from './bus'
import { elementAudioStream, LiveMeter } from './live-stream'
import { applySinkId, shouldMuteMix } from './video'

export function startAudioPlayerOutput(): HTMLAudioElement[] {
  const players = Array.from({ length: 5 }, () => {
    const audio = new Audio()
    audio.crossOrigin = 'anonymous'
    audio.preload = 'metadata'
    audio.muted = true
    return { audio, meter: new LiveMeter(), path: '', seek: -1 }
  })
  let lastMix: AudioPlayerMix | null = null
  let sink: string | null | undefined
  let meterTimer: number | undefined

  function sync(): void {
    const state = getState()
    const muted = !lastMix || lastMix.muted || shouldMuteMix(state, 'audience')
    if (sink !== state.audioOutputId) {
      sink = state.audioOutputId
      for (const player of players) void applySinkId(player.audio, sink)
    }
    let active = false
    players.forEach((player, index) => {
      const voice = lastMix?.voices[index]
      const audio = player.audio
      audio.muted = muted
      if (!voice) {
        if (!player.path) return
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
        player.path = ''
        player.seek = -1
        return
      }

      if (player.path !== voice.path) {
        player.path = voice.path
        player.seek = -1
        audio.src = audioPlayerMediaUrl(voice.path)
      }
      audio.volume = voice.volume
      audio.loop = voice.loop
      if (audio.readyState > 0 && !audio.seeking) {
        const duration = audio.duration
        const elapsed = voice.playing ? Math.max(0, (Date.now() - lastMix!.at) / 1000) : 0
        const position = voice.position + elapsed
        const target = Number.isFinite(duration) && duration > 0
          ? voice.loop ? position % duration : Math.min(position, duration)
          : position
        if (player.seek !== voice.seek || Math.abs(audio.currentTime - target) > 0.2) {
          audio.currentTime = target
          player.seek = voice.seek
        }
      }
      if (!voice.playing) audio.pause()
      else if (audio.paused && !audio.ended) void audio.play().catch(() => undefined)
      active ||= voice.playing
    })
    if (active) meterTimer ??= window.setInterval(reportLevel, 50)
    else if (meterTimer !== undefined) {
      window.clearInterval(meterTimer)
      meterTimer = undefined
      reportLevel()
    }
  }

  function reportLevel(): void {
    let peak = 0
    for (const { audio, meter } of players) {
      meter.attach(!audio.paused && !audio.ended && !audio.muted ? elementAudioStream(audio) : null)
      peak = Math.max(peak, meter.level())
    }
    window.api.audioPlayer.reportLevel(peak)
  }

  function receive(mix: AudioPlayerMix): void {
    if (lastMix && mix.at < lastMix.at) return
    lastMix = mix
    sync()
  }

  for (const { audio } of players) {
    audio.addEventListener('loadedmetadata', sync)
    audio.addEventListener('seeked', sync)
  }
  window.api.audioPlayer.onMix(receive)
  void window.api.audioPlayer.getMix().then(mix => {
    if (mix && !lastMix) receive(mix)
  }).catch(() => undefined)
  subscribe(sync)
  return players.map(({ audio }) => audio)
}
