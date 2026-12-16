/** Normalized fader position. Keep the queue fade independent of the master gain. */
export function audioPlayerGain(position: number): number {
  return Math.min(1, Math.max(0, position)) ** 2
}
