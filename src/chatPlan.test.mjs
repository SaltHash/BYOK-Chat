import test from 'node:test'
import assert from 'node:assert/strict'

const { planRequest, requestOverhead } = await import('./chatPlan.ts')

const ep = { id: 'e1', name: 'Test', type: 'openai', url: 'https://x.test/v1', key: 'k', model: 'm', models: ['m'], modelsMode: 'separate', prices: {}, on: true }
const state = (over = {}) => ({
  eps: [ep], pls: [], cmds: [], sel: { k: 'ep', id: 'e1' },
  globalPrompt: { on: false, text: '', qualities: [] },
  features: { prompts: true, tools: true, commands: true, playlists: true, skills: false },
  tools: {}, skills: { skills: [] }, ...over,
})
const um = { id: 'u1', r: 'user', t: 'hello' }

test('the system prompt states the UTC date and resolves known variables only', () => {
  assert.match(planRequest(state(), um, {}).sys, /Current date \(UTC\): \d{4}-\d{2}-\d{2} \([A-Z][a-z]+\)\./)
  const today = new Date().toISOString().slice(0, 10)
  const p = planRequest(state({
    globalPrompt: { on: true, text: 'Today is {date}, it is {time}. Keep {notAVariable}.', qualities: [] },
    cmds: [{ id: 'c1', name: 'dated', sys: 'Date: {date}' }],
  }), { ...um, cmd: 'c1' }, {})
  assert.match(p.sys, new RegExp(`Today is ${today}`))
  assert.match(p.sys, new RegExp(`Date: ${today}`))
  assert.ok(!p.sys.includes('{date}'))
  assert.ok(!p.sys.includes('{time}'))
  assert.match(p.sys, /Keep \{notAVariable\}\./)
})

test('bare bones sends the message alone, except deep research keeps its prompt', () => {
  const bare = planRequest(state({ bareBones: true, skills: { skills: [{ id: 'writing', enabled: true }] } }), um, {})
  assert.equal(bare.bare, true)
  assert.equal(bare.sys, '')
  assert.deepEqual(bare.skills, [])
  // One message can go bare without turning the mode on.
  assert.equal(planRequest(state(), { ...um, bare: true }, {}).bare, true)
  assert.equal(planRequest(state(), um, {}).bare, false)
  const research = planRequest(state({ bareBones: true }), { ...um, intent: 'research' }, {})
  assert.equal(research.bare, false)
  assert.match(research.sys, /Current date/)
})

test('loading a skill is still offered when Tools is off; saving needs its switch', () => {
  const skills = { skills: [{ id: 'writing', enabled: true }] }
  const o = requestOverhead({ tools: {}, skills }, { toolsOn: false, skillsOn: true })
  assert.ok(o.toolCount >= 1, 'use_skill rides even with the Tools feature off')
  assert.ok(o.skillTokens > 0)
  const saving = requestOverhead({ tools: { create_skill: true }, skills }, { toolsOn: false, skillsOn: true })
  assert.ok(saving.toolCount > o.toolCount, 'the Save skills switch adds its tool')
})

test('a PDF attachment never requires the model to declare PDF input', () => {
  const scanned = { name: 'scan.pdf', kind: 'pdf', size: '1 KB', mime: 'application/pdf', data: 'AAA' }
  const textOnly = { ...ep, modelModalities: { m: ['text'] } }
  const p = planRequest(state({ eps: [textOnly] }), { id: 'u1', r: 'user', t: 'read this', att: [scanned] }, {})
  assert.equal(p.err, null, 'a scanned PDF is sent as a note, not as a file block')
  assert.equal(p.cand.length, 1)
  const image = { name: 'photo.png', kind: 'img', size: '1 KB', mime: 'image/png', data: 'AAA' }
  const blocked = planRequest(state({ eps: [textOnly] }), { id: 'u1', r: 'user', t: 'look', att: [image] }, {})
  assert.match(blocked.err?.t ?? '', /process images/, 'an image still needs an image-capable model')
})