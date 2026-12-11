import test from 'node:test'
import assert from 'node:assert/strict'

const { shareableChat, shareIdFromHash, shareHash, latestShare } = await import('./share.ts')

test('a shareable snapshot keeps visible text only and normalizes the title', () => {
  const snap = shareableChat({
    title: '  Big   Topic ',
    msgs: [
      { id: '1', r: 'user', t: 'question', att: [{ name: 'a.png' }] },
      { id: '2', r: 'assistant', t: 'answer', by: 'OpenAI · gpt-4o', reasoning: 'private', log: [{ n: 'x' }] },
      { id: '3', r: 'assistant', t: '   ' },
    ],
  })
  assert.equal(snap.title, 'Big Topic')
  assert.equal(snap.msgs.length, 2)
  assert.deepEqual(Object.keys(snap.msgs[0]).sort(), ['r', 't'])
  assert.equal(snap.msgs[1].by, 'OpenAI · gpt-4o')
})

test('the share hash tracks the visible transcript and ignores private fields', () => {
  const a = { title: 'T', msgs: [{ id: '1', r: 'user', t: 'hello' }] }
  const b = { title: 'T', msgs: [{ id: '1', r: 'user', t: 'hello', reasoning: 'different', log: [{ n: 'x' }] }] }
  assert.equal(shareHash(a), shareHash(b))
  assert.notEqual(shareHash(a), shareHash({ title: 'T', msgs: [{ id: '1', r: 'user', t: 'hello!' }] }))
  assert.equal(shareHash({ title: 'x', msgs: [] }), '')
})

