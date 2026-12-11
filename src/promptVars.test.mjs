import test from 'node:test'
import assert from 'node:assert/strict'

const { promptVarValues, applyPromptVars } = await import('./promptVars.ts')
const NOW = new Date('2026-10-21T14:03:11Z')

test('known placeholders resolve in UTC; unknown and odd input are left alone', () => {
  const v = promptVarValues(NOW)
  assert.equal(v.date, '2026-10-21'); assert.equal(v.time, '14:03:11 UTC')
  assert.equal(v.datetime, '2026-10-21 14:03:11 UTC'); assert.equal(v.weekday, 'Wednesday')
  assert.equal(v.iso, '2026-10-21T14:03:11Z')
  // 23:30 UTC is already the next day in CET/CEST: values must not drift local.
  assert.equal(promptVarValues(new Date('2026-10-21T23:30:00Z')).date, '2026-10-21')

  assert.equal(applyPromptVars('Today is {date}.', NOW), 'Today is 2026-10-21.')
  for (const untouched of ['{unknown}', '{"json": true}', '{{input}}', '{{date}}', 'no variables here', ''])
    assert.equal(applyPromptVars(untouched, NOW), untouched)
  for (const odd of [undefined, null, 42]) assert.equal(applyPromptVars(odd, NOW), '')
})
