import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, OrthographicCamera,
  PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderer,
} from 'three'
import { ridgeFragment, ridgeVertex, shared, skyFragment, skyVertex } from './horizonShaders.ts'

const bump = (x: number, center: number, width: number) => Math.exp(-(((x - center) / width) ** 2))

function ridge(layer: number) {
  const silk = layer === 2
  const mesh = new PlaneGeometry(1, 1, 320, silk ? 22 : 1)
  const { position, uv } = mesh.attributes
  for (let i = 0; i < position.count; i++) {
    const x = uv.getX(i) * 1.2 - .1
    const z = 1 - uv.getY(i)
    if (silk) {
      const height = .17 + .35*bump(x,.267,.19) + .29*bump(x,.921,.17) - .14*bump(x,.61,.125)
      position.setXYZ(i, x, height, .63 + z * .36)
    } else {
      const peak = (a: number, w: number) => Math.max(0,1 - Math.abs(x - a) / w)
      const t = x + layer * .34
      const rough = .012*Math.sin(t*106) + .008*Math.sin(t*214) + .005*Math.sin(t*381)
      const height = layer === 0
        ? .38 + .27*peak(.374,.193) + .119*peak(.46,.1) + .23*peak(.801,.157) + .089*peak(.875,.12)
        : .338 + .203*peak(.24,.325) + .08*peak(.416,.117) + .154*peak(.91,.255) + .062*peak(.768,.092)
      position.setXYZ(i, x, .342 + (1-z)*Math.max(0, height + rough - .342), .31 + layer*.12*(1-z))
    }
  }
  return mesh
}

// Each bird has two tapered, articulated wings. Batch the flock in one mesh.
function flock() {
  const positions: number[] = [], offsets: number[] = []
  const wing = [[0,0],[.48,.30],[.38,.07], [.38,.07],[.48,.30],[1,.21], [0,0],[.38,.07],[0,-.19]]
  for (const [i, [x, y, size]] of [[0,0,1],[-.045,.073,.81],[-.079,.026,.62],[.046,.047,.73],[.088,.023,.55]].entries()) {
    for (const side of [-1,1]) for (const [dx,dy] of wing) {
      positions.push(dx*side,dy,i)
      offsets.push(x,y,size)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions,3))
  geometry.setAttribute('offset', new Float32BufferAttribute(offsets,3))
  return geometry
}

const birdVertex = shared + /* glsl */ `
  attribute vec3 offset;
  varying vec2 skyPosition;
  void main() {
    float phase = clockTime*.42;
    float beat = sin(clockTime*6.2 + position.z*1.74);
    float scale = .061*offset.z;
    vec3 point = vec3(.35+.166*sin(phase)+offset.x,.71+.07*sin(phase*2.+offset.z)+offset.y,.48);
    point.x += position.x*scale/aspect + look.x*.027;
    point.y += scale*(position.y+abs(position.x)*beat*.48) + look.y*.04;
    skyPosition = point.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(point,1.);
  }
`
const birdFragment = shared + /* glsl */ `
  varying vec2 skyPosition;
  void main() {
    float distanceToMoon = length((skyPosition-sun()) * vec2(aspect,1.));
    float light = night * smoothstep(.197,.23,distanceToMoon);
    gl_FragColor = vec4(mix(vec3(.06,.26,.26), vec3(.72,.91,1.), light),.92);
  }
`

export type Landscape = ReturnType<typeof createLandscape>

export function createLandscape(canvas: HTMLCanvasElement, dark: boolean, visible: boolean) {
  const renderer = new WebGLRenderer({canvas, alpha:true, antialias:true, powerPreference:'low-power'})
  const scene = new Scene()
  const camera = new OrthographicCamera(0,1,1,0,.01,4)
  camera.position.z = 2
  const look = new Vector2(), target = new Vector2()
  const uniforms = {
    aspect:{value:1}, night:{value:Number(dark)}, clockTime:{value:0}, look:{value:look}, pulse:{value:1},
  }
  const meshes: Mesh<BufferGeometry,ShaderMaterial>[] = []
  function add(geometry: BufferGeometry, vertexShader: string, fragmentShader: string, layer = 0) {
    const material = new ShaderMaterial({
      vertexShader, fragmentShader, uniforms:{...uniforms, layer:{value:layer}},
      transparent:true, side:DoubleSide, depthWrite:false, forceSinglePass:true,
    })
    const mesh = new Mesh(geometry,material)
    mesh.frustumCulled = false
    mesh.renderOrder = meshes.length
    meshes.push(mesh)
    scene.add(mesh)
  }
  add(new PlaneGeometry(),skyVertex,skyFragment)
  for (let layer=0;layer<3;layer++) add(ridge(layer),ridgeVertex,ridgeFragment,layer)
  add(flock(),birdVertex,birdFragment)

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0, last = 0, until = 0, lost = false
  const canRender = () => visible && !document.hidden && !lost
  function stop() {
    cancelAnimationFrame(frame)
    frame = last = 0
  }
  function request() {
    if (!frame && canRender()) frame = requestAnimationFrame(paint)
  }
  function wake(duration = 4200) {
    until = performance.now()+duration
    request()
  }
  function paint(now: number) {
    frame = 0
    if (!canRender()) return
    const dt = last ? Math.max(0,Math.min(.05,(now-last)/1000)) : 0
    last = now
    const remaining = Math.max(0,(until-now)/1000)
    if (motion.matches) {
      look.set(0,0)
      target.set(0,0)
      uniforms.clockTime.value = 2.2
      uniforms.pulse.value = 1
    } else {
      // Ease the wind to rest rather than leaving an endless background loop.
      uniforms.clockTime.value += dt * Math.min(1,remaining*1.3)
      uniforms.pulse.value = Math.min(1,uniforms.pulse.value + dt/1.36)
      look.lerp(target,1-Math.exp(-dt*8))
    }
    renderer.render(scene,camera)
    if (!canvas.hasAttribute('data-ready')) canvas.dataset.ready = ''
    if (!motion.matches && remaining > 0) request()
    else last = 0
  }
  function resize() {
    const width = canvas.clientWidth, height = canvas.clientHeight
    if (!width || !height) return
    const dpr = Math.min(window.devicePixelRatio,2)
    renderer.setSize(Math.round(width*dpr),Math.round(height*dpr),false)
    uniforms.aspect.value = width/height
    request()
  }
  function track(event: PointerEvent) {
    if (motion.matches) return
    const box = canvas.getBoundingClientRect()
    target.set(2*(event.clientX-box.left)/box.width-1, 1-2*(event.clientY-box.top)/box.height)
    wake(2600)
  }
  function leave() {
    if (motion.matches) return
    target.set(0,0)
    wake(1900)
  }
  function contextLost(event: Event) {
    event.preventDefault()
    lost = true
    stop()
    delete canvas.dataset.ready
  }
  function resume() {
    if (canRender()) { resize(); wake() }
    else stop()
  }
  function restored() { lost = false; resume() }
  const sizes = new ResizeObserver(resize)
  sizes.observe(canvas)
  document.addEventListener('visibilitychange',resume)
  motion.addEventListener('change',resume)
  canvas.addEventListener('pointermove',track)
  canvas.addEventListener('pointerdown',track)
  canvas.addEventListener('pointerleave',leave)
  canvas.addEventListener('webglcontextlost',contextLost)
  canvas.addEventListener('webglcontextrestored',restored)
  resume()
  return {
    setVisible(value: boolean) { visible = value; resume() },
    setNight(value: boolean) { uniforms.night.value = Number(value); wake() },
    celebrate() {
      if (!motion.matches && canRender()) { uniforms.pulse.value = 0; wake(2300) }
    },
    dispose() {
      stop()
      sizes.disconnect()
      document.removeEventListener('visibilitychange',resume)
      motion.removeEventListener('change',resume)
      canvas.removeEventListener('pointermove',track)
      canvas.removeEventListener('pointerdown',track)
      canvas.removeEventListener('pointerleave',leave)
      canvas.removeEventListener('webglcontextlost',contextLost)
      canvas.removeEventListener('webglcontextrestored',restored)
      for (const mesh of meshes) { mesh.geometry.dispose(); mesh.material.dispose() }
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
      delete canvas.dataset.ready
    },
  }
}
