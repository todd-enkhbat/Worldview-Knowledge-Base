import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { mailboxTemplate } from '../server/connections/driveInbox.ts'
import { createHash } from 'node:crypto'

const dir = new URL('../everywhere/plugin/', import.meta.url)
const origin = process.env.WORLDVIEW_PUBLIC_ORIGIN
const sheet = process.env.WORLDVIEW_SHEET
const mailbox = process.env.WORLDVIEW_DRIVE_INBOX
if (mailbox && (!/^[\w-]{10,256}$/.test(mailbox) || sheet || origin || process.argv.includes('--mcp')))
  throw Error('Choose one valid Drive inbox ID for the paired Mac plugin.')
if (origin && (new URL(origin).origin !== origin || !origin.startsWith('https://')))
  throw Error('Supply an HTTPS origin without a path.')
if (sheet && !/^[\w-]+$/.test(sheet)) throw Error('Check the spreadsheet identifier.')
const files: Record<string, Uint8Array> = {}
for (const path of [
  'plugin.json',
  '.app.json',
  '.codex-plugin/plugin.json',
  'assets/worldview.svg',
  'skills/worldview/SKILL.md',
]) {
  let body = readFileSync(new URL(path, dir), 'utf8')
    .replace('{{SHEET}}', sheet ? 'https://docs.google.com/spreadsheets/d/' + sheet : 'Unspecified')
    .replace('{{ORIGIN}}', origin ?? 'Unspecified')
  if (mailbox && path.endsWith('SKILL.md')) {
    const guide = readFileSync(new URL('../drive-inbox.md', dir), 'utf8')
      .replace('{{FILE}}', mailbox)
      .replace('{{DIGEST}}', createHash('sha256').update(mailboxTemplate).digest('hex'))
    body = body.split('## Google Drive handoff')[0]
      .replace('dedicated Worldview Private Inbox spreadsheet', 'private Worldview Drive inbox')
      .replace('3. If a photo', '3. For direct Worldview tools only (never Google Drive), if a photo')
      .replace('Remote access requires the private relay.', 'The paired Drive inbox can queue requests while the Mac sleeps.')
      + guide
  }
  files[path] = strToU8(body)
}
if (process.argv.includes('--mcp')) {
  if (!origin) throw Error('Configure the public relay origin for MCP.')
  const auth = process.argv.includes('--bearer') ? { type: 'api_key', headerScheme: 'bearer' } : { type: 'oauth' }
  files['mcp.json'] = strToU8(
    JSON.stringify({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
      mcpServers: {
        worldview: { type: 'streamable-http', url: origin + '/api/mcp', extensions: { 'com.openai': { auth } } },
      },
    }),
  )
  const manifest = JSON.parse(readFileSync(new URL('.codex-plugin/plugin.json', dir), 'utf8'))
  if (!sheet) {
    const portable = JSON.parse(readFileSync(new URL('plugin.json', dir), 'utf8'))
    delete portable.extensions['com.openai'].apps
    delete manifest.apps
    delete files['.app.json']
    files['plugin.json'] = strToU8(JSON.stringify(portable))
  }
  files['.codex-plugin/plugin.json'] = strToU8(JSON.stringify({ ...manifest, mcpServers: './.mcp.json' }))
  files['.mcp.json'] = strToU8(JSON.stringify({ mcpServers: { worldview: { type: 'http', url: origin + '/api/mcp' } } }))
}
const output = origin || sheet || mailbox ? 'data/everywhere-plugin' : 'everywhere'
mkdirSync(output, { recursive: true, mode: 0o700 })
const file = join(output, 'Worldview.zip')
writeFileSync(file, zipSync(files, { level: 9 }), { mode: 0o600 })
console.log(file)
