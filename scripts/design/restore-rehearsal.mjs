// Compare full portable state and original bytes using a previous .app and an optional candidate .app.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { seedFixture } from './fixture.mjs'

const checkout = fileURLToPath(new URL('../../', import.meta.url))
async function runtime(app) {
  const base = app ? join(resolve(app), 'Contents/Resources/app') : checkout
  const root = app ? join(base, 'runtime') : checkout
  const load = path => import(pathToFileURL(join(root, path)).href)
  const { openWorldDb } = await load('server/worldDb.ts')
  const { SqliteCrmStore } = await load('server/crmStore.ts')
  const archive = await load('src/data/archive.ts')
  const version = JSON.parse(await readFile(join(base, app ? 'package.json' : 'electron/package.json'))).version
  return { openWorldDb, SqliteCrmStore, archive, version }
}
const previous = await runtime(process.argv[2] || '/Applications/Worldview.app')
const candidate = await runtime(process.argv[3])
const scratch = await mkdtemp(join(tmpdir(), 'worldview-upgrade-'))
const folder = join(scratch, 'upgrade')
const asset = new Uint8Array([87, 86, 0, 255, 13, 10])
const assetId = 'fixture-original'
async function withWorkspace(build, dir, operation) {
  await mkdir(dir, { recursive: true })
  const db = build.openWorldDb(join(dir, 'world.sqlite'))
  const blobPath = id => {
    assert.equal(id, assetId, 'Unexpected original in synthetic workspace')
    return join(dir, assetId)
  }
  const store = Object.fromEntries(['readWorldSnapshot', 'getKv', 'putKv', 'resetWithKv', 'putSettings', 'putNodes', 'appendEvent', 'deleteKv'].map(name => [name, db[name].bind(db)]))
  store.getBlob = async id => new Blob([await readFile(blobPath(id))])
  store.putBlob = async ({meta, data}) => {
    await writeFile(blobPath(meta.id), data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data)
    db.putAssetMeta(meta)
  }
  try { return await operation(db, store) } finally { db.close() }
}
async function checkpoint(build, dir) {
  return withWorkspace(build, dir, async (db, store) => {
    const sink = build.archive.blobSink()
    const { missingAssets } = await build.archive.exportArchive(store, sink, { appVersion: build.version })
    assert.deepEqual(missingAssets, [])
    return { snapshot: db.readWorldSnapshot(build.archive.WORLD_KV_KEYS), file: sink.blob() }
  })
}
async function compare(build, dir, expected) {
  await withWorkspace(build, dir, async (db, store) => {
    assert.deepEqual(db.readWorldSnapshot(build.archive.WORLD_KV_KEYS), expected.snapshot)
    assert.deepEqual(new Uint8Array(await (await store.getBlob(assetId)).arrayBuffer()), asset)
    assert.equal(await build.archive.readImportMarker(store), null)
  })
}
async function restore(build, name, expected) {
  const dir = await mkdtemp(join(scratch, name))
  await withWorkspace(build, dir, async (db, store) => {
    assert.equal(db.getSettings(), null)
    await build.archive.importArchive(store, expected.file, { allowWithoutBackup: true })
  })
  await compare(build, dir, expected)
}
try {
  await withWorkspace(previous, folder, async (db, store) => {
    seedFixture(db, previous.SqliteCrmStore)
    await store.putBlob({ meta: { id: assetId, nodeId: null, kind: 'file', mime: 'application/octet-stream', bytes: asset.length, createdAt: 1 }, data: asset })
    const node = db.listNodes()[0]
    node.attachments.push({ id: 'original', kind: 'file', name: 'fixture.bin', mime: 'application/octet-stream', bytes: asset.length, blobId: assetId, createdAt: 1 })
    db.putNodes([node])
  })
  const before = await checkpoint(previous, folder)
  await compare(candidate, folder, before)
  await withWorkspace(candidate, folder, async db => {
    db.crm.command({ operation: 'create', collection: 'people', requestId: 'after-upgrade', record: { id: 'new-contact', fullName: 'Contact added after upgrade', jobTitle: 'Student at UofT' } })
    const clue = db.crm.detail('people', 'new-contact').educationSuggestions[0]
    db.crm.command({ operation: 'review_education', decision: 'dismiss', id: 'new-contact', suggestionId: clue.id, expectedRecordRevision: 1, requestId: 'after-upgrade-dismiss' })
  })
  const after = await checkpoint(candidate, folder)
  await compare(previous, folder, after)
  await restore(candidate, 'current-restores-old-', before)
  await restore(previous, 'previous-restores-old-', before)
  await restore(previous, 'previous-restores-new-', after)
  await restore(candidate, 'current-restores-new-', after)
  const report = snapshot => ({ contacts: snapshot.kv['crm.v1'].people.length, groups: snapshot.kv['crm.v1'].groups.length, views: snapshot.kv['crm.v1'].views.length, documents: snapshot.kv['writing.v1'].docs.length, originals: snapshot.assets.length, sha256: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') })
  console.log(JSON.stringify({ previous: previous.version, candidate: candidate.version, before: report(before.snapshot), after: report(after.snapshot), inPlaceUpgradeAndRollback: 'passed', archiveRestoreAndReopen: 'passed all four version combinations' }, null, 2))
} finally {
  await rm(scratch, { recursive: true, force: true })
}
