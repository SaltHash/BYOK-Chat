import test from 'node:test'
import assert from 'node:assert/strict'

const { apiMock } = await import('./mock.mjs')
const req = (body) => ({
  method: 'POST',
  url: 'http://localhost/api/mock/chat/completions',
  headers: { host: 'localhost', 'content-type': 'application/json' },
  text: async () => JSON.stringify(body),
})
const events = (result) => result.sseChunks.map((c) => (typeof c === 'string' ? c : c.text)).join('')
  .split('\n\n').filter(Boolean).map((line) => line.replace(/^data: /, ''))
  .filter((data) => data && data !== '[DONE]').map((data) => JSON.parse(data))
const replyText = (result) => events(result).map((e) => e?.choices?.[0]?.delta?.content ?? '').join('')

test('a raw data: entry ends its own SSE event instead of merging into the next chunk', async () => {
  const raw = `data: ${JSON.stringify({ choices: [{ delta: { content: 'raw' } }] })}`
  const result = await apiMock(req({
    model: 'mock-script',
    mockScript: { steps: [{ raw: [raw] }] },
    messages: [{ role: 'user', content: 'hi' }],
  }))
  assert.equal(replyText(result), 'raw')
})
