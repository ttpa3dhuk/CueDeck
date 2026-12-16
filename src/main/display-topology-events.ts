import type { Display, Event, Rectangle, Screen } from 'electron'

type DisplayEvent = 'display-added' | 'display-removed' | 'display-metrics-changed'
interface DisplayScreen extends Pick<Screen, 'getAllDisplays' | 'getPrimaryDisplay'> {
  on(event: 'display-added' | 'display-removed', listener: () => void): void
  on(event: 'display-metrics-changed', listener: (event: Event, display: Display, metrics: string[]) => void): void
}

function rectangle({ x, y, width, height }: Rectangle): number[] {
  return [x, y, width, height]
}

function displaySignature(screen: DisplayScreen): string {
  return JSON.stringify([screen.getPrimaryDisplay().id, screen.getAllDisplays().map(d => [
    d.id, d.label, d.internal, d.size.width, d.size.height,
    rectangle(d.bounds), rectangle(d.workArea), d.scaleFactor, d.rotation, d.displayFrequency,
  ])])
}

/** Some drivers emit empty metrics events even when the display state is unchanged. */
export function watchDisplayTopology(screen: DisplayScreen, listener: (event: DisplayEvent, metrics: string[]) => void): void {
  let previous = displaySignature(screen)
  function onChange(event: DisplayEvent, metrics: string[] = []): void {
    const current = displaySignature(screen)
    if (event === 'display-metrics-changed' && metrics.length === 0 && current === previous) return
    previous = current
    listener(event, metrics)
  }
  screen.on('display-added', () => onChange('display-added'))
  screen.on('display-removed', () => onChange('display-removed'))
  screen.on('display-metrics-changed', (_event, _display, metrics) => onChange('display-metrics-changed', metrics))
}
