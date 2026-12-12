import { createServer, type ServerResponse, type IncomingMessage } from 'node:http'
import { readFileSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { ZodError } from 'zod'
import { remoteTools, resolveFiles } from './attachments.ts'
import { hash, type Principal } from './model.ts'
import type { Relay } from './relay.ts'

const pages = new Map([
  ['/', 'text/html'],
  ['/app.js', 'text/javascript'],
  ['/style.css', 'text/css'],
  ['/manifest.webmanifest', 'application/manifest+json'],
  ['/icon.svg', 'image/svg+xml'],
  ['/sw.js', 'text/javascript'],
])
const equal = (a: string, b: string) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(value))
}
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const b of req as AsyncIterable<Buffer>) {
    size += b.length
    if (size > 96 * 1024 * 1024) throw Error('Upload too large.')
    chunks.push(b)
  }
  const input: unknown = JSON.parse(Buffer.concat(chunks).toString())
  if (!input || Array.isArray(input) || typeof input !== 'object') throw Error('Invalid request.')
  return input as Record<string, unknown>
}
export function reason(e: unknown) {
  if (e instanceof ZodError) return 'Check the fields, file formats and sizes.'
  if (
    e instanceof Error &&
    /^(Request ID|Draft |Operation |Upload |Include |Attachment |Choose |Record |Supply |Passage |Original |Invalid |Target |Use 64|OAuth client|Capture mismatch|Sync superseded)/.test(
      e.message,
    )
  )
    return e.message
  return 'Request failed. Check access and retry.'
}
export function relayServer(relay: Relay, owner: string, sync: string, env: NodeJS.ProcessEnv = {}) {
  if ([owner, sync].some((x) => !x || x.length < 40) || owner === sync)
    throw Error('Choose separate random owner and Mac sync secrets.')
  const origin = new URL(relay.origin)
  if (
    origin.origin !== relay.origin ||
    !['https:', 'http:'].includes(origin.protocol) ||
    (origin.protocol === 'http:' && origin.hostname !== '127.0.0.1')
  )
    throw Error('Use the HTTPS origin without a path.')
  const issuer = env.WORLDVIEW_ISSUER
  const jwks =
    issuer &&
    env.WORLDVIEW_JWKS &&
    env.WORLDVIEW_SUBJECT &&
    issuer.startsWith('https://') &&
    env.WORLDVIEW_JWKS.startsWith('https://')
      ? createRemoteJWKSet(new URL(env.WORLDVIEW_JWKS))
      : undefined
  if (issuer && !jwks) throw Error('Complete OAuth configuration first.')
  const resource = relay.origin + '/api/mcp'
  return createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store')
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader(
      'content-security-policy',
      "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' blob:; media-src 'self' blob:",
    )
    try {
      const path = req.url ?? ''
      if (req.headers.host !== origin.host || (req.headers.origin && req.headers.origin !== relay.origin))
        return send(res, 403, { error: 'Invalid origin.' })
      if (req.method === 'GET' && pages.has(path)) {
        const file = readFileSync(new URL('../../everywhere/web' + (path === '/' ? '/index.html' : path), import.meta.url))
        res.writeHead(200, { 'content-type': pages.get(path) + '; charset=utf-8' })
        res.end(file)
        return
      }
      if (jwks && ['/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-protected-resource'].includes(path))
        return send(res, 200, {
          resource,
          authorization_servers: [issuer],
          bearer_methods_supported: ['header'],
          scopes_supported: ['memory', 'people', 'capture', 'inbox', 'media'],
        })
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
      const isSync = equal(token, sync) && path.startsWith('/sync/')
      const isOwner = equal(token, owner) && !path.startsWith('/sync/') && path !== '/api/mcp'
      let oauth: string | undefined,
        grant: string[] = []
      if (jwks && token.split('.').length === 3) {
        try {
          const { payload } = await jwtVerify(token, jwks, {
            issuer,
            audience: resource,
            subject: env.WORLDVIEW_SUBJECT,
            requiredClaims: ['exp', 'sub', 'client_id'],
            algorithms: ['RS256', 'ES256'],
          })
          oauth = String(payload.client_id)
          grant = typeof payload.scope === 'string' ? payload.scope.split(' ') : []
        } catch {
          return send(res, 401, { error: 'OAuth authorization invalid.' })
        }
      }
      function authenticate(): Principal | undefined {
        if (isOwner) return { id: 'owner', name: 'Owner', owner: true, scopes: [] }
        if (isSync) return { id: 'mac', name: 'Mac', scopes: [] }
        const p = relay.agent(token, oauth)
        if (p && oauth) p.scopes = p.scopes.filter((s) => grant.includes(s))
        return p
      }
      if (!authenticate()) {
        res.setHeader(
          'www-authenticate',
          jwks ? 'Bearer resource_metadata="' + relay.origin + '/.well-known/oauth-protected-resource/api/mcp"' : 'Bearer',
        )
        return send(res, 401, { error: 'Connect with a valid access key.' })
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'Use POST.' })
      const data = await body(req)
      const active = () => {
        const p = authenticate()
        if (!p) throw Error('Access expired.')
        return p
      }
      function run(op: string, input: Record<string, unknown>) {
        const p = active()
        try {
          const result = isSync
            ? relay.sync(op, input)
            : path.startsWith('/owner/')
              ? relay.owner(op, input, p)
              : relay.call(p, op, input)
          if (!isSync && op !== 'status') relay.audit(p, op, true)
          return result
        } catch (e) {
          if (!isSync) relay.audit(p, /^[a-z_]{1,40}$/.test(op) ? op : 'invalid', false)
          throw e
        }
      }
      if (path === '/api/mcp') {
        const server = new Server({ name: 'Worldview', version: '1.0.0' }, { capabilities: { tools: {} } })
        server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: remoteTools(active()) }))
        server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
          try {
            let input = params.arguments ?? {}
            if (params.name === 'capture_attachment' && active().scopes.includes('capture'))
              input = await resolveFiles(input)
            const value = run(params.name, input)
            return {
              content: [{ type: 'text', text: JSON.stringify(value) }],
              structuredContent: (Array.isArray(value) ? { results: value } : value) as Record<string, unknown>,
            }
          } catch (e) {
            return { isError: true, content: [{ type: 'text', text: reason(e) }] }
          }
        })
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
        res.once('close', () => {
          void transport.close()
          void server.close()
        })
        await server.connect(transport)
        await transport.handleRequest(req, res, data)
        return
      }
      const route = /^\/(api\/memory|owner|sync)\/([a-z_]+)$/.exec(path)
      if (!route || (route[1] === 'owner' && !isOwner) || (route[1] === 'sync' && !isSync))
        return send(res, 403, { error: 'Access denied.' })
      return send(res, 200, run(route[2], data))
    } catch (e) {
      if (!res.headersSent) send(res, 409, { error: reason(e) })
      else res.end()
    }
  })
}
