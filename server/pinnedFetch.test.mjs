import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { pinnedFetch } from './pinnedFetch.mjs'

test('a slow reader pauses the upstream instead of buffering the whole body', async () => {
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
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  try {
    const port = server.address().port
    const r = await pinnedFetch(`http://127.0.0.1:${port}/`, { allowPrivate: true })
    const reader = r.body.getReader()
    const first = await reader.read()
    assert.equal(first.done, false)
    await new Promise((ok) => setTimeout(ok, 500))
    assert.ok(written < 8 * 1024 * 1024, `upstream wrote ${written} bytes while the reader was idle`)
    await reader.cancel()
  } finally {
    await new Promise((ok) => server.close(ok))
  }
})
