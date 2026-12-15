import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_TOOL_APPROVAL,
  DEFAULT_TOOL_MODE,
  cancelToolApprovals,
  decideToolApproval,
  effectiveTools,
  modeInfo,
  needsToolApproval,
  normToolApproval,
  normToolMode,
  requestToolApproval,
  resetToolApprovals,
  settleToolApprovals,
  useApprovals,
} from './toolApprovals.ts'
import { executeToolCalls } from './engine.ts'

test.beforeEach(() => resetToolApprovals())

test('disabled mode removes every tool schema; other modes pass the map through', () => {
  const tools = { calc: true, search: true }
  assert.deepEqual(effectiveTools(tools, 'off'), {})
  assert.deepEqual(effectiveTools(tools, 'standard'), tools)
  assert.deepEqual(effectiveTools(tools, 'restricted'), tools)
})

test('allow resolves the pending request and clears the card', async () => {
  const pending = requestToolApproval({ chatId: 'c1', name: 'location', args: '{}' })
  assert.equal(useApprovals.getState().queue.length, 1)
  assert.equal(useApprovals.getState().queue[0].name, 'location')
  assert.equal(decideToolApproval(useApprovals.getState().queue[0].id, true), true)
  assert.equal(await pending, true)
  assert.equal(useApprovals.getState().queue.length, 0)
  assert.equal(decideToolApproval('missing', true), false)
})

test('deny resolves false and cancel refuses a chat without touching others', async () => {
  const denied = requestToolApproval({ chatId: 'c2', name: 'clipboard', args: '{}' })
  decideToolApproval(useApprovals.getState().queue[0].id, false)
  assert.equal(await denied, false)

  const a = requestToolApproval({ chatId: 'c3', name: 'calc', args: '{}' })
  const b = requestToolApproval({ chatId: 'c4', name: 'date', args: '{}' })
  cancelToolApprovals('c3')
  assert.equal(await a, false)
  assert.equal(useApprovals.getState().queue.length, 1)
  assert.equal(useApprovals.getState().queue[0].chatId, 'c4')
  decideToolApproval(useApprovals.getState().queue[0].id, true)
  assert.equal(await b, true)
})

test('Stop aborts a pending approval and clears it', async () => {
  const ctl = new AbortController()
  const pending = requestToolApproval({ chatId: 'c5', name: 'workspace_upsert', args: '{}' }, ctl.signal)
  assert.equal(useApprovals.getState().queue.length, 1)
  ctl.abort()
  await assert.rejects(pending, (err) => err?.name === 'AbortError')
  assert.equal(useApprovals.getState().queue.length, 0)
})

test('an approval callback can block a tool before its handler runs', async () => {
  let ran = false
  const calls = await executeToolCalls(
    [{ id: 't1', name: 'calc', arguments: '{"expression":"1+1"}' }],
    { calc: true },
    { calc: () => { ran = true; return '2' } },
    { approve: () => false },
  )
  assert.equal(ran, false)
  assert.equal(calls[0].denied, true)
  assert.equal(calls[0].error, true)
  assert.match(calls[0].result, /denied/i)
})

test('an approved tool still runs normally', async () => {
  const calls = await executeToolCalls(
    [{ id: 't2', name: 'calc', arguments: '{"expression":"2+2"}' }],
    { calc: true },
    { calc: () => '4' },
    { approve: async () => true },
  )
  assert.equal(calls[0].denied, undefined)
  assert.equal(calls[0].result, '4')
})

test('an explicit always-allow survives normalization and a default merge', () => {
  const normalized = normToolApproval({ workspace_upsert: false, memory: true, junk: 'yes', bad: 1 })
  assert.deepEqual(normalized, { workspace_upsert: false, memory: true })
  const merged = { ...DEFAULT_TOOL_APPROVAL, ...normalized }
  assert.equal(merged.workspace_upsert, false, 'Always allow is not undone by the default')
  assert.equal(merged.memory, true)
  assert.equal(needsToolApproval('standard', merged, 'workspace_upsert'), false)
  assert.equal(needsToolApproval('standard', merged, 'memory'), true)
})
