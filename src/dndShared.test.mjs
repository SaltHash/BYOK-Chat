import test from 'node:test'
import assert from 'node:assert/strict'

const { flipDelta } = await import('./dndShared.ts')

test('flipDelta continues an interrupted animation from its visual position', () => {
  // Row laid out at 100, mid-animation 30px lower (visual 130), then the layout
  // moves to 150. It must start at 130, not jump back to 100.
  assert.equal(150 + flipDelta(100, 30, 150), 130)
})

test('repeated commits during a fast drag never teleport a row', () => {
  // Each commit: the row's visual position is layout + running animation. The
  // next commit must start exactly where the row is on screen.
  let layout = 1000
  let anim = 0
  for (let frame = 0; frame < 10; frame++) {
    const visualBefore = layout + anim
    const nextLayout = layout - 200
    const delta = flipDelta(layout, anim, nextLayout)
    assert.equal(nextLayout + delta, visualBefore, `frame ${frame}`)
    anim = delta * 0.8 // 80% through an easing step
    layout = nextLayout
  }
})
