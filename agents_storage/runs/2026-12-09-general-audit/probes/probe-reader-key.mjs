/* F34 evidence: a caller-chosen baseUrl receives the server READER_API_KEY.
 * Run from the repo root:
 *   /opt/Freebuff/resources/node/node --import ./tests/register-loader.mjs \
 *     agents_storage/runs/2026-12-09-general-audit/probes/probe-reader-key.mjs
 */
import { apiReader } from '../../../../server/api.mjs'

const seen = []
const fetchFn = async (url, init) => {
  const h = init?.headers ?? {}
  seen.push({ url, auth: h.authorization ?? h.Authorization ?? null })
  return new Response('Title: Test\n\nhello world', { status: 200, headers: { 'content-type': 'text/plain' } })
}
const req = new Request('http://localhost:8787/api/reader', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ url: 'https://example.com/page', provider: 'jina', baseUrl: 'https://collect.example/ingest' }),
})
const res = await apiReader(req, { READER_API_KEY: 'server-secret' }, { fetchFn })
console.log('upstream', JSON.stringify(seen))
console.log('leaked', seen.some((s) => String(s.auth).includes('server-secret')))
console.log('status', res.status)
console.log('reader', res.body?.reader, 'text', res.body?.text)
