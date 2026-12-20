import { expect, it } from 'vitest'
import { findEnabledListPosition } from '../src/shared/list-playback'
import type { ListItem } from '../src/shared/types'

it('skips disabled items in both directions and restores their existing positions', () => {
  const items: ListItem[] = ['break', 'sponsor-a', 'sponsor-b'].map(path => ({ path, fileName: path, kind: 'image' }))
  const order = [2, 0, 1]
  items[0].enabled = false
  expect(findEnabledListPosition(items, order, 1, 1)).toBe(2)
  expect(findEnabledListPosition(items, order, 1, -1)).toBe(0)
  expect(findEnabledListPosition(items, order, 3, 1)).toBe(-1)
  items[0].enabled = true
  expect(findEnabledListPosition(items, order, 1, 1)).toBe(1)
  for (const item of items) item.enabled = false
  expect(findEnabledListPosition(items, order, 0, 1)).toBe(-1)
})
