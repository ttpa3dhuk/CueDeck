import { EventEmitter } from 'node:events'
import type { Display } from 'electron'
import { expect, it, vi } from 'vitest'
import { watchDisplayTopology } from '../src/main/display-topology-events'

function display(id: number, x: number): Display {
  return {
    id, label: `Monitor ${id}`, internal: id === 1,
    size: { width: 1920, height: 1080 }, bounds: { x, y: 0, width: 1920, height: 1080 },
    workArea: { x, y: 0, width: 1920, height: 1040 },
    scaleFactor: 1, rotation: 0, displayFrequency: 60,
  } as Display
}

function harness() {
  const displays = [display(1, 0), display(2, 1920)]
  const state = { displays, primary: displays[0] }
  const screen = Object.assign(new EventEmitter(), {
    getAllDisplays: () => structuredClone(state.displays),
    getPrimaryDisplay: () => state.primary,
  })
  const listener = vi.fn()
  watchDisplayTopology(screen, listener)
  return { screen, state, listener, metrics: (changed: string[] = []) => screen.emit('display-metrics-changed', {}, displays[0], changed) }
}

it('drops an event storm of empty metrics with unchanged display values', () => {
  const h = harness()
  for (let i = 0; i < 740; i++) h.metrics()
  expect(h.listener).not.toHaveBeenCalled()
})

it('forwards actual changes even when Electron reports no metrics', () => {
  const h = harness()
  const [first, second] = h.state.displays
  const changes = [
    () => { h.state.primary = second },
    () => { first.label = 'Projector' },
    () => { first.internal = false },
    () => { first.workArea.y = 25 },
    () => { first.bounds.x = -1920 },
    () => { first.size.width = 1600 },
    () => { first.scaleFactor = 2 },
    () => { first.rotation = 90 },
    () => { first.displayFrequency = 120 },
    () => { h.state.displays.reverse() },
  ]
  for (const change of changes) {
    change()
    h.metrics()
    h.metrics()
  }
  expect(h.listener.mock.calls).toEqual(changes.map(() => ['display-metrics-changed', []]))
})

it('always forwards hotplug and named metrics, updating the snapshot for later empty events', () => {
  const h = harness()
  const extra = display(3, -1920)
  h.state.displays.push(extra)
  h.screen.emit('display-added', {}, extra)
  h.metrics()
  h.state.displays.pop()
  h.screen.emit('display-removed', {}, extra)
  h.metrics()
  h.state.displays[0].workArea.width -= 10
  h.metrics(['workArea'])
  h.metrics()
  h.metrics(['workArea'])

  expect(h.listener.mock.calls).toEqual([
    ['display-added', []],
    ['display-removed', []],
    ['display-metrics-changed', ['workArea']],
    ['display-metrics-changed', ['workArea']],
  ])
})
