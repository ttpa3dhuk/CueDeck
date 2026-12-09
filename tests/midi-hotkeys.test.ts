import { describe, expect, it } from 'vitest'
import { midiButtonKey, midiButtonMessage, readMidiButton } from '../src/shared/midi-hotkeys'

describe('MIDI hotkey input', () => {
  const port = 'SMC-Mixer Bluetooth'
  const parse = (...data: number[]) => midiButtonMessage(port, Uint8Array.from(data))

  it('distinguishes SMC CC presses, releases and intermediate fader values', () => {
    const button = { port, kind: 'cc', channel: 0, number: 62 }
    expect(parse(0xb0, 62, 127)).toEqual({ button, down: true })
    expect(parse(0xb0, 62, 0)).toEqual({ button, down: false })
    expect(parse(0xb0, 62, 64)).toBeNull()
  })

  it('supports both note release encodings without confusing channels or ports', () => {
    const press = parse(0x91, 62, 70)!
    expect(press.down).toBe(true)
    expect(parse(0x81, 62, 64)).toEqual({ button: press.button, down: false })
    expect(parse(0x91, 62, 0)).toEqual({ button: press.button, down: false })
    expect(midiButtonKey(press.button)).not.toBe(midiButtonKey({ ...press.button, channel: 0 }))
    expect(midiButtonKey(press.button)).not.toBe(midiButtonKey({ ...press.button, port: 'SMC-Mixer-Master' }))
  })

  it('rejects invalid saved assignments and unrelated MIDI messages', () => {
    expect(readMidiButton({ port, kind: 'cc', channel: 16, number: 62 })).toBeNull()
    expect(readMidiButton({ port, kind: 'cc', channel: 0, number: 128 })).toBeNull()
    expect(parse(0xe0, 62, 127)).toBeNull()
    expect(parse(0xfa)).toBeNull()
  })
})
