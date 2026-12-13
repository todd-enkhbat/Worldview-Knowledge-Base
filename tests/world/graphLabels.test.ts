import { expect, it } from 'vitest'
import { placeLabel } from '../../src/world/graphLabels.ts'

const center = { x: 160, y: 140, radius: 9 }
const bounds = { width: 320, height: 300 }
it('moves labels away from the legend, other nodes, and higher priority labels', () => {
  const reserved = [{ left: 80, top: 160, width: 160, height: 28 }]
  const other = { x: 160, y: 112, radius: 7 }
  const box = placeLabel(center, 100, 24, bounds, reserved, [center, other])
  expect(box?.anchor).toBe(2)
  expect(placeLabel(center, 100, 24, bounds, [...reserved, box!], [center, other])?.anchor).toBe(3)
  expect(placeLabel(center, 100, 24, bounds, [], [center], box?.anchor)).toEqual(box)
})
it('does not clip edge labels or let lower priority labels cover busy regions', () => {
  expect(placeLabel({ ...center, x: -10 }, 100, 24, bounds, [], [])).toBeUndefined()
  expect(placeLabel(center, 100, 24, bounds, [{ left: 0, top: 0, ...bounds }], [])).toBeUndefined()
})
