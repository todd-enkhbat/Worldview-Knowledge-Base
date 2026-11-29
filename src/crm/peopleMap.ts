import { organizationClusters } from './organizationClusters.ts'
import type { CrmCompany, CrmInteraction, CrmPerson, CrmRelationship } from './types.ts'

export interface PeopleMapNode { id: string; kind: 'person' | 'organization' | 'event'; recordId: string; label: string; x: number; y: number }
export interface PeopleMapEdge { id: string; from: string; to: string; kind: 'relationship' | 'organization' | 'event'; label: string }
export interface MapBounds { x: number; y: number; width: number; height: number }
const hash = (text: string) => { let value = 2166136261; for (const c of text) value = Math.imul(value ^ c.charCodeAt(0), 16777619); return value >>> 0 }

/** Layout uses saved relationships and affiliations only. Group membership is a scope, never an edge. */
export function buildPeopleMap(people: CrmPerson[], companies: CrmCompany[], relationships: CrmRelationship[], events: CrmInteraction[] = []) {
  people = people.filter(person => person.archivedAt == null && !person.mergedIntoId)
  const nodes: PeopleMapNode[] = people.map(person => ({ id: person.id, recordId: person.id, kind: 'person', label: person.fullName || [person.firstName, person.lastName].filter(Boolean).join(' ') || person.emails[0] || 'Unnamed contact', x: 0, y: 0 }))
  const peopleIds = new Set(people.map(person => person.id)), edges: PeopleMapEdge[] = []
  const orgs = organizationClusters(people, companies)
  for (const edge of relationships) {
    if (edge.archivedAt || edge.mergedIntoId || !edge.confirmed || edge.from.type !== 'person' || edge.to.type !== 'person' || edge.from.id === edge.to.id || !peopleIds.has(edge.from.id) || !peopleIds.has(edge.to.id)) continue
    edges.push({ id: edge.id, from: edge.from.id, to: edge.to.id, kind: 'relationship', label: edge.relation + (edge.context ? ' · ' + edge.context : '') })
  }
  for (const [id, members] of orgs.byOrg) {
    if (members.size < 2) continue
    const hub = 'organization:' + id, label = orgs.names.get(id) || 'Shared organization'
    nodes.push({ id: hub, recordId: id, kind: 'organization', label, x: 0, y: 0 })
    for (const member of members) edges.push({ id: hub + ':' + member, from: member, to: hub, kind: 'organization', label: 'Affiliation · ' + label })
  }
  for (const event of events) {
    const members = [...new Set(event.personIds.filter(id => peopleIds.has(id)))]
    if (event.archivedAt || event.status === 'cancelled' || !['calendar', 'event', 'meeting'].includes(event.type) || members.length < 2) continue
    const hub = 'event:' + event.id, label = event.title || 'Shared event'
    nodes.push({ id: hub, recordId: event.id, kind: 'event', label, x: 0, y: 0 })
    for (const member of members) edges.push({ id: hub + ':' + member, from: member, to: hub, kind: 'event', label: label + ' · attendance ' + (event.attendanceConfirmed ? 'confirmed' : 'unconfirmed') })
  }
  const byId = new Map(nodes.map(node => [node.id, node]))
  const neighbors = new Map(nodes.map(node => [node.id, new Set<string>()]))
  for (const edge of edges) { neighbors.get(edge.from)!.add(edge.to); neighbors.get(edge.to)!.add(edge.from) }
  const seen = new Set<string>(), components: PeopleMapNode[][] = []
  for (const node of nodes) {
    if (seen.has(node.id)) continue
    const component: PeopleMapNode[] = [], queue = [node.id]; seen.add(node.id)
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]; component.push(byId.get(id)!)
      for (const other of neighbors.get(id)!) if (!seen.has(other)) { seen.add(other); queue.push(other) }
    }
    components.push(component)
  }
  components.sort((a, b) => b.length - a.length || a[0].label.localeCompare(b[0].label) || a[0].id.localeCompare(b[0].id))
  const layouts = components.map(component => {
    const ids = new Set(component.map(node => node.id)), localEdges = edges.filter(edge => ids.has(edge.from))
    relax(component, localEdges, neighbors)
    const minX = Math.min(...component.map(node => node.x)) - 80, minY = Math.min(...component.map(node => node.y)) - 40
    const width = Math.max(...component.map(node => node.x)) - minX + 80, height = Math.max(...component.map(node => node.y)) - minY + 70
    return { component, minX, minY, width, height }
  })
  const targetWidth = Math.max(900, Math.sqrt(layouts.reduce((sum, layout) => sum + (layout.width + 28) * (layout.height + 28), 0) * 1.65))
  let x = 48, y = 48, rowHeight = 0, right = 0
  for (const layout of layouts) {
    if (x > 48 && x + layout.width > targetWidth) { x = 48; y += rowHeight + 36; rowHeight = 0 }
    for (const node of layout.component) { node.x += x - layout.minX; node.y += y - layout.minY }
    x += layout.width + 28; rowHeight = Math.max(rowHeight, layout.height); right = Math.max(right, x)
  }
  const bounds = { x: 0, y: 0, width: Math.max(320, right + 20), height: Math.max(240, y + rowHeight + 48) }
  const isolated = people.filter(person => !neighbors.get(person.id)?.size).length
  return { nodes, edges, byId, neighbors, bounds, orgs, isolated }
}

/** Deterministic, bounded collision relaxation. A spatial grid keeps large CRM maps responsive. */
function relax(nodes: PeopleMapNode[], edges: PeopleMapEdge[], neighbors: Map<string, Set<string>>) {
  if (nodes.length < 2) return
  const local = new Map(nodes.map(node => [node.id, node]))
  const hubs = nodes.filter(node => node.kind !== 'person')
  nodes.forEach((node, index) => {
    const angle = index * 2.399963 + (hash(node.id) % 100) / 300
    const radius = 72 * Math.sqrt(index + 1)
    node.x = Math.cos(angle) * radius; node.y = Math.sin(angle) * radius * .8
  })
  if (hubs.length === 1) { hubs[0].x = 0; hubs[0].y = 0 }
  for (let step = 0; step < 140; step++) {
    const forces = new Map(nodes.map(node => [node.id, { x: -node.x * .0008, y: -node.y * .0008 }]))
    const cells = new Map<string, PeopleMapNode[]>()
    for (const node of nodes) { const key = Math.floor(node.x / 170) + ',' + Math.floor(node.y / 110); const cell = cells.get(key) || []; cell.push(node); cells.set(key, cell) }
    for (const node of nodes) {
      const cx = Math.floor(node.x / 170), cy = Math.floor(node.y / 110), force = forces.get(node.id)!
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const other of cells.get((cx + dx) + ',' + (cy + dy)) || []) {
        if (other.id === node.id) continue
        const x = node.x - other.x, y = node.y - other.y, distance = Math.hypot(x / 165, y / 108)
        if (distance < 1.15) {
          const push = (1.15 - distance) * .42
          force.x += (x || 1) / Math.max(.12, distance) * push
          force.y += (y || 1) / Math.max(.12, distance) * push
        }
      }
    }
    for (const edge of edges) {
      const a = local.get(edge.from)!, b = local.get(edge.to)!, dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy) || 1
      const degree = Math.max(neighbors.get(a.id)!.size, neighbors.get(b.id)!.size)
      const length = edge.kind === 'relationship' ? 170 : Math.max(150, Math.sqrt(degree) * 46)
      const pull = (distance - length) / distance * .016
      forces.get(a.id)!.x += dx * pull; forces.get(a.id)!.y += dy * pull
      forces.get(b.id)!.x -= dx * pull; forces.get(b.id)!.y -= dy * pull
    }
    for (const node of nodes) { const force = forces.get(node.id)!; node.x += Math.max(-22, Math.min(22, force.x)); node.y += Math.max(-22, Math.min(22, force.y)) }
  }
  // Separate the avatar/label boxes after attraction settles, without an expensive all-pairs pass.
  for (let step = 0; step < 16; step++) {
    const cells = new Map<string, PeopleMapNode[]>()
    for (const node of nodes) { const key = Math.floor(node.x / 170) + ',' + Math.floor(node.y / 110); const cell = cells.get(key) || []; cell.push(node); cells.set(key, cell) }
    for (const node of nodes) {
      const cx = Math.floor(node.x / 170), cy = Math.floor(node.y / 110)
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const other of cells.get((cx + dx) + ',' + (cy + dy)) || []) {
        if (node.id >= other.id) continue
        const x = node.x - other.x, y = node.y - other.y, overlapX = 166 - Math.abs(x), overlapY = 102 - Math.abs(y)
        if (overlapX <= 0 || overlapY <= 0) continue
        if (overlapX / 166 < overlapY / 102) { const shift = Math.sign(x || 1) * overlapX * .51; node.x += shift; other.x -= shift }
        else { const shift = Math.sign(y || 1) * overlapY * .51; node.y += shift; other.y -= shift }
      }
    }
  }
}

export function fitPeopleMap(bounds: MapBounds, width: number, height: number) {
  const scale = Math.max(.06, Math.min(1.3, (width - 48) / bounds.width, (height - 72) / bounds.height))
  return { scale, x: (width - bounds.width * scale) / 2 - bounds.x * scale, y: (height - bounds.height * scale) / 2 - bounds.y * scale }
}
