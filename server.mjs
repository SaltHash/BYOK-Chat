import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { apiRoute } from './server/api.mjs'
import { proxyRoute, proxyOpenRelayWarning } from './server/proxy.mjs'
import { mcpStdioRoute } from './server/mcpStdio.mjs'
import { jsonResult } from './server/http.mjs'
import { pinnedFetch } from './server/pinnedFetch.mjs'

// A local `npm start` should see the same gitignored `.env` that `npm run dev`
// loads, so DATABASE_URL and provider keys work without exporting them by
// hand. Existing environment variables always win, and production hosts are
// left alone (they are expected to set real variables).
if (process.env.NODE_ENV !== 'production') {
  try { process.loadEnvFile() } catch { /* no .env file: use the environment as-is */ }
}

// An invalid PORT should fail loudly instead of silently listening elsewhere.
const requestedPort = Number(process.env.PORT || 8787)
const port = Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65535 ? requestedPort : 8787
if (requestedPort !== port) console.warn(`[server] ignored invalid PORT=${process.env.PORT}; using ${port}`)
const root = resolve(process.env.STATIC_DIR || 'dist')
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.pdf': 'application/pdf', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json',
}

function sendResult(req, res, result) {
  // Local test models stream canned SSE chunks. Writing them over a few
  // frames exercises the same streaming path a provider uses instead of
  // delivering one batched body.
  if (Array.isArray(result.sseChunks)) {
    res.writeHead(result.status, result.headers)
    let i = 0
    let timer
    const next = () => {
      if (res.destroyed) return
      if (i >= result.sseChunks.length) { res.end(); return }
      const chunk = result.sseChunks[i++]
      // A mock script paces its own reply ({\n text, delayMs }); every other
      // route streams strings at the default cadence.
      const entry = typeof chunk === 'string' ? { text: chunk } : chunk ?? { text: '' }
      res.write(entry.text)
      const wait = Number.isFinite(entry.delayMs) ? Math.max(0, Math.min(60_000, entry.delayMs)) : 12
      timer = setTimeout(next, wait)
      timer.unref?.()
    }
    res.on('close', () => clearTimeout(timer))
    next()
    return
  }
  const raw = result.body === null ? undefined : typeof result.body === 'string' ? result.body : JSON.stringify(result.body)
  const headers = { ...result.headers }
  let body = raw
  if (raw && raw.length >= 1024 && !headers['content-encoding'] && req?.method !== 'HEAD') {
    const accept = String(req?.headers?.['accept-encoding'] || '')
    const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : ''
    if (encoding) {
      const buf = Buffer.from(raw, 'utf8')
      body = encoding === 'br' ? brotliCompressSync(buf) : gzipSync(buf)
      headers['content-encoding'] = encoding
      headers.vary = headers.vary ? `${headers.vary}, accept-encoding` : 'accept-encoding'
    }
  }
  res.writeHead(result.status, headers)
  res.end(req?.method === 'HEAD' ? undefined : body)
}

/* Stream a Fetch API Response (used by the /api/proxy relay) onto a Node
 * response. Its body is passed through chunk by chunk so SSE chat replies
 * arrive as they are produced instead of after the upstream finishes. */
function sendWebResponse(res, response, method = 'GET') {
  const headers = {}
  for (const [name, value] of response.headers) headers[name] = value
  // Stop intermediaries (nginx, Caddy) from buffering the stream.
  headers['x-accel-buffering'] = 'no'
  res.writeHead(response.status, headers)
  if (!response.body || method === 'HEAD') return res.end()
  const stream = Readable.fromWeb(response.body)
  stream.on('error', () => res.destroy())
  res.on('close', () => stream.destroy())
  stream.pipe(res)
}

/* Static responses: hashed build chunks are immutable, the HTML shell always
 * revalidates, and compressible payloads are encoded per request (brotli
 * preferred, gzip fallback) with a small cache keyed by file stat so repeated
 * requests reuse the encoded copy. The Worker serves dist through Cloudflare's
 * asset layer instead, which caches and compresses on its own. */
const encodedAssets = new Map()
const compressible = (type) => /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg)/.test(type)

function sendStatic(req, res, reqPath, target, data, info) {
  const type = mime[extname(target)] || 'application/octet-stream'
  const headers = {
    'content-type': type,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    // Defence in depth only: these directives do not constrain any feature the
    // app uses (no plugins, no base-tag rewrites, no cross-origin form posts),
    // so they cannot break provider calls, inline themes or the sandboxed
    // artifact document. Script/style sources are intentionally left alone.
    'content-security-policy': "base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'",
    'cache-control': target.endsWith('index.html') ? 'no-cache'
      : (reqPath.startsWith('/assets/') || reqPath.startsWith('/fonts/')) ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600',
  }
  let body = data
  if (compressible(type) && data.length >= 1024) {
    const accept = String(req.headers['accept-encoding'] || '')
    const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : ''
    if (encoding) {
      const key = `${target}:${info.mtimeMs}:${encoding}`
      let buf = encodedAssets.get(key)
      if (!buf) {
        buf = encoding === 'br' ? brotliCompressSync(data) : gzipSync(data)
        encodedAssets.set(key, buf)
        if (encodedAssets.size > 64) encodedAssets.delete(encodedAssets.keys().next().value)
      }
      headers['content-encoding'] = encoding
      headers.vary = 'accept-encoding'
      body = buf
    }
  }
  res.writeHead(200, headers)
  res.end(req.method === 'HEAD' ? undefined : body)
}

async function sendIndexFallback(req, res) {
  const indexFile = resolve(root, 'index.html')
  const [data, info] = await Promise.all([readFile(indexFile), stat(indexFile)])
  return sendStatic(req, res, '/index.html', indexFile, data, info)
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  try {
    // /api/* is handled by the shared core in server/api.mjs — the same module
    // the Cloudflare Worker (worker/index.mjs) runs — so both hosts behave
    // identically. Everything else falls through to static file serving.
    // Provider relay: same-origin so browser CORS never applies. Answers with
    // a Fetch API Response (streaming), so it is adapted separately. Must run
    // before apiRoute, whose catch-all would 404 unknown /api/* paths.
    const proxied = await proxyRoute(req, process.env, { fetchFn: pinnedFetch })
    if (proxied) return sendWebResponse(res, proxied, req.method)
    // Local stdio MCP bridge: only this host can start a command server, so the
    // route lives here rather than in the shared apiRoute (a Worker has no
    // child_process). It must also run before apiRoute's /api catch-all.
    const stdio = await mcpStdioRoute(req, process.env)
    if (stdio) return sendResult(req, res, stdio)
    const result = await apiRoute(req, process.env, { fetchFn: pinnedFetch })
    if (result) return sendResult(req, res, result)
  } catch (error) {
    console.error(`[api] unhandled error: ${error?.stack || error}`)
    return sendResult(req, res, jsonResult(500, { error: 'Internal server error' }))
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendResult(req, res, jsonResult(405, { error: 'Method not allowed' }, { allow: 'GET, HEAD' }))
  let path
  try { path = decodeURIComponent(url.pathname) } catch { return sendResult(req, res, jsonResult(400, { error: 'Invalid path' })) }
  if (path === '/') path = '/index.html'
  const file = resolve(root, '.' + path)
  if (file !== root && !file.startsWith(root + sep)) return sendResult(req, res, jsonResult(400, { error: 'Invalid path' }))
  try {
    const info = await stat(file)
    if (info.isDirectory()) {
      const indexFile = resolve(file, 'index.html')
      const [data, idxInfo] = await Promise.all([readFile(indexFile), stat(indexFile)])
      return sendStatic(req, res, path, indexFile, data, idxInfo)
    }
    const data = await readFile(file)
    return sendStatic(req, res, path, file, data, info)
  } catch {
    // Missing static files (for example a hashed chunk from a previous build)
    // must 404 instead of answering with the HTML shell — a 200 text/html
    // response for a .js request breaks dynamic imports and confuses caches.
    // Extension-less paths keep the SPA fallback, matching the Worker entry's
    // own fallback. (The asset layer itself uses `not_found_handling: "none"`,
    // so the shell is served only for paths without an extension.)
    if (path !== '/index.html' && extname(path)) return sendResult(req, res, jsonResult(404, { error: 'Not found' }))
    try {
      return await sendIndexFallback(req, res)
    } catch { return sendResult(req, res, jsonResult(404, { error: 'Application files not found. Run npm run build first.' })) }
  }
})

// Loopback by default: a public bind turns the proxy into a relay for the
// whole network. Set HOST=0.0.0.0 (or a specific interface) to expose it.
const host = process.env.HOST?.trim() || '127.0.0.1'
const relayWarning = proxyOpenRelayWarning(process.env, host)
if (relayWarning) console.warn(relayWarning)
server.listen(port, host, () => console.log(`BYOK Chat listening on ${host}:${port}`))
