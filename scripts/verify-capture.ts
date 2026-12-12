// Local synthetic smoke test. No iCloud account, credentials, or live Library.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { openWorldDb } from '../server/worldDb.ts'
import { CaptureInbox } from '../server/captureInbox.ts'
import { closeLocalTranscription } from '../server/localTranscription.ts'
import { SCHEMA_VERSION } from '../src/domain/types.ts'

const root = mkdtempSync(join(tmpdir(), 'worldview-wire-'))
const db = openWorldDb(join(root, 'world.sqlite'))
const inbox = new CaptureInbox(db, join(root, 'blobs'))
try {
  db.putSettings({
    T0: Date.UTC(2000, 0, 1),
    yPerYear: 12,
    stepsPerYear: 600,
    physicsSeed: 123,
    qualityTier: 'auto',
    firstRunComplete: true,
    lastBackupAt: null,
    autoBackupEnabled: false,
    createdAt: Date.now(),
    schemaVersion: SCHEMA_VERSION,
  })
  const tool = join(root, 'wire')
  execFileSync('swiftc', ['ios/Shared/Exchange.swift', 'tests/inbox/WireFixture.swift', '-o', tool])
  if (process.argv[2]) {
    process.env.WORLDVIEW_PDF_OCR_HELPER = join(root, 'ocr')
    execFileSync('swiftc', ['electron/helper-ocr.swift', '-o', process.env.WORLDVIEW_PDF_OCR_HELPER])
  }
  const input = execFileSync(tool, ['prepare', 'data/live-tests/voice/aurora-live.wav', ...process.argv.slice(2)], {
    maxBuffer: 96 * 1024 * 1024,
  })
  const upload = JSON.parse(input.toString())
  db.putKv('inbox.pair.v1', 'aaaaaaaaaaaa')
  inbox.receive(upload, true)
  const until = Date.now() + 180000
  while (inbox.snapshot().entries[0].status === 'processing' && Date.now() < until) await wait(200)
  const item = inbox.snapshot().entries[0]
  assert.equal(item.status, 'review', item.error ?? 'Timed out waiting for extraction')
  assert.match(item.raw, /Aurora/i)
  if (process.argv[2]) assert.ok(item.raw.includes('\n\n'), 'No second page extracted')
  assert.equal(db.listNodes().length, 0)
  const decision = execFileSync(tool, ['approve'], { input: JSON.stringify(item) })
  inbox.decide(JSON.parse(decision.toString()), true)
  assert.equal(db.listNodes().length, 1)
  assert.ok(db.searchKnowledge('Aurora').hits.length)
  console.log(
    'Swift upload → local extraction → Swift approval → searchable note passed for',
    item.files.length,
    'originals.',
  )
} finally {
  inbox.close()
  closeLocalTranscription()
  db.close()
  rmSync(root, { recursive: true, force: true })
}
