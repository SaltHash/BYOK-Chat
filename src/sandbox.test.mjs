import test from 'node:test'
import assert from 'node:assert/strict'

const {
  BLANK_SANDBOX, normSandbox, sandboxConfigured, availableCodeLanguages, codeRunNote,
  e2bCreateRequest, e2bExecuteRequest, e2bDeleteRequest, pistonRequest, judge0Request, customRequest,
  parseE2bRun, parseE2bStream, parseE2bResponse, parsePistonRun, parseJudge0Run, parseCustomRun,
  safeSandboxName, safeSandboxPath, base64ToBytes, bytesToBase64, mimeOfFileName, checkSandboxFiles,
  parseCustomFiles, e2bUploadRequest, e2bDownloadRequest, fileRefsFrom, fileRefsFromRounds,
} = await import('./sandbox.ts')

const body = (req) => JSON.parse(String(req.init.body))
const headers = (req) => req.init.headers

test('capped fields cannot be smuggled into a request', () => {
  const s = normSandbox({
    provider: 'e2b',
    e2b: { apiKey: 'k'.repeat(900), base: 'javascript:alert(1)', ttlSec: 999999, template: '' },
    judge0: { pythonId: -4, javascriptId: 999 },
    custom: { base: 'file:///etc/passwd' },
  })
  assert.equal(s.e2b.apiKey.length, 500)
  assert.equal(s.e2b.base, 'https://api.e2b.app')
  assert.equal(s.e2b.ttlSec, 3600)
  assert.equal(s.e2b.template, 'code-interpreter-v1')
  assert.equal(s.judge0.pythonId, 1)
  assert.equal(s.judge0.javascriptId, 200)
  assert.equal(s.custom.base, '')
})

test('a remote provider needs its key or endpoint before it counts as ready', () => {
  assert.equal(sandboxConfigured(normSandbox({ provider: 'local' })), true)
  assert.equal(sandboxConfigured(normSandbox({ provider: 'e2b' })), false)
  assert.equal(sandboxConfigured(normSandbox({ provider: 'e2b', e2b: { apiKey: 'k' } })), true)
  assert.equal(availableCodeLanguages({ python: false, sandbox: { provider: 'e2b' } }).length, 0)
  assert.deepEqual(availableCodeLanguages({ python: false, sandbox: { provider: 'e2b', e2b: { apiKey: 'k' } } }), ['javascript', 'python'])
})

test('sandbox file names and paths cannot escape the working directory', () => {
  assert.equal(safeSandboxName('/tmp/../etc/passwd'), 'passwd')
  assert.equal(safeSandboxName('Q3 report.pdf'), 'Q3_report.pdf')
  assert.equal(safeSandboxName(''), 'file')
  assert.equal(safeSandboxPath('out/report.pdf'), 'out/report.pdf')
  assert.equal(safeSandboxPath('/report.pdf'), 'report.pdf')
  assert.throws(() => safeSandboxPath('../secret.pdf'), /relative file path/)
  assert.throws(() => safeSandboxPath(''), /relative file path/)
  assert.equal(mimeOfFileName('a.PDF'), 'application/pdf')
  assert.equal(mimeOfFileName('a.unknown'), 'application/octet-stream')
})

test('base64 files round-trip and are refused when oversized or duplicated', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 255])
  assert.deepEqual(base64ToBytes(bytesToBase64(bytes)), bytes)
  assert.throws(() => base64ToBytes('not base64!'), /not valid base64/)
  assert.throws(() => checkSandboxFiles(Array.from({ length: 9 }, (_, i) => ({ name: `f${i}.pdf`, b64: 'AA==' }))), /at most 8/)
  assert.throws(() => checkSandboxFiles([{ name: 'a/x.pdf', b64: 'AA==' }, { name: 'b/x.pdf', b64: 'AA==' }]), /both be named x.pdf/)
  assert.doesNotThrow(() => checkSandboxFiles([{ name: 'a.pdf', b64: 'AA==' }]))
})

test('a sandbox result names generated files for the reply', () => {
  assert.deepEqual(fileRefsFrom('made it [file:file-abC_1] and [file:file-abC_1] [file:bad]'), ['file-abC_1'])
  const rounds = [{ calls: [{ result: '[file:file-1]' }, { result: 'nothing' }] }, { calls: [{ result: '[file:file-2] [file:file-1]' }] }]
  assert.deepEqual(fileRefsFromRounds(rounds), ['file-1', 'file-2'])
  assert.deepEqual(fileRefsFromRounds(undefined), [])
})

test('E2B creates, executes and deletes with the documented shapes', () => {
  const p = normSandbox({ provider: 'e2b', e2b: { apiKey: 'secret', ttlSec: 60, internet: false } })
  const create = e2bCreateRequest(p.e2b)
  assert.equal(create.url, 'https://api.e2b.app/sandboxes')
  assert.equal(headers(create)['x-api-key'], 'secret')
  assert.deepEqual(body(create), {
    templateID: 'code-interpreter-v1',
    timeout: 60,
    secure: true,
    allow_internet_access: false,
    metadata: { source: 'byok-chat' },
  })

  const exec = e2bExecuteRequest(p.e2b, { id: 'sbx_1', token: 'tok', trafficToken: 'traffic' }, 'python', 'print(1)')
  assert.equal(exec.url, 'https://sandbox.e2b.app/execute')
  assert.equal(headers(exec)['E2b-Sandbox-Id'], 'sbx_1')
  assert.equal(headers(exec)['E2b-Sandbox-Port'], '49999')
  assert.equal(headers(exec)['X-Access-Token'], 'tok')
  assert.equal(headers(exec)['e2b-traffic-access-token'], 'traffic')
  assert.deepEqual(body(exec), { code: 'print(1)', language: 'python' })

  // A response that only carries one token must not send an empty header.
  const bare = e2bExecuteRequest(p.e2b, { id: 'sbx_2' }, 'python', 'print(1)')
  assert.equal(headers(bare)['X-Access-Token'], undefined)
  assert.equal(headers(bare)['e2b-traffic-access-token'], undefined)

  const del = e2bDeleteRequest(p.e2b, 'sbx_1')
  assert.equal(del.url, 'https://api.e2b.app/sandboxes/sbx_1')
  assert.equal(del.init.method, 'DELETE')
})

test('Piston sends one file and no key header when the key is empty', () => {
  const s = normSandbox({ provider: 'piston' })
  const req = pistonRequest(s.piston, 'javascript', 'console.log(1)', 4000)
  assert.equal(req.url, 'https://emkc.org/api/v2/piston/execute')
  assert.equal(headers(req).authorization, undefined)
  const sent = body(req)
  assert.equal(sent.language, 'javascript')
  assert.equal(sent.files[0].name, 'main.js')
  assert.equal(sent.run_timeout, 4000)
})

test('Judge0 keeps configurable ids and the chosen key header', () => {
  const s = normSandbox({ provider: 'judge0', judge0: { key: 'k', keyHeader: 'x-rapidapi-key', rapidApiHost: 'judge0-ce.p.rapidapi.com', pythonId: 71 } })
  const req = judge0Request(s.judge0, 'python', 'print(2)', 3000)
  assert.match(req.url, /\/submissions\?base64_encoded=false&wait=true$/)
  assert.equal(headers(req)['x-rapidapi-key'], 'k')
  assert.equal(headers(req)['x-rapidapi-host'], 'judge0-ce.p.rapidapi.com')
  assert.equal(body(req).language_id, 71)
})

test('a custom runner gets a bearer key only when one is set', () => {
  const s = normSandbox({ provider: 'custom', custom: { base: 'https://runner.test/run' } })
  const req = customRequest(s.custom, 'python', 'print(3)', 2000)
  assert.equal(req.url, 'https://runner.test/run')
  assert.equal(headers(req).authorization, undefined)
  assert.equal(body(req).language, 'python')
})


test('one result shape per provider', () => {
  assert.equal(parseE2bRun({ logs: { stdout: ['42\n'] }, results: [{ text: '42' }], error: null }).value, '42')
  assert.equal(parseE2bRun({ logs: { stdout: [], stderr: ['boom'] }, results: [], error: { name: 'NameError', value: 'bad' } }).ok, false)
  assert.equal(parsePistonRun({ run: { stdout: 'hi\n', stderr: '', code: 0 } }).ok, true)
  assert.equal(parsePistonRun({ run: { stdout: '', stderr: 'Traceback', code: 1 } }).ok, false)
  assert.equal(parseJudge0Run({ stdout: '2\n', stderr: '', status: { id: 3, description: 'Accepted' } }).ok, true)
  assert.equal(parseJudge0Run({ status: { id: 6, description: 'Compilation Error' }, compile_output: 'x' }).ok, false)
})
