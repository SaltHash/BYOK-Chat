import test from 'node:test'
import assert from 'node:assert/strict'

const a = await import('./artifacts.ts')
const r = await import('./research.ts')

test('artifact arguments are validated and height is bounded', () => {
  const spec = a.parseArtifactArgs(JSON.stringify({ title: '  Budget  ', html: '<p>Hello</p>', height: 9999 }))
  assert.equal(spec.title, 'Budget')
  assert.equal(spec.height, 720)
  assert.equal(a.parseArtifactArgs('{"title":"x"}'), null)
  assert.equal(a.parseArtifactArgs('not json'), null)
})

test('artifact markup loses model styling and keeps only the native classes', () => {
  const body = a.sanitizeArtifactBody('<div class="artifact-card evil" style="color:red" bgcolor="#fff"><font color="red">Hi</font><svg><path fill="#ff0000" stroke="none" /></svg><script>console.log(1)</script></div>')
  assert.match(body, /class="artifact-card"/)
  assert.doesNotMatch(body, /evil|style=|bgcolor|#ff0000/)
  assert.doesNotMatch(body, /<font/)
  assert.match(body, /fill="currentColor"/)
  assert.match(body, /stroke="none"/)
  assert.match(body, /<script>/)
})

test('artifact markup keeps svg geometry and series hooks for native charts', () => {
  const body = a.sanitizeArtifactBody('<figure class="artifact-chart"><svg viewBox="0 0 320 180" width="320" height="180"><g data-series="2"><rect x="4" y="6" width="20" height="8" fill="#123456" /></g><g class="artifact-muted"><line x1="0" y1="0" x2="9" y2="9" stroke="#fff" /></g><text x="1" y="2">hi</text></svg></figure>')
  assert.match(body, /viewBox="0 0 320 180"/)
  assert.match(body, /width="20"/)
  assert.match(body, /height="8"/)
  assert.match(body, /data-series="2"/)
  assert.match(body, /class="artifact-chart"/)
  assert.match(body, /class="artifact-muted"/)
  assert.match(body, /fill="currentColor"/)
  assert.doesNotMatch(body, /#123456|#fff/)
})

test('artifact containment is pinned: one sandbox flag, no same-origin, bounded height', () => {
  assert.equal(a.ARTIFACT_SANDBOX, 'allow-scripts')
  assert.doesNotMatch(a.ARTIFACT_SANDBOX, /allow-same-origin|allow-top-navigation|allow-popups|allow-modals/)
  assert.equal(a.ARTIFACT_MAX_HEIGHT, 20000)
  assert.equal(a.artifactHeight(999999), 20000)
  assert.equal(a.artifactHeight(1), 32)
  assert.equal(a.artifactHeight(127.6), 128)
  const doc = a.artifactDocument({ title: 'T', html: '<p>x</p>' })
  // Inline scripts are the artifact feature; containment is the opaque origin
  // plus the absent network origins, not script-src.
  assert.match(doc, /img-src data: blob:/)
  assert.match(doc, /script-src 'unsafe-inline'/)
  assert.match(doc, /connect-src 'none'/)
  assert.match(doc, /form-action 'none'/)
  assert.match(doc, /base-uri 'none'/) // no <base> rewrite of relative URLs
})

test('artifact document carries the app theme and a no-network sandbox policy', () => {
  const doc = a.artifactDocument({ title: 'T', html: '<button class="artifact-button">Go</button>' }, {
    bg: '#101010', surf: '#202020', tx: '#eeeeee', mu: '#999999', bor: '#333333', hov: '#444444', ac: '#abcdef', acx: '#ffffff', er: '#ff0000',
    c2: '#112233', c3: '#445566', c4: '#778899', c5: '#aabbcc',
  })
  assert.match(doc, /default-src 'none'/)
  assert.match(doc, /connect-src 'none'/)
  assert.match(doc, /background:#101010/)
  assert.match(doc, /artifact-button/)
  assert.match(doc, /byok-artifact/)
  assert.match(doc, /\[data-series="2"\]\{color:#112233\}/)
  assert.match(doc, /\.artifact-chart svg\{/)
  // Sliders and inputs the skill recommends take the app's accent color.
  assert.match(doc, /accent-color:#abcdef/)
  assert.match(doc, /input\[type=range\]\{width:100%\}/)
})

test('report artifact fences are removed from markdown and returned as specs', () => {
  const out = a.extractArtifactBlocks([
    '# Report', '', 'Body text.', '',
    '```html-artifact title="Compare" height="300"',
    '<div class="artifact-card">Interactive</div>',
    '```', '', 'Tail.',
  ].join('\n'))
  assert.equal(out.text, '# Report\n\nBody text.\n\nTail.')
  assert.equal(out.artifacts.length, 1)
  assert.equal(out.artifacts[0].title, 'Compare')
  assert.equal(out.artifacts[0].height, 300)
})

test('the report prompt gets the artifact fence and class vocabulary', () => {
  assert.match(r.RESEARCH_REPORT_ASK, /html-artifact/)
  assert.match(r.RESEARCH_REPORT_ASK, /artifact-card/)
  assert.match(r.RESEARCH_REPORT_ASK, /Do not write <style>/)
})

test('a partial plan stream yields readable title and step labels', () => {
  const preview = r.planPreview('```json\n{"title":"Search API market","steps":[{"label":"Free plans"},{"label":"Freshness and quality')
  assert.equal(preview.title, 'Search API market')
  assert.deepEqual(preview.steps, ['Free plans', 'Freshness and quality'])
})
