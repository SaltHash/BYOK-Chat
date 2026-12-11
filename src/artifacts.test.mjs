import test from 'node:test'
import assert from 'node:assert/strict'

const a = await import('./artifacts.ts')

test('artifact markup loses model styling, scripts stay for the sandbox', () => {
  const body = a.sanitizeArtifactBody('<div class="artifact-card evil" style="color:red" bgcolor="#fff"><font color="red">Hi</font><svg><path fill="#ff0000" stroke="none" /></svg><script>console.log(1)</script></div>')
  assert.match(body, /class="artifact-card"/)
  assert.doesNotMatch(body, /evil|style=|bgcolor|#ff0000/)
  assert.doesNotMatch(body, /<font/)
  assert.match(body, /fill="currentColor"/)
  assert.match(body, /stroke="none"/)
  assert.match(body, /<script>/)
  // Chart geometry/series hooks survive, literal colours do not.
  const chart = a.sanitizeArtifactBody('<figure class="artifact-chart"><svg viewBox="0 0 320 180"><g data-series="2"><rect width="20" height="8" fill="#123456" /></g></svg></figure>')
  assert.match(chart, /viewBox="0 0 320 180"/)
  assert.match(chart, /data-series="2"/)
  assert.doesNotMatch(chart, /#123456/)
})

test('artifact containment is pinned: one sandbox flag, no same-origin, no-network CSP', () => {
  assert.equal(a.ARTIFACT_SANDBOX, 'allow-scripts')
  assert.doesNotMatch(a.ARTIFACT_SANDBOX, /allow-same-origin|allow-top-navigation|allow-popups|allow-modals/)
  assert.equal(a.artifactHeight(999999), 20000)
  const doc = a.artifactDocument({ title: 'T', html: '<button class="artifact-button">Go</button>' }, {
    bg: '#101010', surf: '#202020', tx: '#eeeeee', mu: '#999999', bor: '#333333', hov: '#444444', ac: '#abcdef', acx: '#ffffff', er: '#ff0000',
    c2: '#112233', c3: '#445566', c4: '#778899', c5: '#aabbcc',
  })
  assert.match(doc, /default-src 'none'/)
  assert.match(doc, /script-src 'unsafe-inline'/)
  assert.match(doc, /connect-src 'none'/)
  assert.match(doc, /form-action 'none'/)
  assert.match(doc, /base-uri 'none'/)
  assert.match(doc, /img-src data: blob:/)
  assert.match(doc, /background:#101010/)
})
