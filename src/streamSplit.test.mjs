import test from 'node:test'
import assert from 'node:assert/strict'
import { blockEnds, splitBlocks, splitFences } from './streamSplit.ts'

test('a blank line ends a top-level block', () => {
  assert.deepEqual(blockEnds('One\n\nTwo\n\nThree'), [5, 10])
  assert.deepEqual(blockEnds('One line'), [])
})

test('a blank line inside a code fence or display math is content', () => {
  // Splitting inside either one would close the fence early and re-parse it.
  assert.deepEqual(blockEnds('```\na\n\nb\n```\n\nAfter'), [14])
  assert.deepEqual(blockEnds('Intro\n\n$$\na\n\nb\n$$\n\nOut'), [7, 19])
})

test('a blank line between list items keeps one list', () => {
  // Splitting there would restart the numbering in a second <ol>.
  assert.deepEqual(blockEnds('- a\n\n- b\n\nTail'), [10])
})

test('splitBlocks returns the same text, so nothing is dropped', () => {
  const text = '## Head\n\n- one\n- two\n\n```js\nx()\n```\n\nAfter'
  assert.equal(splitBlocks(text).join(''), text)
})

test('a longer outer fence protects shorter examples through the live tail', () => {
  const sample = '~~~~md\n~~~\n\n[S1]\n~~~'
  assert.deepEqual(splitFences('Intro\n' + sample), ['Intro\n', sample])
  assert.deepEqual(splitFences(sample + '\n~~~~~\nNext'), ['', sample + '\n~~~~~', '\nNext'])
  assert.equal(blockEnds(sample + '\n~~~~~\n\nNext').length, 1)
})
