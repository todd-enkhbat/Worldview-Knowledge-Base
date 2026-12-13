import { feature, mesh } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import world from 'world-atlas/countries-110m.json'
import { geoCentroid } from 'd3-geo'

// Both projections share one decoded copy of Natural Earth.
const topology = world as unknown as Topology<{ countries: GeometryCollection<{name:string}>; land: GeometryCollection }>
export const land = feature(topology, topology.objects.land)
export const borders = mesh(topology, topology.objects.countries, (a, b) => a !== b)
export const countries = feature(topology, topology.objects.countries).features.map(country => ({
  name: String(country.properties?.name ?? ''), center: geoCentroid(country),
}))
