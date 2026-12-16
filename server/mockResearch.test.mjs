import test from 'node:test'
import assert from 'node:assert/strict'

const { apiMock } = await import('./mock.mjs')
const { researchSystemNote, tierOf, citationRepairAsk, citationUncitedAsk, RESEARCH_REPORT_ASK } = await import('../src/research.ts')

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

test('the mock answers the report and its citation repairs with a report, not the abstract', async () => {
  const system = researchSystemNote('fusion power', tierOf('standard'))
  const render = async (ask) => {
    const result = await apiMock(req({
      model: 'mock-script',
      messages: [{ role: 'system', content: system }, { role: 'user', content: ask }],
    }))
    assert.equal(result.status, 200)
    return replyText(result)
  }
  for (const ask of [
    RESEARCH_REPORT_ASK,
    citationRepairAsk(['S99'], ['S1', 'S2']),
    citationUncitedAsk(['S1', 'S2']),
  ]) {
    const text = await render(ask)
    assert.match(text, /## TL;DR/)
    assert.match(text, /\[S1\]/)
  }
})
