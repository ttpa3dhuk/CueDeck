export const PLAYLIST_COLORS = ['blue', 'cyan', 'green', 'yellow', 'orange', 'purple', 'pink'] as const
export type PlaylistColor = (typeof PLAYLIST_COLORS)[number]

export function isPlaylistColor(value: unknown): value is PlaylistColor {
  return PLAYLIST_COLORS.some(color => color === value)
}
