import { readFileSync, writeFileSync } from 'node:fs'
import { zipSync, strToU8 } from 'fflate'

// An allowlist keeps desktop files, credentials and all user content out of the deployment archive.
const packageJson = JSON.parse(readFileSync('package.json', 'utf8'))
const dependencies = Object.fromEntries(
  ['@modelcontextprotocol/sdk', 'jose', 'zod'].map((k) => [k, packageJson.dependencies[k]]),
)
const files: Record<string, Uint8Array> = {
  'package.json': strToU8(
    JSON.stringify(
      {
        name: 'worldview-relay',
        private: true,
        type: 'module',
        engines: { node: '>=26' },
        dependencies,
        scripts: { start: 'node server/everywhere/main.ts' },
      },
      null,
      2,
    ),
  ),
}
for (const file of [
  'src/capture/inbox.ts',
  'src/knowledge/retrieval.ts',
  'server/inboxContext.ts',
  ...['main', 'model', 'relay', 'vault', 'attachments', 'http', 'drive', 'request'].map((f) => 'server/everywhere/' + f + '.ts'),
  ...['app.js', 'icon.svg', 'index.html', 'manifest.webmanifest', 'style.css', 'sw.js'].map((f) => 'everywhere/web/' + f),
  ...['Caddyfile', 'worldview.service', 'worldview-backup.service', 'worldview-backup.timer'].map(
    (f) => 'everywhere/deploy/' + f,
  ),
])
  files[file] = readFileSync(file)
writeFileSync('everywhere/Worldview-Relay.zip', zipSync(files, { level: 9 }))
console.log('everywhere/Worldview-Relay.zip')
