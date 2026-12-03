export const AUDIO_FILE_EXTENSIONS = ['mp3', 'wav', 'm4a']

export function isAudioFile(path: string | null | undefined): boolean {
  const extension = path?.match(/\.([^.\/\\]+)$/)?.[1].toLowerCase()
  return extension !== undefined && AUDIO_FILE_EXTENSIONS.includes(extension)
}

export interface AudioPlayerFiles {
  queue: string[]
  pads: Array<string | null>
}

export function audioPlayerFiles(raw: unknown, mapPath: (path: string) => string = path => path): AudioPlayerFiles {
  const value = raw && typeof raw === 'object' ? raw as Partial<AudioPlayerFiles> : {}
  const valid = (path: unknown): path is string => typeof path === 'string' && isAudioFile(path)
  const queue = Array.isArray(value.queue) ? value.queue.filter(valid).map(mapPath) : []
  const pads = Array.from({ length: 4 }, (_, index) => {
    const path = Array.isArray(value.pads) ? value.pads[index] : null
    return valid(path) ? mapPath(path) : null
  })
  return { queue, pads }
}

export function audioPlayerMediaUrl(path: string): string {
  const url = new URL('cuedeck-media://audio-player/track')
  url.searchParams.set('path', path)
  return url.href
}

export interface AudioPlayerVoice {
  path: string
  position: number
  playing: boolean
  volume: number
  loop: boolean
  seek: number
}

export interface AudioPlayerMix {
  at: number
  muted: boolean
  voices: Array<AudioPlayerVoice | null>
}
