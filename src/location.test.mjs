import test from 'node:test'
import assert from 'node:assert/strict'

const { readApproximateLocation } = await import('./location.ts')
const geo = (getCurrentPosition) => ({ getCurrentPosition })
const jsonResponse = (body) => ({ ok: true, json: async () => body })

test('denied permission is never bypassed with an IP lookup', async () => {
  let fetched = false
  await assert.rejects(readApproximateLocation({
    geolocation: geo((_s, error) => error?.({ code: 1, message: 'User denied Geolocation' })),
    fetch: async () => { fetched = true; return jsonResponse({}) },
  }), /permission was denied/i)
  assert.equal(fetched, false)
})

test('browser failure falls back through IP providers, and total failure reports the cause', async () => {
  // Malformed browser response: first IP provider answers.
  assert.equal(await readApproximateLocation({
    geolocation: geo((_s, error) => error?.({ code: 2, message: 'Response was malformed' })),
    fetch: async () => jsonResponse({ success: true, latitude: 30.2672, longitude: -97.7431, city: 'Austin', region: 'Texas', country: 'United States' }),
  }), '30.2672, -97.7431 (approximate; Austin, Texas, United States)')
  // First IP provider fails: the second is tried.
  let calls = 0
  assert.match(await readApproximateLocation({
    geolocation: null,
    fetch: async () => (++calls === 1 ? { ok: false, json: async () => ({}) } : jsonResponse({ latitude: '51.5074', longitude: '-0.1278', city: 'London', country: 'United Kingdom' })),
  }), /^51\.5074, -0\.1278 \(approximate; London, United Kingdom\)$/)
  await assert.rejects(readApproximateLocation({
    geolocation: geo((_s, error) => error?.({ code: 3, message: 'Timeout expired' })),
    fetch: async () => { throw new Error('offline') },
  }), /Could not determine an approximate location: Timeout expired/)
})

test('browser coordinates are used without any network call', async () => {
  let fetched = false
  assert.equal(await readApproximateLocation({
    geolocation: geo((success) => success({ coords: { latitude: 30.2672, longitude: -97.7431 } })),
    fetch: async () => { fetched = true; return jsonResponse({}) },
  }), '30.2672, -97.7431')
  assert.equal(fetched, false)
})
