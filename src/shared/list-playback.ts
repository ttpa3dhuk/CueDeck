import type { ListItem } from './types'

/** Positions refer to playback order. Items retain their original project indices. */
export function findEnabledListPosition(
  items: ListItem[], order: number[], start: number, direction: 1 | -1,
): number {
  for (let pos = start; pos >= 0 && pos < order.length; pos += direction) {
    const item = items[order[pos]]
    if (item && item.enabled !== false) return pos
  }
  return -1
}
