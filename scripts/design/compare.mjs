// Compare completed review runs. Geometry is in CSS pixels, image differences in device pixels.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'

const [beforeArg, afterArg] = process.argv.slice(2)
if (!beforeArg || !afterArg) throw Error('Pass a baseline review directory and a candidate review directory.')
const dirs = [resolve(beforeArg), resolve(afterArg)]
const load = async (dir, name) => JSON.parse(await readFile(join(dir, name), 'utf8'))
const fixtures = await Promise.all(dirs.map(dir => load(dir, 'fixture.json')))
assert.ok(fixtures[0].fixtureSha256 && fixtures[0].fixtureSha256 === fixtures[1].fixtureSha256, 'Runs must use the same fixture')
for (const field of ['platform', 'arch', 'osVersion']) assert.equal(fixtures[0][field], fixtures[1][field], 'Different ' + field)
const runs = await Promise.all(dirs.map(dir => load(dir, 'geometry.json')))
const expected = new Set(['light','dark'].flatMap(theme => [320,390,1024,1280,1440].flatMap(width => ['today','people'].map(route => [route,theme,width].join('-')))))
const maps = runs.map(rows => {
  const map = new Map()
  for (const row of rows) {
    assert.match(row.label, /^[\w-]+$/)
    assert.ok(!map.has(row.label), 'Duplicate frame: ' + row.label)
    map.set(row.label,row)
  }
  for (const label of expected) assert.ok(map.has(label), 'Missing required frame: ' + label)
  return map
})
assert.deepEqual([...maps[0].keys()].sort(), [...maps[1].keys()].sort(), 'Runs captured different states')
const output = await mkdtemp(join(dirname(dirs[1]), 'comparison-'))
const frames = []
for (const [label, before] of maps[0]) {
  const after = maps[1].get(label)
  assert.deepEqual(before.viewport, after.viewport, 'Viewport changed: ' + label)
  assert.equal(before.deviceScale, after.deviceScale, 'Device scale changed: ' + label)
  const files = dirs.map(dir => join(dir, label + '.png'))
  const [a,b] = await Promise.all(files.map(file => sharp(file).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true})))
  assert.deepEqual(a.info, b.info, 'Image dimensions changed: ' + label)
  let changed = 0
  const pixels = a.info.width * a.info.height
  for (let i=0; i<a.data.length; i+=3) {
    if (a.data[i] !== b.data[i] || a.data[i+1] !== b.data[i+1] || a.data[i+2] !== b.data[i+2]) changed++
  }
  frames.push({ label, pixels, changed, beforeOverflow: before.overflow, afterOverflow: after.overflow, images: files.map(file => pathToFileURL(file).href) })
}
await writeFile(join(output, 'measurements.json'), JSON.stringify({fixture:fixtures[0].fixtureSha256,frames},null,2))
const html = frames.map(frame => `<section><h2>${frame.label}</h2><p>${(100*frame.changed/frame.pixels).toFixed(2)}% of pixels changed · Page overflow ${frame.beforeOverflow} → ${frame.afterOverflow} CSS px</p><div>${frame.images.map((image,index) => `<figure><figcaption>${index ? 'Candidate' : 'Baseline'}</figcaption><a href="${image}"><img loading="lazy" src="${image}" alt="${frame.label} ${index ? 'candidate' : 'baseline'}"></a></figure>`).join('')}</div></section>`).join('')
await writeFile(join(output,'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Worldview visual comparison</title><style>body{font:15px/1.45 system-ui;color:#27392d;margin:clamp(12px,3vw,44px)}section{border-top:1px solid #bfc9c2;padding-block:12px}section>div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,350px),1fr));gap:12px}figure{margin:0}img{max-width:100%;height:auto}figcaption{font-weight:600;margin-bottom:6px}</style><h1>Worldview visual comparison</h1>${html}</html>`)
console.log(join(output,'index.html'))
