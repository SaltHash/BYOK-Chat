/* Environment-neutral request helpers shared by the Node server (server.mjs)
 * and the Cloudflare Worker (worker/index.mjs). Both receive their requests
 * as Node IncomingMessage objects and Fetch API Request objects respectively,
 * so every helper here accepts either shape. */

export function headerValue(req, name) {
  const headers = req?.headers
  if (!headers) return ''
  if (typeof headers.get === 'function') return String(headers.get(name) ?? '')
  const value = headers[name.toLowerCase()]
  return String(Array.isArray(value) ? value[0] : value ?? '')
}

export function requestHost(req) {
  const host = headerValue(req, 'host')
  if (host) return host
  try { return new URL(req.url).host } catch { return '' }
}

/* Whether a socket peer address is on this machine. Mirrors the check in
 * mcpStdio.mjs. Localness is a property of the connection, never of a client
 * header: a remote caller can claim any Host, so Host alone must never grant
 * private-address access (audit F1). */
export function isLoopbackAddress(address) {
  const value = String(address || '').toLowerCase()
  return value === '::1' || value === '::ffff:127.0.0.1' || value.startsWith('127.')
}

/* True when the request provably came from this machine. When a socket peer
 * exists (the Node host) the peer decides and the Host header is ignored.
 * When no socket exists (the Worker, where the host comes from the routed
 * URL and cannot be claimed, and unit tests with Fetch Request objects) fall
 * back to the request host. */
export function requestIsLocal(req) {
  const peer = req?.socket?.remoteAddress
  if (peer) return isLoopbackAddress(peer)
  const name = requestHost(req).replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase()
  return name === 'localhost' || name === '127.0.0.1' || name === '::1' || name.endsWith('.localhost')
}

export function bearerToken(req) {
  const m = /^Bearer (.+)$/.exec(headerValue(req, 'authorization').trim())
  return m ? m[1] : ''
}

/* Reads a request body as text from either an async-iterable Node stream or
 * a Fetch API Request, capping it at `max` (characters; bytes for Node
 * streams, which is at least as strict). Returns null when the body exceeds
 * the cap so callers can answer with 413. Bodies are decoded as UTF-8 across
 * chunk boundaries (a multi-byte character split between two chunks would
 * otherwise be corrupted) and oversized bodies are dropped as soon as the cap
 * is crossed instead of being buffered whole. */
export async function readBodyText(req, max = 16_384) {
  const declared = Number(headerValue(req, 'content-length'))
  if (Number.isFinite(declared) && declared > max) return null
  if (typeof req?.text === 'function') {
    if (typeof req.body?.getReader === 'function') {
      const reader = req.body.getReader()
      const decoder = new TextDecoder()
      let raw = ''
      let overflow = false
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          raw += decoder.decode(value, { stream: true })
          if (raw.length > max) { overflow = true; break }
        }
      } finally {
        if (overflow) await reader.cancel().catch(() => {})
      }
      return overflow ? null : raw + decoder.decode()
    }
    const raw = await req.text()
    return raw.length > max ? null : raw
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.length
    if (size > max) return null
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/* Reads a request body as raw bytes from either an async-iterable Node stream
 * or a Fetch API Request, capping it at `max` bytes. Returns null when the
 * body exceeds the cap so callers can answer with 413. Used by the request
 * proxy, where the payload is JSON (chat bodies can be large with inline
 * images) and must be forwarded byte-for-byte. */
export async function readBodyBytes(req, max = 16_384) {
  const declared = Number(headerValue(req, 'content-length'))
  if (Number.isFinite(declared) && declared > max) return null
  if (typeof req?.arrayBuffer === 'function') {
    const buf = new Uint8Array(await req.arrayBuffer())
    return buf.length > max ? null : buf
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buf.length
    if (size > max) return null
    chunks.push(buf)
  }
  return Buffer.concat(chunks)
}

/* Request headers as a Fetch API Headers object, whichever shape the host
 * handed us (Node lowercases into a plain object, Workers use Headers). */
export function requestHeaders(req) {
  const headers = req?.headers
  const out = new Headers()
  if (!headers) return out
  if (typeof headers.entries === 'function') {
    for (const [name, value] of headers.entries()) out.set(name, value)
    return out
  }
  for (const [name, value] of Object.entries(headers)) {
    if (value == null) continue
    out.set(name, Array.isArray(value) ? value.join(', ') : String(value))
  }
  return out
}

/* Best-effort client identifier for rate limiting. Proxy headers decide the
 * address only where they cannot be spoofed: Cloudflare always rewrites
 * `cf-connecting-ip` (and Worker requests have no socket), while a Node
 * deployment must opt in with TRUST_PROXY=1 when it sits behind a trusted
 * reverse proxy. Otherwise the socket address wins, so a client cannot forge
 * a fresh identity per request to bypass the rate limits. */
/* One identity per client, however the address is spelled (audit F3):
 * strip the IPv4-mapped prefix, lowercase, and mask IPv6 to its /64 network
 * so a routed /64 cannot mint a fresh bucket per address. Handles `::`
 * compression by masking only expanded hextets. */
export function normalizeIp(raw) {
  let value = String(raw || '').trim().toLowerCase()
  if (value.startsWith('::ffff:') && /^\d+\.\d+\.\d+\.\d+$/.test(value.slice(7))) value = value.slice(7)
  if (!value.includes(':')) return value
  const expanded = expandIpv6(value)
  if (!expanded) return value
  return expanded.slice(0, 4).join(':') + '::/64'
}

function expandIpv6(value) {
  const halves = value.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':').filter(Boolean) : []
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(':').filter(Boolean) : []) : []
  if (halves.length === 1 && head.length !== 8) return null
  if (head.length + tail.length > 8) return null
  return [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail]
}

export function clientIp(req, env = {}) {
  const socket = req?.socket?.remoteAddress
  const forwarded = headerValue(req, 'cf-connecting-ip') || headerValue(req, 'x-forwarded-for').split(',')[0].trim()
  if (!socket) return normalizeIp(forwarded) || 'unknown'
  return normalizeIp(env.TRUST_PROXY ? forwarded || socket : socket)
}

/* Same-origin guard for state-changing endpoints. Browsers send Origin on
 * same-origin POSTs; the origin host must match the request host. Requests
 * without an Origin header (curl, workers-to-workers) pass unguarded. */
export function sameOrigin(origin, host) {
  if (!origin) return true
  try { return new URL(origin).host.toLowerCase() === String(host || '').toLowerCase() } catch { return false }
}

/* Plain response descriptor produced by server/api.mjs. Each host adapts it:
 * node:http via writeHead/end, the Worker via new Response(). */
export function jsonResult(status, body, headers = {}) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
    body,
  }
}
