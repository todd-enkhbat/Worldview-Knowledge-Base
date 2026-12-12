import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Vault } from './vault.ts'
import { Relay, secret } from './relay.ts'
import { relayServer } from './http.ts'
import { driveWorker, googleToken } from './drive.ts'
import { randomBytes } from 'node:crypto'

process.umask(0o077)
const env = process.env
if (process.argv[2] === 'keys') {
  console.log(
    'WORLDVIEW_RELAY_KEY=' +
      randomBytes(32).toString('base64') +
      '\nWORLDVIEW_OWNER_TOKEN=' +
      secret() +
      '\nWORLDVIEW_SYNC_TOKEN=' +
      secret(),
  )
} else if (process.argv[2] === 'create-sheet') {
  const token = await googleToken(env)
  const res = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({
      properties: { title: 'Worldview Private Inbox' },
      sheets: [
        {
          properties: { title: 'Requests' },
          data: [
            {
              rowData: [
                {
                  values: ['Request ID', 'Request', 'Response', 'Expires (ms)'].map((stringValue) => ({
                    userEnteredValue: { stringValue },
                  })),
                },
              ],
            },
          ],
        },
      ],
    }),
  })
  if (!res.ok) throw Error('Could not create private sheet.')
  console.log('WORLDVIEW_SHEET=' + ((await res.json()) as { spreadsheetId: string }).spreadsheetId)
} else {
  const dir = resolve(env.WORLDVIEW_RELAY_DIR ?? 'data/everywhere')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const store = new Vault(join(dir, 'relay.sqlite'), env.WORLDVIEW_RELAY_KEY ?? '')
  if (process.argv[2] === 'backup') {
    const dest = process.argv[3]
    if (!dest || resolve(dest) === join(dir, 'relay.sqlite')) throw Error('Supply a distinct backup destination.')
    await store.backup(dest)
    store.close()
  } else {
    const port = Number(env.PORT ?? 8787)
    const relay = new Relay(store, env.WORLDVIEW_RELAY_URL ?? 'http://127.0.0.1:' + port)
    const server = relayServer(relay, env.WORLDVIEW_OWNER_TOKEN ?? '', env.WORLDVIEW_SYNC_TOKEN ?? '', env)
    driveWorker(relay, env)
    server.listen(port, '127.0.0.1', () => console.log('Worldview ready at ' + relay.origin))
  }
}
