import type { CameraPose } from './SpatialGraphCanvas.tsx'
import { getWorldGeneration } from '../data/repo.ts'

type View = {
  anchors: Map<string, number>; pose?: CameraPose; scroll: number; date?: number; limit: number; expanded: boolean; sheet: boolean
}
// State lives only in this tab. Keep it out of the saved graph and shareable links.
let last: { view: View; hash: string; destination: string; account?: string; generation: number } | undefined
export function rememberGraph(view: View, destination: string, account?: string) {
  last = { view, hash: location.hash, destination, account, generation: getWorldGeneration() }
}
export function graphReturn(account?: string) {
  if (last && last.account === account && last.generation === getWorldGeneration()) return last
}
export function forgetGraph() { last = undefined }
