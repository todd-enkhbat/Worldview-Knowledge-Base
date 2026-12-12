import { homedir } from 'node:os'
import { join } from 'node:path'
import { lstat, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { CaptureInbox } from './captureInbox.ts'
import { decisionSchema, uploadSchema } from '../src/capture/inbox.ts'

// Each party owns its own immutable files. A revision in a filename is never
// authority to publish; the Mac checks the decision against the live receipt.
export async function exchange(
  service: CaptureInbox,
  root = join(homedir(), 'Library', 'Mobile Documents', 'iCloud~com~worldview~Capture', 'Exchange'),
) {
  const code = service.channel(),
    gen = service.db.getReplacementGeneration()
  if (!/^[a-f0-9]{12}$/.test(code)) throw new Error('Pair your phone again.')
  const dir = join(root, code)
  function check() {
    if (service.channel() !== code || gen !== service.db.getReplacementGeneration()) throw new Error('Pairing changed.')
  }
  if (!(await lstat(dir).catch(() => null))?.isDirectory())
    throw new Error('Waiting for the phone. Enter the code on your iPhone and check iCloud Drive.')
  const names = new Set(await readdir(dir))
  async function output(name: string, value: unknown) {
    if (names.has(name)) return
    const tmp = join(dir, '.' + randomUUID() + '.part')
    check()
    await writeFile(tmp, JSON.stringify(value), { mode: 0o600 })
    check()
    await rename(tmp, join(dir, name))
  }
  async function input(name: string, max: number) {
    const path = join(dir, name),
      info = await lstat(path)
    if (!info.isFile() || info.size > max) throw new Error('Invalid exchange file.')
    const value: unknown = JSON.parse(await readFile(path, 'utf8'))
    check()
    return value
  }
  check()
  const existing = new Set(service.snapshot().entries.map((x) => x.id))
  let failure = ''
  for (const name of names) {
    try {
      const match = /^([0-9a-f-]{36})\.(upload|decision)\.json$/.exec(name)
      if (!match) continue
      const [, id, kind] = match
      if (kind === 'upload') {
        if (existing.has(id) || service.pairedHere(id)) continue
        const data = uploadSchema.parse(await input(name, 96 * 1024 * 1024))
        if (data.id !== id) throw new Error('Mismatched capture.')
        service.receive(data, true)
      } else if (!names.has(id + '.ack.json')) {
        const data = decisionSchema.parse(await input(name, 4 * 1024 * 1024))
        if (!service.snapshot().entries.some((x) => x.id === data.id && service.pairedHere(x.id))) continue
        let error = ''
        try {
          service.decide(data, true)
        } catch (e) {
          error = e instanceof Error ? e.message : 'Review the latest draft.'
        }
        await output(id + '.ack.json', { error })
      }
    } catch {
      failure = 'One transfer is incomplete. Check iCloud Drive and retry.'
    }
  }
  check()
  for (const item of service.snapshot().entries) {
    if (!service.pairedHere(item.id)) continue
    if (!item.mobile && !names.has(item.id + '.mac.json')) await output(item.id + '.mac.json', service.original(item))
    await output(item.id + '.' + item.revision + '.state.json', item)
  }
  if (failure) throw new Error(failure)
}
