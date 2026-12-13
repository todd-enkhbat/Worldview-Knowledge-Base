import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { placeLabel, type ScreenPoint, type LabelBox } from './graphLabels.ts'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { CameraControls } from '@react-three/drei'
import { BufferAttribute, BufferGeometry, Color, InstancedMesh, Object3D, Vector3 } from 'three'
import type { GraphEdge, GraphNode } from '../reading/graphModel.ts'
import { graph2dHref, graphEdgeColor, graphNodeKind, type Point3 } from './spatialGraph.ts'

export const graphColors = { topic: '#ffd189', source: '#6adfcf', writing: '#c1b0fb' }
type Layout = { positions: Map<string, Point3>; radius: number }
export type CameraPose = { eye: Point3; target: Point3 }
export type GraphCameraCommand = { pose?: CameraPose; action: 'fit' | 'focus' | 'left' | 'right' | 'up' | 'down' | 'in' | 'out'; key?: string; animate: boolean }
type GraphCanvasProps = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  layout: Layout
  labels: GraphNode[]
  selected?: string
  neighbors: Set<string>
  command: GraphCameraCommand
  anchors: RefObject<Map<string, number>>
  pose: RefObject<CameraPose | undefined>
  reduced: boolean
  onSelect: (key: string, animate: boolean) => void
}

function Camera({ command, layout, reduced, pose }: Pick<GraphCanvasProps, 'command' | 'layout' | 'reduced' | 'pose'>) {
  const controls = useRef<CameraControls>(null)
  const { width, height } = useThree(state => state.size)
  const eye = useMemo(() => new Vector3(), [])
  const target = useMemo(() => new Vector3(), [])
  useFrame(() => {
    const view = controls.current
    if (view) pose.current = { eye: view.getPosition(eye, false).toArray(), target: view.getTarget(target, false).toArray() }
  })
  const aspect = useRef(width / Math.max(1, height))
  aspect.current = width / Math.max(1, height)

  useLayoutEffect(() => {
    const view = controls.current
    if (!view) return
    const move = command.animate && !reduced
    if (command.pose) {
      void view.setLookAt(...command.pose.eye, ...command.pose.target, false)
    } else if (command.action === 'fit') {
      const distance = layout.radius * (aspect.current < 0.85 ? 3.1 / Math.max(0.45, aspect.current) : 2.9)
      void view.setLookAt(distance * 0.29, distance * 0.18, distance * 0.94, 0, 0, 0, move)
    } else if (command.action === 'focus') {
      const point = command.key && layout.positions.get(command.key)
      if (!point) return
      const offset = view.getPosition(new Vector3()).sub(view.getTarget(new Vector3()))
      const distance = Math.max(18, Math.min(42, layout.radius * 1.15))
      offset.setLength(distance).add(new Vector3(...point))
      void view.setLookAt(offset.x, offset.y, offset.z, ...point, move)
    }
  }, [command, layout, reduced])

  useLayoutEffect(() => {
    const view = controls.current
    if (!view) return
    const move = command.animate && !reduced
    if (command.action === 'in' || command.action === 'out') {
      const distance = view.getDistanceToFitSphere(2) * 0.045 + view.distance * 0.18
      void view.dolly(command.action === 'in' ? distance : -distance, move)
    }
    if (command.action === 'left' || command.action === 'right') void view.rotate(command.action === 'left' ? -0.18 : 0.18, 0, move)
    if (command.action === 'up' || command.action === 'down') void view.rotate(0, command.action === 'up' ? -0.16 : 0.16, move)
  }, [command, reduced])

  return <CameraControls ref={controls} smoothTime={reduced ? 0.01 : 0.095} draggingSmoothTime={reduced ? 0.01 : 0.1}
    minDistance={1.8} maxDistance={layout.radius * 11} dollySpeed={0.76} />
}

function sizeFor(node: GraphNode, extent: number, selected?: string) {
  const kind = graphNodeKind(node)
  return (node.key === selected ? 1.1 : kind === 'topic' ? .55 : kind === 'writing' ? .68 : .48) * Math.min(1.8, Math.max(.8, extent / 34))
}

// The outer part of the pick sphere is a translucent halo. All nodes share one draw call.
const nodeVertex = `varying vec3 tint;
varying vec2 disc;
void main() {
  // Project a screen-facing disc inside each world-space hit sphere.
  vec4 center = modelViewMatrix * instanceMatrix[3];
  disc = position.xy;
  center.xy += disc * instanceMatrix[0][0];
  tint = instanceColor;
  gl_Position = projectionMatrix * center;
}`
const nodeFragment = `varying vec3 tint;
varying vec2 disc;
void main() {
  float r = length(disc);
  float aa = min(.22, fwidth(r));
  float core = 1. - smoothstep(.33 - aa, .36 + aa, r);
  float glow = .50 * pow(1. - r, 2.);
  gl_FragColor = vec4(tint + .22 * tint * core, max(glow, core));
  #include <colorspace_fragment>
}`

function Spheres({ nodes, layout, selected, neighbors, onSelect }: Pick<GraphCanvasProps, 'nodes' | 'layout' | 'selected' | 'neighbors' | 'onSelect'>) {
  const mesh = useRef<InstancedMesh>(null)
  const { gl, invalidate } = useThree()
  useLayoutEffect(() => {
    const target = mesh.current
    if (!target) return
    const transform = new Object3D(), color = new Color()

    nodes.forEach((node, index) => {
      const kind = graphNodeKind(node)
      const active = node.key === selected
      const dim = selected && !active && !neighbors.has(node.key)
      const radius = sizeFor(node, layout.radius, selected)
      transform.position.set(...layout.positions.get(node.key)!)
      transform.scale.setScalar(radius)
      transform.updateMatrix()
      target.setMatrixAt(index, transform.matrix)
      target.setColorAt(index, dim ? color.set('#364659') : color.set(graphColors[kind]))
    })
    target.instanceMatrix.needsUpdate = true
    if (target.instanceColor) target.instanceColor.needsUpdate = true
    target.computeBoundingSphere()
    invalidate()
  }, [nodes, layout, selected, neighbors, invalidate])
  useLayoutEffect(() => () => { gl.domElement.style.cursor = '' }, [gl])
  if (!nodes.length) return null
  return <instancedMesh renderOrder={2} ref={mesh} args={[undefined, undefined, nodes.length]}
    onClick={(event) => {
      const node = event.instanceId === undefined ? undefined : nodes[event.instanceId]
      if (!node || event.delta > 5) return
      event.stopPropagation()
      onSelect(node.key, true)
    }}
    onPointerOver={(event) => { event.stopPropagation(); gl.domElement.style.cursor = 'pointer' }}
    onPointerOut={() => { gl.domElement.style.cursor = '' }}>
    <sphereGeometry args={[1, 18, 12]} />
    <shaderMaterial vertexShader={nodeVertex} fragmentShader={nodeFragment} transparent depthWrite={false} toneMapped={false} />
  </instancedMesh>
}

function Connections({ edges, layout, selected }: Pick<GraphCanvasProps, 'edges' | 'layout' | 'selected'>) {
  const geometry = useMemo(() => {
    const pairCounts = new Map<string, number>()
    const pairKey = (edge: GraphEdge) => JSON.stringify(edge.from < edge.to ? [edge.from, edge.to] : [edge.to, edge.from])
    for (const edge of edges) {
      const key = pairKey(edge)
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1)
    }
    const parallelIndex = new Map<string, number>()
    const segments = 8
    const positions = new Float32Array(edges.length * segments * 6), colors = new Float32Array(positions.length)
    const color = new Color(), from = new Vector3(), to = new Vector3(), span = new Vector3()
    const normal = new Vector3(), up = new Vector3(0, 1, 0), side = new Vector3(1, 0, 0)
    const start = new Vector3(), end = new Vector3()
    edges.forEach((edge, index) => {
      const pair = pairKey(edge), count = pairCounts.get(pair)!
      const ordinal = parallelIndex.get(pair) ?? 0
      parallelIndex.set(pair, ordinal + 1)
      from.set(...layout.positions.get(edge.from)!)
      to.set(...layout.positions.get(edge.to)!)
      span.subVectors(to, from).normalize().multiplyScalar(edge.from < edge.to ? 1 : -1)
      normal.crossVectors(span, Math.abs(span.y) > 0.87 ? side : up).normalize()
      const bend = (ordinal - (count - 1) / 2) * Math.min(0.75, 4 / count)
      const incident = selected === edge.from || selected === edge.to
      const brightness = selected ? incident ? 1 : 0.018 : edge.origin === 'tag' ? 0.32 : 0.62
      if (selected && !incident) color.set('#35465d')
      else color.set(graphEdgeColor(edge)).multiplyScalar(brightness)
      const components = [color.r, color.g, color.b, color.r, color.g, color.b]
      start.copy(from)
      for (let segment = 0; segment < segments; segment++) {
        const t = (segment + 1) / segments
        const at = (index * segments + segment) * 6
        end.lerpVectors(from, to, t).addScaledVector(normal, bend * 4 * t * (1 - t))
        start.toArray(positions, at)
        end.toArray(positions, at + 3)
        colors.set(components, at)
        start.copy(end)
      }
    })
    return new BufferGeometry().setAttribute('position', new BufferAttribute(positions, 3))
      .setAttribute('color', new BufferAttribute(colors, 3))
  }, [edges, layout, selected])
  useLayoutEffect(() => () => geometry.dispose(), [geometry])
  return <lineSegments geometry={geometry}>
    <shaderMaterial vertexColors transparent depthWrite={false} toneMapped={false}
      uniforms={{ extent: { value: layout.radius } }}
      vertexShader={`uniform float extent; varying vec4 tint;
        void main() {
          vec4 p = modelViewMatrix * vec4(position, 1.);
          tint = vec4(color, mix(.58, .13, smoothstep(.5, 4., -p.z / extent)));
          gl_Position = projectionMatrix * p;
        }`}
      fragmentShader={`varying vec4 tint;
        void main() {
          gl_FragColor = tint;
          #include <colorspace_fragment>
        }`} />
  </lineSegments>
}

function ProjectLabels({ labels, nodes, layout, selected, elements, anchors }: Pick<GraphCanvasProps, 'anchors' | 'labels' | 'nodes' | 'layout' | 'selected'> & { elements: RefObject<Map<string, HTMLButtonElement>> }) {
  const projected = useMemo(() => new Vector3(), [])
  const measures = useRef(new WeakMap<HTMLButtonElement, { width: number; height: number }>())
  const invalidate = useThree(state => state.invalidate)
  const size = useThree(state => state.size)
  useLayoutEffect(() => {
    const reset = () => { measures.current = new WeakMap(); invalidate() }
    reset()
    document.fonts?.addEventListener('loadingdone', reset)
    return () => document.fonts?.removeEventListener('loadingdone', reset)
  }, [size, labels, selected, invalidate])
  const points = useMemo(() => new Map(nodes.map(node => [node.key, { x: 0, y: 0, radius: 0 }])), [nodes])
  useFrame(({ camera }) => {
    const occupied: LabelBox[] = [
      { left: 0, top: 0, width: 230, height: 55 },
      { left: size.width - 156, top: size.height - 62, width: 156, height: 62 },
    ]
    const visible: ScreenPoint[] = []
    const budget = size.width < 520 ? 6 : 16
    const focal = camera.projectionMatrix.elements[5] * size.height / 2
    for (const node of nodes) {
      const point = points.get(node.key)!
      projected.set(...layout.positions.get(node.key)!).applyMatrix4(camera.matrixWorldInverse)
      point.radius = Math.max(3, .5 * sizeFor(node, layout.radius, selected) * focal / -projected.z)
      projected.applyMatrix4(camera.projectionMatrix)
      point.x = (projected.x + 1) * size.width / 2
      point.y = (1 - projected.y) * size.height / 2
      if (projected.z < -1 || projected.z > 1) point.x = -Infinity
      if (point.x >= 0 && point.x <= size.width && point.y >= 0 && point.y <= size.height) visible.push(point)
    }
    // Batch measurements before any writes to avoid layout thrashing while orbiting.
    for (const el of elements.current.values()) {
      if (!measures.current.has(el)) measures.current.set(el, { width: el.offsetWidth, height: el.offsetHeight })
    }
    for (const node of labels) {
      const el = elements.current.get(node.key)
      if (!el) continue
      const { width, height } = measures.current.get(el)!
      const box = occupied.length < budget + 2 && placeLabel(points.get(node.key)!, width, height, size, occupied, visible, anchors.current.get(node.key), selected === node.key)
      el.style.visibility = box ? 'visible' : 'hidden'
      if (!box) continue
      occupied.push(box)
      anchors.current.set(node.key, box.anchor)
      el.style.transform = 'translate3d(' + box.left + 'px,' + box.top + 'px,0)'
    }
  })
  return null
}

export default function SpatialGraphCanvas(props: GraphCanvasProps) {
  const labelElements = useRef(new Map<string, HTMLButtonElement>())
  const viewport = useRef<HTMLDivElement>(null)
  const [contextLost, setContextLost] = useState(false)
  useEffect(() => {
    const surface = viewport.current
    const lost = () => setContextLost(true)
    surface?.addEventListener('webglcontextlost', lost, true)
    return () => surface?.removeEventListener('webglcontextlost', lost, true)
  }, [])
  const twoDimensions = <a href={graph2dHref(props.selected)}>Open 2D graph</a>
  return <div ref={viewport} className="spatial-viewport">
    {contextLost ? <div className="spatial-stage-message" role="status">
      <p>The 3D view lost its graphics connection.</p>
      <button type="button" onClick={() => setContextLost(false)}>Retry 3D view</button> {twoDimensions}
    </div> : <>
    <Canvas className="spatial-canvas" frameloop="demand" dpr={[1, 1.75]} camera={{ fov: 42, near: 0.05, far: Math.max(3000, props.layout.radius * 40) }}
      gl={{ alpha: true, antialias: true }} fallback={<p className="spatial-stage-message">{twoDimensions}</p>}>
      <Camera command={props.command} layout={props.layout} reduced={props.reduced} pose={props.pose} />
      <Connections edges={props.edges} layout={props.layout} selected={props.selected} />
      <Spheres nodes={props.nodes} layout={props.layout} selected={props.selected} neighbors={props.neighbors} onSelect={props.onSelect} />
      <ProjectLabels anchors={props.anchors} nodes={props.nodes} labels={props.labels} layout={props.layout} selected={props.selected} elements={labelElements} />
    </Canvas>
    <div className="spatial-labels" aria-hidden="true">
      {props.labels.map(node => <button key={node.key} ref={element => {
        if (element) labelElements.current.set(node.key, element)
        else labelElements.current.delete(node.key)
      }} type="button" tabIndex={-1} className="spatial-label" data-selected={node.key === props.selected}
        data-kind={graphNodeKind(node)} onClick={() => props.onSelect(node.key, true)}>{node.title}</button>)}
    </div></>}
  </div>
}
