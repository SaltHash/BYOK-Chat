import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normChatSel, normChatParams, normChatEffort, normChatToolAllow, normChatSettingsFields,
  snapshotChatSettings, hasChatPin, effectiveSel, effectiveParams, effectiveEffortFor,
  effectiveToolMode, effectiveToolApproval, chatSettingsAsGlobal,
} from './chatSettings.ts'
import { buildReceipt, receiptTotal, toggleReceiptSkip, normReceiptRows } from './contextReceipt.ts'

const globals = {
  sel: { k: 'ep', id: 'e1', model: 'm1' },
  params: { def: false, temp: 0.4, topp: 0.9, max: 8192, maxToolRounds: 4, highToolsUnlocked: false },
  effort: { m1: 'high' },
  toolMode: 'standard',
  toolApproval: { workspace_upsert: true, memory: true },
}

test('a chat with no pin inherits the global selection, params and effort', () => {
  assert.deepEqual(effectiveSel({}, globals.sel), globals.sel)
  assert.deepEqual(effectiveSel(undefined, globals.sel), globals.sel)
  assert.deepEqual(effectiveParams({}, globals.params), globals.params)
  assert.equal(effectiveEffortFor({}, globals.effort, 'm1'), 'high')
  assert.equal(hasChatPin({}), false)
})

test('a pinned chat keeps its own choices when the globals change', () => {
  const pin = snapshotChatSettings(globals)
  const chat = { ...pin }
  const moved = { sel: { k: 'ep', id: 'e2', model: 'm2' }, params: { ...globals.params, temp: 1.5 }, effort: { m1: 'low' } }
  assert.deepEqual(effectiveSel(chat, moved.sel), globals.sel)
  assert.equal(effectiveParams(chat, moved.params).temp, 0.4)
  assert.equal(effectiveEffortFor(chat, moved.effort, 'm1'), 'high')
  assert.equal(hasChatPin(chat), true)
})

test('a pinned null selection stays pinned to the all-endpoints pool', () => {
  const chat = { chatSel: null }
  assert.equal(effectiveSel(chat, globals.sel), null)
  assert.equal(hasChatPin(chat), true)
})

test('snapshot copies, so later edits to the globals do not leak in', () => {
  const pin = snapshotChatSettings(globals)
  globals.params.temp = 2
  globals.effort.m1 = 'low'
  assert.equal(pin.chatParams.temp, 0.4)
  assert.equal(pin.chatEffort.m1, 'high')
  globals.params.temp = 0.4
  globals.effort.m1 = 'high'
})

test('normalizers drop malformed pins and clamp params', () => {
  assert.equal(normChatSel({ k: 'bad', id: 'e1' }), undefined)
  assert.equal(normChatSel({ k: 'ep', id: '' }), undefined)
  assert.equal(normChatSel(null), null)
  assert.deepEqual(normChatSel({ k: 'pl', id: 'p1' }), { k: 'pl', id: 'p1' })
  const p = normChatParams({ def: false, temp: 9, topp: -1, max: 12, maxToolRounds: 999 })
  assert.equal(p.temp, 2)
  assert.equal(p.topp, 0)
  assert.equal(p.max, 256)
  assert.equal(p.maxToolRounds, 64)
  assert.deepEqual(normChatEffort({ m1: 'high', m2: 'auto', m3: 'off', m4: '' }), { m1: 'high' })
  assert.deepEqual(normChatToolAllow({ a: true, b: false, c: 'yes' }), { a: true, b: false })
})

test('normChatSettingsFields cleans a loaded chat and drops broken pins', () => {
  const clean = normChatSettingsFields({
    chatSel: { k: 'ep', id: 'e9', model: 'mm' },
    chatParams: { def: true, temp: 0.7, topp: 1, max: 4096, maxToolRounds: 8 },
    chatEffort: { mm: 'low' },
    chatToolMode: 'restricted',
    chatToolAllow: { memory: false },
  })
  assert.deepEqual(clean.chatSel, { k: 'ep', id: 'e9', model: 'mm' })
  assert.equal(clean.chatToolMode, 'restricted')
  assert.deepEqual(clean.chatToolAllow, { memory: false })
  const broken = normChatSettingsFields({ chatSel: { k: 'nope' }, chatEffort: 'high' })
  assert.equal(broken.chatSel, undefined)
  assert.equal(broken.chatEffort, undefined)
})

test('per-chat tool mode and approval override the globals', () => {
  assert.equal(effectiveToolMode({ chatToolMode: 'off' }, 'full'), 'off')
  assert.equal(effectiveToolMode({}, 'full'), 'full')
  assert.deepEqual(
    effectiveToolApproval({ chatToolAllow: { memory: false, search: true } }, globals.toolApproval),
    { workspace_upsert: true, memory: false, search: true },
  )
})

test('chat settings can be copied back to the globals for new chats', () => {
  const chat = { chatSel: { k: 'ep', id: 'e7', model: 'z' }, chatParams: { ...globals.params, temp: 0.1 }, chatEffort: { z: 'max' } }
  const back = chatSettingsAsGlobal(chat, globals)
  assert.deepEqual(back.sel, chat.chatSel)
  assert.equal(back.params.temp, 0.1)
  assert.deepEqual(back.effort, { z: 'max' })
})

test('receipt builds rows, drops empties, and totals only what sends', () => {
  const rows = buildReceipt({
    charsPerToken: 4,
    excluded: ['pinned'],
    trimmedTokens: 500,
    segments: [
      { id: 'system', label: 'System prompt', why: 'global prompt', chars: 4000 },
      { id: 'pinned', label: 'Pinned reply', why: 'you pinned this reply', tokens: 300, excludable: true },
      { id: 'memory', label: 'Memories', why: 'matched this message', tokens: 50, excludable: true },
      { id: 'history', label: 'Conversation', why: 'earlier turns', chars: 0 },
    ],
  })
  assert.equal(rows.length, 4)
  assert.equal(rows.find((r) => r.id === 'system').tokens, 1000)
  assert.equal(rows.find((r) => r.id === 'pinned').excluded, true)
  assert.equal(receiptTotal(rows), 1050)
})

test('receipt skip toggling and row normalization', () => {
  assert.deepEqual(toggleReceiptSkip(['memory'], 'pinned'), ['memory', 'pinned'])
  assert.deepEqual(toggleReceiptSkip(['memory', 'pinned'], 'memory'), ['pinned'])
  const rows = normReceiptRows([
    { id: 'system', label: 'System prompt', tokens: 12.6, why: 'x', excludable: false },
    { id: 'bogus' },
    'junk',
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].tokens, 13)
  assert.equal(normReceiptRows('nope'), undefined)
})
