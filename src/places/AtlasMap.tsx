import { baseMap, drawLabels } from './MapSurface.ts'
import { clusterMarkers, markerCount } from './markers.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { ArrowsOut, ArrowsIn, Minus, Plus, ArrowCounterClockwise, GlobeHemisphereWest, MapTrifold } from '@phosphor-icons/react'
import type { GlobeView } from './globeProjection.ts'
import { AtlasGlobe } from './AtlasGlobe.tsx'
import type { AtlasGroup } from './atlas.ts'
import { nearestCity } from '../crm/geography/places.ts'

const homeZoom = (width:number) => Math.max(0,Math.min(4,Math.floor(Math.log2(Math.max(width-22,256)/256)*10)/10))
const home = (map:L.Map) => map.stop().setView([22,0],homeZoom(map.getSize().x),{animate:false})
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches

type Props = { groups: AtlasGroup[]; active: string; select: (groups: AtlasGroup[]) => void; focus: AtlasGroup | null }
function StreetMap({ groups, active, select, target, switcher }: Omit<Props, 'focus'> & { target: GlobeView | null; switcher: React.ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<L.Map | null>(null)
  const [streets,setStreets] = useState(false)
  const [tileError, setTileError] = useState(false)
  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const instance = L.map(el, { scrollWheelZoom:false, zoomControl:false, zoomSnap:.1, minZoom:0, maxZoom:19,
      zoomAnimation:!reduce(), fadeAnimation:!reduce(), markerZoomAnimation:!reduce(), maxBounds:[[-85,-180],[85,180]],maxBoundsViscosity:1 })
    let measuredWidth=el.clientWidth
    home(instance)
    baseMap().addTo(instance)
    const update = () => setStreets(instance.getZoom()>=6.5)
    instance.on('zoomend',update)
    const enableWheel = () => instance.scrollWheelZoom.enable()
    const disableWheel = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !el.contains(event.relatedTarget)) instance.scrollWheelZoom.disable()
    }
    el.addEventListener('focusin', enableWheel)
    el.addEventListener('focusout', disableWheel)
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      minZoom: 7, maxZoom: 19, zIndex:2, noWrap: true, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    })
    let failed = false
    tiles.on('loading', () => { failed = false })
    tiles.on('tileerror', () => { failed = true; setTileError(true) })
    tiles.on('load', () => setTileError(failed))
    function streetDetail() {
      if (instance.getZoom()>=6.5) {
        if (!instance.hasLayer(tiles)) tiles.addTo(instance)
      } else if (instance.hasLayer(tiles)) {tiles.remove();setTileError(false)}
    }
    instance.on('zoomend',streetDetail)
    L.control.scale({ imperial: false }).addTo(instance)
    const observer = new ResizeObserver(() => {
      const full = instance.getZoom()<=homeZoom(measuredWidth)+.05
      measuredWidth=el.clientWidth
      instance.invalidateSize({animate:false})
      if (full) home(instance)
    })
    observer.observe(el)
    instance.on('click', (event: L.LeafletMouseEvent) => {
      const {lat,lng} = event.latlng.wrap(), city = nearestCity(lat,lng)
      const content = document.createElement('div'), title = document.createElement('strong'), coords = document.createElement('p'), link = document.createElement('a')
      title.textContent = city ? 'Near '+city.name+', '+city.country : 'Map location'
      coords.textContent = lat.toFixed(4)+'°, '+lng.toFixed(4)+'°'
      link.href = 'https://www.openstreetmap.org/?mlat='+lat+'&mlon='+lng+'#map='+Math.round(instance.getZoom())+'/'+lat+'/'+lng
      link.textContent = 'Open in OpenStreetMap'; link.target = '_blank'; link.rel = 'noopener noreferrer'
      content.append(title,coords,link); L.popup().setLatLng(event.latlng).setContent(content).openOn(instance)
    })
    setMap(instance)
    return () => {
      el.removeEventListener('focusin', enableWheel)
      el.removeEventListener('focusout', disableWheel)
      observer.disconnect()
      instance.stop()
      instance.remove()
    }
  }, [])
  useEffect(() => {
    if (!map) return
    if (!target) { home(map);return }
    const center: L.LatLngTuple = [target.lat, target.lon]
    map.stop()
    const zoom=Math.max(12,map.getZoom())
    if (reduce() || Math.abs(map.getZoom()-zoom)>5) map.setView(center,zoom,{animate:false})
    else map.flyTo(center,zoom,{duration:.29})
  }, [map,target])
  useEffect(() => {
    if (!map) return
    const current=groups.find(g=>g.id===active)
    if (current && current.latitude!==null && current.longitude!==null) {
      const point:L.LatLngTuple=[current.latitude,current.longitude]
      if (!map.getBounds().pad(-.04).contains(point)) {
        if (map.getZoom()>=6.5) home(map)
        else map.panTo(point,{animate:!reduce(),duration:.24})
      }
    }
    const markers = L.layerGroup().addTo(map)
    function draw() {
      if (!map) return
      markers.clearLayers()
      const size=map.getSize(), ordered=active?[...groups].sort((a,b)=>Number(b.id===active)-Number(a.id===active)):groups
      const points=clusterMarkers(ordered,(lat,lon)=>{
        const {x,y}=map.latLngToContainerPoint([lat,lon])
        return x<0 || y<0 || x>size.x || y>size.y ? null : {x,y}
      },44)
      if(map.getZoom()<6.5)drawLabels(map,markers,points)
      for (const {groups:cell,total:count} of points) {
        const first=cell[0], selected=first.id===active
        const title = (cell.length===1?first.title:cell.length+' locations near '+first.title.replace(/^near /i,''))+' · '+count.toLocaleString()+(count===1?' record':' records')
        const dot=document.createElement('span')
        dot.textContent=markerCount(count)
        const icon=L.divIcon({className:'atlas-street-pin'+(selected?' is-selected':'')+(count>=100?' is-large':''),html:dot,iconSize:[40,40],iconAnchor:[20,20]})
        const marker=L.marker([first.latitude!,first.longitude!],{title,icon,autoPanOnFocus:false,keyboard:true}).addTo(markers)
        const element=marker.getElement()
        element?.setAttribute('aria-label',title)
        element?.setAttribute('data-marker-id',first.id)
        element?.addEventListener('keydown',event=>{
          if(event.key===' ' || event.key==='Enter'){event.preventDefault();event.stopPropagation();select(cell)}
        })
        marker.on('click',()=>select(cell))
      }
    }
    draw(); map.on('moveend resize',draw)
    return () => { map.off('moveend resize',draw); markers.remove() }
  }, [map,groups,active,select])
  function zoom(step:number) { if (map) map.stop().setZoom(Math.max(homeZoom(map.getSize().x),map.getZoom()+step),{animate:!reduce()}) }
  return <section className="atlas-chart"><header>{switcher}<div className="atlas-map-tools">
      <button aria-label="Zoom out map" title="Zoom out" onClick={()=>zoom(-1)}><Minus/></button>
      <button aria-label="Zoom in map" title="Zoom in" onClick={()=>zoom(1)}><Plus/></button>
      <button aria-label="Reset map view" title="World view" onClick={()=>map && home(map)}><ArrowCounterClockwise/></button>
    </div></header>
    <div ref={host} className="atlas-street-map" aria-label="Map of matching locations" role="group"/>
    <footer aria-live="polite">{streets && tileError ? <><span>Street tiles unavailable.</span><button onClick={()=>map && home(map)}>Return to world map</button></> :
      <><span>{streets?'Street view':'Select a marker to see records'}</span><span>{streets?'OpenStreetMap':'Natural Earth'}</span></>}</footer></section>
}
export function AtlasMap({expanded,onExpand,...props}: Props & {expanded:boolean;onExpand:(value:boolean)=>void}) {
  const [globe,setGlobe] = useState(false)
  const [target,setTarget] = useState<GlobeView | null>(null)
  useEffect(() => {
    const g=props.focus
    setTarget(g && g.latitude!==null && g.longitude!==null ? {lat:g.latitude,lon:g.longitude} : null)
  },[props.focus])
  const openMap = (point:GlobeView) => {setTarget(point);setGlobe(false)}
  const expandButton=useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if (!expanded) return
    const exit = (event:KeyboardEvent) => { if(event.key==='Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) {onExpand(false);expandButton.current?.focus()} }
    document.addEventListener('keydown',exit); return ()=>document.removeEventListener('keydown',exit)
  },[expanded,onExpand])
  const switcher=<div className="atlas-projections" role="group" aria-label="Map controls">
    <button aria-pressed={!globe} onClick={()=>setGlobe(false)}><MapTrifold size={16}/>Map</button>
    <button aria-pressed={globe} onClick={()=>setGlobe(true)}><GlobeHemisphereWest size={16}/>Globe</button>
    <button ref={expandButton} aria-label={expanded?'Collapse':'Expand'} title={expanded?'Collapse':'Expand'} aria-pressed={expanded} onClick={()=>onExpand(!expanded)}>{expanded?<ArrowsIn size={16}/>:<ArrowsOut size={16}/>}<span>{expanded?'Collapse':'Expand'}</span></button></div>
  return <div className="atlas-map-frame">
    {globe ? <AtlasGlobe {...props} switcher={switcher} openMap={openMap}/> : <StreetMap {...props} target={target} switcher={switcher}/>}</div>
}
