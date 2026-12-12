/* F33 evidence: the thinking budget equals max_tokens in every trace-on case.
 * Run from the repo root:
 *   /opt/Freebuff/resources/node/node --import ./tests/register-loader.mjs \
 *     agents_storage/runs/2026-12-09-general-audit/probes/probe-anthropic-thinking.mjs
 */
import { buildStreamRequest } from '../../../../src/streamRequest.ts'

const ep = {
  id: 'a', name: 'Anthropic', type: 'anthropic', url: 'https://api.anthropic.com/v1',
  key: 'k', model: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'],
  modelsMode: 'separate', prices: {}, on: true,
}
for (const o of [{ trace: 'raw' }, { trace: 'raw', max: 8192 }, { trace: 'raw', cap: 2000 }, { trace: 'off' }]) {
  const r = buildStreamRequest(ep, 'sys', [{ id: 'u', r: 'user', t: 'hi' }], [], o)
  console.log(JSON.stringify(o), '=>', JSON.stringify({ max_tokens: r.body.max_tokens, thinking: r.body.thinking }))
}
