export const AUDIO_PLAYER_COMMANDS = [
  'play', 'pause', 'stop', 'mute', 'pad/1', 'pad/2', 'pad/3', 'pad/4',
] as const

export type AudioPlayerCommand = (typeof AUDIO_PLAYER_COMMANDS)[number]

export function isAudioPlayerCommand(value: unknown): value is AudioPlayerCommand {
  return AUDIO_PLAYER_COMMANDS.some(command => command === value)
}
