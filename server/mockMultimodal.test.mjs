import test from 'node:test'
import assert from 'node:assert/strict'

const { apiMock } = await import('./mock.mjs')
const { mockScriptFromMessages } = await import('./mockScript.mjs')

const fence = (script) => `\`\`\`mock\n${JSON.stringify(script)}\n\`\`\`\n`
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

test('a scripted fence in a multimodal user message still plays, and {{user}} is only its text', async () => {
  const content = [
    { type: 'text', text: `Describe this\n\n${fence({ steps: [{ text: 'saw {{user}}' }] })}` },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
  ]
  const messages = [{ role: 'user', content }]
  assert.match(mockScriptFromMessages(messages), /"saw \{\{user\}\}"/, 'the fence is found in the text part')
  const result = await apiMock(req({ model: 'mock-script', messages }))
  assert.equal(replyText(result), 'saw Describe this')
})
