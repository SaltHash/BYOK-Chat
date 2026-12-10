import test from 'node:test'
import assert from 'node:assert/strict'

const g = await import('../src/graph.ts')

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} should be close to ${b}`)

/** A model copies LaTeX out of its prose into an equation string. Each of these
 *  used to fail the whole figure with “unexpected character”; they must now
 *  compile to the function the plain notation describes. */
test('LaTeX-shaped equations compile to the same function as plain notation', () => {
  const explicit = (source, x) => {
    const rel = g.compileRelation(source)
    assert.equal(rel.kind, 'explicit', `${source} should be an explicit function`)
    return rel.f(x)
  }
  assert.equal(explicit('y = x^{2}', 3), 9)
  close(explicit('y = \\frac{1}{x}', 2), 0.5)
  close(explicit('y = \\dfrac{1}{x}', 4), 0.25)
  close(explicit('y = \\sqrt{x}', 9), 3)
  close(explicit('y = \\sqrt[3]{x}', 8), 2)
  close(explicit('y = \\sin(pi/2)', 0), 1)
  assert.equal(explicit('y = 2\\cdot x', 3), 6)
  assert.equal(explicit('$y = x^2$', 2), 4)
  assert.equal(explicit('y = \\left( x \\right)^2', 3), 9)
})

test('a LaTeX implicit equation stays implicit', () => {
  const circle = g.compileRelation('x^{2} + y^{2} = 4')
  assert.equal(circle.kind, 'implicit')
  close(circle.residual(2, 0), 0)
  close(circle.residual(0, 0), -4)
})

test('LaTeX wrapping does not hide real garbage, and unknown markup still fails', () => {
  assert.throws(() => g.compileRelation('y = x $ 2'), /unexpected/i)
  assert.throws(() => g.compileRelation('y = \\unknown{x}'), /unknown/i)
  // “not equal” has no meaning as a plottable relation: it must say so, not
  // reach the parser as a stray `!=` that fails with “unexpected text”.
  assert.throws(() => g.compileRelation('y != x'), /unexpected text after|unknown/i)
  assert.throws(() => g.compileRelation('y \\neq x'), /unknown name/i)
})

test('a whole LaTeX figure normalizes without a skipped-item error', () => {
  const spec = g.normalizeGraphSpec({ equations: ['y = \\frac{1}{x}', 'x^{2} + y^{2} = 4'] })
  assert.equal(spec.curves.length, 2)
  assert.deepEqual(spec.errors, [])
  assert.match(g.summarizeGraphSpec(spec), /2 equations/)
})

/** "Revenue by month" arrives as x: "Jan"; the figure must plot, not vanish. */
test('a series point may name its x by category', () => {
  const objects = g.normalizeGraphSpec({ series: [{ kind: 'bar', points: [{ x: 'Jan', y: 5 }, { x: 'Feb', y: 8 }] }] })
  assert.equal(objects.series.length, 1)
  assert.deepEqual(objects.series[0].points.map((p) => [p.x, p.y, p.label]), [[0, 5, 'Jan'], [1, 8, 'Feb']])
  assert.deepEqual(objects.errors, [])
  assert.match(g.summarizeGraphSpec(objects), /1 series/)

  const pairs = g.normalizeGraphSpec({ series: [{ kind: 'bar', points: [['Jan', 5], ['Feb', 8]] }] })
  assert.deepEqual(pairs.series[0].points.map((p) => [p.x, p.y, p.label]), [[0, 5, 'Jan'], [1, 8, 'Feb']])
})

test('a numeric x stays a number, and a category is still refused where it means nothing', () => {
  const numeric = g.normalizeGraphSpec({ series: [{ points: [{ x: '2', y: 7 }] }] })
  assert.deepEqual(numeric.series[0].points, [{ x: 2, y: 7 }])
  const mark = g.normalizeGraphSpec({ marks: [{ x: 'Jan', y: 1 }] })
  assert.equal(mark.marks.length, 0)
  assert.match(mark.errors.join(' '), /no x coordinate/)
})
