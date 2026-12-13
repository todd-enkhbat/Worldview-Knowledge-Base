import type { AtlasGroup } from './atlas.ts'

type Position = {x:number;y:number}
export type Marker = Position & {groups:AtlasGroup[];total:number}
const compact = new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1})
export const markerCount = (total:number) => total<1000 ? String(total) : compact.format(total).toLowerCase()

/** The highest priority point fixes the center. Check neighboring buckets as well as our own. */
export function clusterMarkers(groups:AtlasGroup[], project:(lat:number,lon:number)=>Position | null, spacing:number) {
  const cells = new Map<string,Marker[]>(), result:Marker[]=[]
  for (const group of groups) {
    if (group.latitude===null || group.longitude===null) continue
    const point=project(group.latitude,group.longitude)
    if (!point) continue
    const {x,y}=point, col=Math.floor(x/spacing), row=Math.floor(y/spacing)
    let closest:Marker|undefined, distance=spacing
    for(let i=col-1;i<=col+1;i++) for(let j=row-1;j<=row+1;j++) {
      for(const marker of cells.get(i+','+j) ?? []) {
        const delta=Math.hypot(marker.x-x,marker.y-y)
        if (delta<distance) {distance=delta;closest=marker}
      }
    }
    if (closest) {closest.groups.push(group); closest.total+=group.entries.length; continue}
    const key=col+','+row, marker={x,y,groups:[group],total:group.entries.length}
    const bucket=cells.get(key) ?? []
    bucket.push(marker);cells.set(key,bucket);result.push(marker)
  }
  return result
}
