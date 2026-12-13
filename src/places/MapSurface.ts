import { geoGraticule, geoMercator, geoPath } from 'd3-geo'
import L from 'leaflet'
import { land, borders, countries } from './geography.ts'
import type { Marker } from './markers.ts'
import { locationIndex } from './atlas.ts'

// Match Leaflet's spherical Mercator square. Render the overview locally, even when offline.
function paths() {
  const trace=geoPath(geoMercator().scale(1024/(2*Math.PI)).translate([512,512]).precision(.15))
  return {grid:trace(geoGraticule().step([15,15])()), coast:trace(land), borders:trace(borders)}
}
let geometry:ReturnType<typeof paths> | undefined
export function baseMap() {
  const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg')
  svg.setAttribute('viewBox','0 0 1024 1024')
  svg.setAttribute('preserveAspectRatio','none')
  svg.setAttribute('aria-hidden','true')
  geometry ??= paths()
  for(const [key,d] of Object.entries(geometry)) {
    const path=document.createElementNS(ns,'path')
    path.setAttribute('class','atlas-'+key)
    path.setAttribute('vector-effect','non-scaling-stroke')
    path.setAttribute('d',d ?? '')
    svg.append(path)
  }
  return L.svgOverlay(svg,L.latLngBounds([[-85.05112878,-180],[85.05112878,180]]),{className:'atlas-vector',pane:'tilePane',zIndex:0})
}

const regions:[string,number,number][]=[
  ['North America',54,-103],['South America',-15,-57],['Africa',9,20],['Europe',54,20],['Asia',54,89],['Oceania',-26,134]
]
export function drawLabels(map:L.Map, layer:L.LayerGroup, pins:Marker[]) {
  const size=map.getSize(), occupied=pins.map(p=>({x:p.x,y:p.y,w:22,h:22}))
  const regional=map.getZoom()<3
  function place(name:string,x:number,y:number,kind:string) {
    const w=Math.round(name.length*(kind==='region'?4.7:3.35))+8, h=10
    if (x<w+4 || x>size.x-w-4 || y<16 || y>size.y-16 ||
      occupied.some(r=>Math.abs(x-r.x)<w+r.w && Math.abs(y-r.y)<h+r.h)) return false
    const text=document.createElement('span')
    text.textContent=name
    const icon=L.divIcon({className:'atlas-caption is-'+kind,html:text,iconSize:[w*2,20],iconAnchor:[w,10]})
    L.marker(map.containerPointToLatLng([x,y]),{icon,keyboard:false,interactive:false,zIndexOffset:-2000}).addTo(layer)
    occupied.push({x,y,w,h})
    return true
  }
  for(const pin of pins.slice(0,regional?6:16)) {
    const places=locationIndex(pin.groups)
    const name=places[0].title+(places.length>1?' +'+(places.length-1):'')
    if (name.length>21 || name==='Photo location') continue
    if (!place(name,pin.x,pin.y+35,'place')) place(name,pin.x,pin.y-35,'place')
  }
  if (regional) {
    for(const [name,lat,lon] of regions) {
      const point=map.latLngToContainerPoint([lat,lon])
      place(name,point.x,point.y,'region')
    }
  } else for (const {name,center:[lon,lat]} of countries) {
    const point=map.latLngToContainerPoint([lat,lon])
    place(name,point.x,point.y,'country')
  }
}
