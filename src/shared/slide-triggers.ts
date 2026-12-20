import type { SlideForegroundStep, SlideInteractiveLayer, SlideTrigger, SlideTriggerState } from './types'

export function sampleAnimationFrames(points: Array<{ timeMs: number; value: number }> | undefined,
  elapsed: number, fallback: number): number {
  if (!points?.length) return fallback
  if (elapsed <= points[0].timeMs) return points[0].value
  for (let i = 1; i < points.length; i++) {
    const left = points[i - 1], right = points[i]
    if (elapsed <= right.timeMs) {
      const span = right.timeMs - left.timeMs
      return span > 0 ? left.value + (right.value - left.value) * (elapsed - left.timeMs) / span : right.value
    }
  }
  return points.at(-1)!.value
}

export function interpolateFill(fill: NonNullable<SlideForegroundStep['fill']>, progress: number): string {
  return [0, 2, 4].map(offset => {
    const start = parseInt(fill.from.slice(offset, offset + 2), 16)
    const end = parseInt(fill.to.slice(offset, offset + 2), 16)
    return Math.round(start + (end - start) * Math.max(0, Math.min(1, progress))).toString(16).padStart(2, '0')
  }).join('')
}

export function slideActorAt(layer: SlideInteractiveLayer, state: SlideTriggerState | undefined, now: number,
  autoEffects: Array<SlideForegroundStep & { shape: string }> = [], enteredAt?: number) {
  const triggered = layer.shape ? state?.actors[layer.shape] ?? [] : []
  const automatic = enteredAt !== undefined && layer.shape
    ? autoEffects.filter(effect => effect.shape === layer.shape).map(({ shape: _shape, ...effect }) =>
      ({ ...effect, startMs: enteredAt + effect.startMs })) : []
  const chain = triggered.length ? triggered : automatic
  let effect: SlideForegroundStep | undefined
  let pending = false
  for (const step of chain) {
    if (step.startMs > now) { pending = true; break }
    effect = step
  }
  const elapsed = effect ? now - effect.startMs : 0
  const progress = effect ? Math.min(1, elapsed / effect.durationMs) : 0
  const value = effect ? {
    x: effect.from.x + (effect.to.x - effect.from.x) * progress,
    y: effect.from.y + (effect.to.y - effect.from.y) * progress,
    opacity: sampleAnimationFrames(effect.opacityFrames, elapsed,
      effect.from.opacity + (effect.to.opacity - effect.from.opacity) * progress),
    scale: sampleAnimationFrames(effect.scaleFrames, elapsed, 1),
  } : { x: 0, y: 0, opacity: layer.initiallyHidden ? 0 : 1, scale: 1 }
  return { effect, elapsed, value, playing: pending || Boolean(effect && (progress < 1 || effect.rotations?.length)) }
}

export function startSlideTrigger(
  trigger: SlideTrigger, layers: SlideInteractiveLayer[], previous: SlideTriggerState | undefined, now: number,
): SlideTriggerState | null {
  const last = previous?.runs[trigger.id]
  if (last !== undefined && (trigger.restart === 'never' ||
      trigger.restart === 'whenNotActive' && now < last + trigger.durationMs)) return null
  const button = layers.find(layer => layer.shape === trigger.shape)
  if (button && slideActorAt(button, previous, now).value.opacity <= 0) return null
  const actors = { ...previous?.actors }
  const effectsByShape = new Map<string, SlideForegroundStep[]>()
  let positions = previous?.positions
  let steps = trigger.effects
  if (trigger.advanceOne) {
    const index = positions?.[trigger.id] ?? 0
    const next = steps[index]
    if (!next) return null
    // "Hide on next click" belongs to this sequence, not to other buttons.
    if (index > 0) delete actors[steps[index - 1].shape]
    positions = { ...positions, [trigger.id]: index + 1 }
    steps = [next]
  }
  for (const { shape, ...effect } of steps) {
    const effects = effectsByShape.get(shape) ?? []
    effects.push({ ...effect, startMs: now + effect.startMs })
    effectsByShape.set(shape, effects)
  }
  for (const [shape, incoming] of effectsByShape) {
    incoming.sort((a, b) => a.startMs - b.startMs)
    const target = layers.find(layer => layer.shape === shape)
    const first = incoming[0]
    if (target && (first.fill || first.dissolve)) {
      const current = slideActorAt(target, previous, first.startMs)
      if (current.value.opacity <= 0 || current.effect?.dissolve) return null
      const prior = current.effect?.fill
      if (prior) {
        const color = interpolateFill(prior, current.elapsed / current.effect!.durationMs)
        first.fill = { original: prior.original, from: color, to: first.fill?.to ?? color }
      }
    }
    if (target && first.to.opacity === 0 && first.from.opacity > 0) {
      first.from = slideActorAt(target, previous, first.startMs).value
    }
    const old = (actors[shape] ?? []).filter(effect => effect.startMs < incoming[0].startMs)
    // Keep the last started effect and any still-scheduled effects before the new chain.
    const firstFuture = old.findIndex(effect => effect.startMs > now)
    actors[shape] = [...(firstFuture < 0 ? old.slice(-1) : old.slice(Math.max(0, firstFuture - 1))), ...incoming]
  }
  return { ...(positions ? { positions } : {}), runs: { ...previous?.runs, [trigger.id]: now }, actors }
}
