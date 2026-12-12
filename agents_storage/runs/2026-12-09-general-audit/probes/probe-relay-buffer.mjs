/* F35 evidence: the Node relay buffers the whole upstream body before the
 * consumer reads it. The upstream writes 32 MiB while the consumer reads one
 * chunk, then waits 1 s.
 * Run from the repo root:
 *   /opt/Freebuff/resources/node/node --import ./tests/register-loader.mjs \
 *     agents_storage/runs/2026-12-09-general-audit/probes/probe-relay-buffer.mjs
 */
import { createServer } from 'node:http'
import { pinnedFetch } from '../../../../server/pinnedFetch.mjs'

const TOTAL = 32 * 1024 * 1024
let written = 0
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/octet-stream' })
  const chunk = Buffer.alloc(64 * 1024, 1)
  const pump = () => {
    while (written < TOTAL) {
      written += chunk.length
      if (!res.write(chunk)) { res.once('drain', pump); return }
    }
    res.end()
  }
  pump()
})
server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port
  try {
    const r = await pinnedFetch(`http://127.0.0.1:${port}/`, { allowPrivate: true })
    const reader = r.body.getReader()
    await reader.read()
    await new Promise((ok) => setTimeout(ok, 1000))
    console.log('upstream_bytes_written', written, 'of', TOTAL)
    await reader.cancel()
  } catch (e) {
    console.log('error', e.message)
  } finally {
    server.close()
  }
})
