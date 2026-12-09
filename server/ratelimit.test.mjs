import test from 'node:test'
import assert from 'node:assert/strict'
import { bumpRateLimit, overRateLimit } from './ratelimit.mjs'
import { normalizeIp, clientIp } from './http.mjs'

test('a flood of other identities does not reset a limited client (F3)', () => {
  const bucket = new Map()
  const now = 1_000_000
  for (let i = 0; i < 30; i++) bumpRateLimit(bucket, 'victim', now + i)
  assert.equal(overRateLimit(bucket, 'victim', now + 30), true)
  for (let i = 0; i < 1001; i++) bumpRateLimit(bucket, `junk-${i}`, now + i)
  assert.equal(overRateLimit(bucket, 'victim', now + 30), true)
})

test('one IPv6 /64 shares a bucket; other /64s do not (F3)', () => {
  const bucket = new Map()
  const now = 2_000_000
  const a = normalizeIp('2001:db8:1:2::1')
  const b = normalizeIp('2001:db8:1:2:dead:beef::99')
  const c = normalizeIp('2001:db8:1:3::1')
  assert.equal(a, b)
  assert.notEqual(a, c)
  for (let i = 0; i < 30; i++) bumpRateLimit(bucket, a, now + i)
  assert.equal(overRateLimit(bucket, b, now + 30), true)
  assert.equal(overRateLimit(bucket, c, now + 30), false)
})

test('IPv4-mapped and native IPv4 spell one identity (F3)', () => {
  assert.equal(normalizeIp('::ffff:203.0.113.7'), normalizeIp('203.0.113.7'))
  const req = { socket: { remoteAddress: '::ffff:203.0.113.7' }, headers: {} }
  assert.equal(clientIp(req, {}), '203.0.113.7')
})
