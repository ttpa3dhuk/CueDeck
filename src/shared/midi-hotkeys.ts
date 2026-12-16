export interface MidiButton {
  port: string
  kind: 'cc' | 'note'
  channel: number
  number: number
}

export function midiButtonMessage(port: string, data: Uint8Array): { button: MidiButton; down: boolean } | null {
  if (!port || data.length !== 3) return null
  const [status, number, value] = data
  if (number > 127 || value > 127) return null
  const command = status & 0xf0
  if (command === 0xb0) {
    if (value !== 0 && value !== 127) return null
    return { button: { port, kind: 'cc', channel: status & 0x0f, number }, down: value === 127 }
  }
  if (command === 0x80 || command === 0x90) {
    return { button: { port, kind: 'note', channel: status & 0x0f, number }, down: command === 0x90 && value !== 0 }
  }
  return null
}

export function midiButtonKey(button: MidiButton): string {
  return JSON.stringify([button.port, button.kind, button.channel, button.number])
}

export function readMidiButton(value: unknown): MidiButton | null {
  if (!value || typeof value !== 'object') return null
  const { port, kind, channel, number } = value as Partial<MidiButton>
  if (typeof port !== 'string' || !port || (kind !== 'cc' && kind !== 'note') ||
      typeof channel !== 'number' || !Number.isInteger(channel) || channel < 0 || channel > 15 ||
      typeof number !== 'number' || !Number.isInteger(number) || number < 0 || number > 127) return null
  return { port, kind, channel, number }
}

export function midiFaderMessage(port: string, data: Uint8Array): { button: MidiButton; position: number } | null {
  const [status, number, value] = data
  if (!port || data.length !== 3 || (status & 0xf0) !== 0xb0 || number > 127 || value > 127) return null
  return { button: { port, kind: 'cc', channel: status & 15, number }, position: value / 127 }
}
