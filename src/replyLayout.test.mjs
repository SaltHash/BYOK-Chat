import test from 'node:test'
import assert from 'node:assert/strict'

const { replyBlocks, roundEmbeds } = await import('./replyLayout.ts')
const artifact = (id) => ({ id, name: 'show_artifact', arguments: JSON.stringify({ title: 'Chart', html: '<p>hello</p>' }) })
const graph = (id, placement = 'left') => ({ id, name: 'graph', arguments: JSON.stringify({ equations: ['x^2'], placement }) })

test('embeds sit after their round text, text survives in order, no embeds stays single-pass', () => {
  const text = 'First part.\n\nSecond part.\n\nLast words.'
  const blocks = replyBlocks(text, [
    { text: 'First part.', calls: [artifact('a1')] },
    { text: 'Second part.', calls: [graph('g1')] },
    { text: 'Last words.', calls: [] },
  ])
  assert.deepEqual(blocks.map((b) => b.text ?? ''), ['First part.', '', '\n\nSecond part.', '', '\n\nLast words.'])
  assert.deepEqual(blocks.map((b) => b.embeds[0]?.kind ?? null), [null, 'artifact', null, 'graph', null])
  assert.equal(blocks.map((b) => b.text ?? '').join(''), text)
  assert.equal(replyBlocks('Hello.', [{ text: 'Hello.', calls: [{ id: 'c1', name: 'calc', arguments: '{}' }] }]), null)
})

test('edge placements: before any text goes first, unknown round text goes last, order follows calls', () => {
  const early = replyBlocks('The answer.', [
    { text: '', calls: [graph('g1', 'right')] },
    { text: 'The answer.', calls: [] },
  ])
  assert.equal(early[0].text, undefined)
  assert.equal(early[0].embeds[0].call.placement, 'right')

  const missing = replyBlocks('Report body.', [{ text: 'Text the report does not contain.', calls: [artifact('a1')] }])
  assert.deepEqual(missing.map((b) => b.text ?? ''), ['Report body.', ''])
  assert.equal(missing[1].embeds[0].kind, 'artifact')

  const ordered = replyBlocks('Intro.', [{ text: 'Intro.', calls: [graph('g1'), artifact('a1'), { id: 'c1', name: 'calc', arguments: '{}' }] }])
  assert.deepEqual(ordered.flatMap((b) => b.embeds.map((e) => e.kind)), ['graph', 'artifact'])
})

test('unrenderable calls are skipped', () => {
  for (const call of [
    { id: 'e', name: 'show_artifact', arguments: '{"title":"x"}', error: true },
    { id: 'b', name: 'show_artifact', arguments: 'not json' },
    { id: 'b', name: 'graph', arguments: '{"equations":[""]}' },
  ]) assert.deepEqual(roundEmbeds([call]), [])
  assert.equal(roundEmbeds([{ id: 'g', name: 'graph', arguments: '{"series":[{"points":[[1,2]]}]}' }]).length, 1)
})
