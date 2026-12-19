import test from 'node:test'
import assert from 'node:assert/strict'

const { generateImages, imageSummary } = await import('./imagegen.ts')
const ep = { id: 'e1', name: 'OpenAI', type: 'openai', url: 'https://api.example.com/v1/', key: 'sk-test', model: 'gpt-image-1', on: true }
const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

test('a server that rejects response_format gets one retry without it', async () => {
  const bodies = []
  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body); bodies.push(body)
    if ('response_format' in body) return jsonResponse(400, { error: { message: "Unsupported parameter: 'response_format' is not supported" } })
    return jsonResponse(200, { data: [{ url: 'https://cdn.example/y.png' }] })
  }
  assert.equal((await generateImages(ep, 'flux-1', 'a dog', {}, fetchFn)).length, 1)
  assert.equal(bodies.length, 2)
  assert.ok('response_format' in bodies[0] && !('response_format' in bodies[1]))
})

test('provider errors surface their own message; anthropic and empty results are refused', async () => {
  const denied = async () => jsonResponse(403, { error: { message: 'model not enabled for this organization' } })
  await assert.rejects(() => generateImages(ep, 'gpt-image-1', 'x', {}, denied), /model not enabled/)
  await assert.rejects(() => generateImages({ ...ep, type: 'anthropic' }, 'x', 'x', {}, denied), /OpenAI-compatible/)
  await assert.rejects(() => generateImages(ep, 'x', 'x', {}, async () => jsonResponse(200, { data: [] })), /no images/)
})

test('image errors redact the endpoint key and auth headers echoed by the provider', async () => {
  const secret = 'sk-image-secret-1234567890'
  const denied = async () => jsonResponse(401, { error: { message: `Invalid API key: ${secret}` } })
  await assert.rejects(
    () => generateImages({ ...ep, key: secret }, 'gpt-image-1', 'x', {}, denied),
    (error) => {
      assert.match(error.message, /Invalid API key/)
      assert.doesNotMatch(error.message, new RegExp(secret))
      assert.match(error.message, /•••/)
      return true
    },
  )
  const headerSecret = 'custom-header-secret-4242'
  const custom = { ...ep, key: 'custom-endpoint-key-xyz', headers: `X-API-Key: ${headerSecret}` }
  const echoed = async () => jsonResponse(403, { error: { message: `rejected header ${headerSecret}` } })
  await assert.rejects(
    () => generateImages(custom, 'gpt-image-1', 'x', {}, echoed),
    (error) => {
      assert.doesNotMatch(error.message, new RegExp(headerSecret))
      assert.match(error.message, /rejected header/)
      return true
    },
  )
})

test('the model-facing summary never contains image data', () => {
  const text = imageSummary([{ b64: 'iVBORw0KGgo' }, { url: 'https://x' }], '1024x1024')
  assert.match(text, /Generated 2 images at 1024x1024/)
  assert.ok(!text.includes('iVBORw0KGgo'))
})

test('image requests use the endpoint auth scheme, custom headers and provider base', async () => {
  const seen = []
  const fetchFn = async (url, init) => { seen.push({ url, headers: init.headers }); return jsonResponse(200, { data: [{ url: 'https://cdn.example/y.png' }] }) }
  const custom = { ...ep, url: 'https://custom.example/v1/', key: 'secret-key', auth: 'api-key', headers: 'X-Title: BYOK Chat' }
  await generateImages(custom, 'flux-1', 'a dog', {}, fetchFn)
  assert.equal(seen[0].url, 'https://custom.example/v1/images/generations')
  assert.equal(seen[0].headers['api-key'], 'secret-key')
  assert.equal(seen[0].headers.authorization, undefined)
  assert.equal(seen[0].headers['X-Title'], 'BYOK Chat')
  const portkey = { ...ep, name: 'Portkey', preset: 'Portkey', url: 'https://api.portkey.ai/v1', key: 'pk-secret' }
  await generateImages(portkey, 'gpt-image-1', 'a dog', {}, fetchFn)
  assert.equal(seen[1].headers['x-portkey-api-key'], 'pk-secret')
  assert.equal(seen[1].headers.authorization, undefined)
  const cf = { ...ep, preset: 'Cloudflare Workers AI', url: 'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1', key: 'cf-token', accountId: 'acct-123', gatewayId: 'gw-1' }
  await generateImages(cf, 'flux-1', 'a dog', {}, fetchFn)
  assert.equal(seen[2].url, 'https://api.cloudflare.com/client/v4/accounts/acct-123/ai/v1/images/generations')
  assert.equal(seen[2].headers['cf-aig-gateway-id'], 'gw-1')
})
