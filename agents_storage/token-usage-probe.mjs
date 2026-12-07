import http from 'node:http'
const P = '/home/icodebugs/Downloads/Coding/Projects/byok-chat'
const { stream } = await import(`${P}/src/engine.ts`)
const { deriveUsage, attemptCost } = await import(`${P}/src/usage.ts`)
const { tokenSplit } = await import(`${P}/src/tokenParts.ts`)
const { tokensOf } = await import(`${P}/src/usageStats.ts`)

const sse = (events) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n'
const openaiBody = sse([
  { choices: [{ delta: { content: 'hi' } }] },
  { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 60 } } },
])
const anthropicBody = sse([
  { type: 'message_start', message: { usage: { input_tokens: 40, output_tokens: 1, cache_read_input_tokens: 60 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
  { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 10 } },
])

const server = http.createServer((req, res) => {
  req.resume(); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(req.url.includes('/messages') ? anthropicBody : openaiBody)
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const ep = { name: 'Probe', type: 'openai', url: `http://127.0.0.1:${port}/v1`, model: 'm', key: 'k', prices: { m: { input: 1, output: 2, cacheRead: 0.5 } } }
const run = async (type) => {
  const e = { ...ep, type }
  const r = await stream(e, 'sys', [{ r: 'user', t: 'hi' }], () => {}, new AbortController(), {}, () => {}, [])
  const a = { n: 'Probe', m: 'm', tin: r.tin, tout: r.tout, cacheRead: r.cacheRead, cacheWrite: r.cacheWrite }
  const chat = { id: 'c', title: 't', msgs: [
    { id: 'u', r: 'user', t: 'hi' },
    { id: 'a', r: 'assistant', t: 'hi', log: [a], sys: 'sys' },
  ] }
  const split = tokenSplit({ chats: [chat], chatId: 'c', eps: [e] })
  const usage = deriveUsage({ logs: [[a]], lastBy: 'Probe', eps: [e], sel: null, manualLimit: 1000 })
  const cost = attemptCost([e], a)
  return { type, tin: r.tin, cacheRead: r.cacheRead, cacheWrite: r.cacheWrite, tout: r.tout,
    splitInput: split.totals.input, splitTotal: split.totals.tokens,
    meterUncached: usage.uncached, meterTok: usage.tok, statsTotal: tokensOf(a).total, pricedCost: cost.cost }
}
console.log(JSON.stringify(await run('openai'), null, 1))
console.log(JSON.stringify(await run('anthropic'), null, 1))
console.log('truth openai: prompt=100 (cached 60) output=10; uncached 40; split input should be 100, stats total 110, cost 40*1+60*0.5+10*2=90')
console.log('truth anthropic: input=40 + cache 60 = 100; output=10; split input 100, stats total 110, meter uncached 40, cost 90')
server.close()
