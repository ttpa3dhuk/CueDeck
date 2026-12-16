import { expect, it } from 'vitest'
import { audioPlayerGain } from '../src/shared/audio-player-gain'
import { midiFaderMessage } from '../src/shared/midi-hotkeys'

it('uses a quadratic audio taper with silent and unity endpoints', () => {
  expect([0, .25, .5, .75, 1].map(audioPlayerGain)).toEqual([0, .0625, .25, .5625, 1])
})

it('preserves every absolute CC position and the binding identity', () => {
  for (let value = 0; value < 128; value++) {
    expect(midiFaderMessage('Mixer', Uint8Array.of(0xbf, 7, value))).toEqual({
      button: { port: 'Mixer', channel: 15, kind: 'cc', number: 7 }, position: value / 127,
    })
  }
  expect(midiFaderMessage('Mixer', Uint8Array.of(0x90, 7, 100))).toBeNull()
  expect(midiFaderMessage('Mixer', Uint8Array.of(0xb0, 7))).toBeNull()
})
