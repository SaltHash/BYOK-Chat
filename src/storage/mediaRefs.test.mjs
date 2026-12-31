import test from 'node:test'
import assert from 'node:assert/strict'

const { imageRefsFromRounds } = await import('../imagegen.ts')
const { fileRefsFromRounds } = await import('../sandbox.ts')
const { pruneChatForPersist } = await import('../persistence.ts')

test('saved tool calls keep generated image and file refs after results are dropped', () => {
  const rounds = [{
    calls: [
      { name: 'generate_image', result: 'Generated 1 image at 1024x1024. [image:img-abc123]' },
      { name: 'run_code', result: 'done [file:file-def456]' },
    ],
  }]
  assert.deepEqual(imageRefsFromRounds(rounds), ['img-abc123'])
  assert.deepEqual(fileRefsFromRounds(rounds), ['file-def456'])
  const saved = pruneChatForPersist({ id: 'c', msgs: [{ id: 'm', r: 'assistant', t: 'done', toolRounds: rounds }] })
  assert.deepEqual(pruneChatForPersist(saved), saved)
  assert.deepEqual(imageRefsFromRounds(saved.msgs[0].toolRounds), ['img-abc123'])
  assert.deepEqual(fileRefsFromRounds(saved.msgs[0].toolRounds), ['file-def456'])
})
