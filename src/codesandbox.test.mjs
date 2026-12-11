import test from 'node:test'
import assert from 'node:assert/strict'

const { BLANK_CODE_RUN, CODE_MAX_CHARS, formatCodeResult, runCode, runCodeWithSandbox } = await import('./codesandbox.ts')

test('the JavaScript sandbox refuses files instead of silently dropping them', async () => {
  const prefs = { ...BLANK_CODE_RUN, on: true }
  await assert.rejects(
    () => runCodeWithSandbox('javascript', 'return 1', prefs, { files: [{ name: 'a.pdf', b64: 'AA==' }] }),
    /JavaScript sandbox has no filesystem/,
  )
  await assert.rejects(
    () => runCodeWithSandbox('javascript', 'return 1', prefs, { outputs: ['report.pdf'] }),
    /JavaScript sandbox has no filesystem/,
  )
})

test('runCode rejects configuration errors before starting a worker', async () => {
  const prefs = { ...BLANK_CODE_RUN, on: true }
  await assert.rejects(() => runCode('ruby', 'puts 1', prefs), /Unsupported language/)
  await assert.rejects(() => runCode('javascript', '   ', prefs), /Provide code/)
  await assert.rejects(() => runCode('javascript', 'x'.repeat(CODE_MAX_CHARS + 1), prefs), /too long/)
  await assert.rejects(
    () => runCode('python', 'print(1)', { ...prefs, python: false }),
    /Python is disabled/,
  )
})

test('result text carries stdout, errors, timeouts and returned files', () => {
  const base = { ok: true, logs: 'hello\n', value: '42', ms: 12, truncated: false }
  const text = formatCodeResult('javascript', base)
  assert.match(text, /^JavaScript · 12ms/)
  assert.match(text, /stdout:\nhello/)
  assert.match(text, /result: 42/)
  assert.match(formatCodeResult('python', { ...base, ok: false, error: 'NameError: x', logs: 'partial' }), /error: NameError: x/)
  assert.match(formatCodeResult('javascript', { ...base, ok: false, logs: '', value: null, timedOut: true, ms: 5000 }), /infinite loop/)
  assert.match(formatCodeResult('python', { ...base, files: [{ name: 'merged.pdf', b64: 'AA==', mime: 'application/pdf' }] }), /files returned to the user: merged\.pdf/)
})
