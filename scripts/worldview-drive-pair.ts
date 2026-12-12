import { createServer } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'

// Run on your own Mac. Only the dedicated Drive client's grant goes to the relay.
const client_id = process.env.WORLDVIEW_GOOGLE_ID,
  client_secret = process.env.WORLDVIEW_GOOGLE_SECRET
const file = process.argv[2]
if (!file || !client_id || !client_secret)
  throw Error('Supply your dedicated Google desktop ID and secret in the environment and a new private output path.')
const state = randomBytes(32).toString('base64url'),
  code_verifier = randomBytes(48).toString('base64url')
const scope = 'https://www.googleapis.com/auth/drive.file'
let redirect_uri = ''
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', redirect_uri)
  const code = url.searchParams.get('code')
  if (
    req.headers.host !== new URL(redirect_uri).host ||
    url.pathname !== '/' ||
    !code ||
    url.searchParams.get('state') !== state
  ) {
    res.writeHead(400).end()
    return
  }
  res.setHeader('cache-control', 'no-store')
  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      redirect: 'error',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id,
        client_secret,
        code,
        redirect_uri,
        code_verifier,
      }),
    })
    const payload = (await response.json()) as { scope?: string; refresh_token?: string }
    if (!response.ok || payload.scope !== scope || !payload.refresh_token) throw Error()
    writeFileSync(
      resolve(file),
      'WORLDVIEW_GOOGLE_ID=' +
        client_id +
        '\nWORLDVIEW_GOOGLE_SECRET=' +
        client_secret +
        '\nWORLDVIEW_GOOGLE_REFRESH=' +
        payload.refresh_token +
        '\n',
      { mode: 0o600, flag: 'wx' },
    )
    res.end('Private Drive connection authorized. You can close this tab.')
    console.log('Saved the grant to the requested private file.')
  } catch {
    res.writeHead(400).end('Could not store this grant. Check the app, scope and new file path.')
    process.exitCode = 1
  } finally {
    server.close()
  }
})
server.listen(0, '127.0.0.1', () => {
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Loopback access unavailable.')
  redirect_uri = 'http://127.0.0.1:' + address.port + '/'
  console.log(
    'Open this address in your browser.\nhttps://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id,
        scope,
        state,
        redirect_uri,
        response_type: 'code',
        access_type: 'offline',
        prompt: 'consent',
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
      }),
  )
})
setTimeout(() => server.close(), 300000).unref()
