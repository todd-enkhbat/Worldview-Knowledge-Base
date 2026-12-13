export type ScreenPoint = { x: number; y: number; radius: number }
export type LabelBox = { left: number; top: number; width: number; height: number }
const overlaps = (a: LabelBox, b: LabelBox) => a.left < b.left + b.width + 6 && a.left + a.width + 6 > b.left &&
  a.top < b.top + b.height + 4 && a.top + a.height + 4 > b.top

// Use the same screen coordinates as the DOM labels. Prefer the previous anchor during a drag.
export function placeLabel(point: ScreenPoint, width: number, height: number, bounds: { width: number; height: number },
  occupied: LabelBox[], nodes: ScreenPoint[], previous = 0, active = false) {
  const { x, y, radius } = point
  if (x < 0 || x > bounds.width || y < 0 || y > bounds.height) return
  const gap = radius + 5
  const candidates = [[x - width/2, y + gap], [x - width/2, y - height - gap], [x + gap, y - height/2], [x - width - gap, y - height/2]]
  let fallback
  for (const i of new Set([previous, 0, 1, 2, 3])) {
    const box = { left: Math.round(candidates[i][0]), top: Math.round(candidates[i][1]), width, height, anchor: i }
    if (box.left < 6 || box.top < 6 || box.left + width > bounds.width - 6 || box.top + height > bounds.height - 6 ||
        occupied.some(other => overlaps(box, other))) continue
    if (active) fallback ??= box
    if (nodes.some(n => n.x + n.radius > box.left && n.x - n.radius < box.left + width &&
      n.y + n.radius > box.top && n.y - n.radius < box.top + height)) continue
    return box
  }
  return fallback
}
