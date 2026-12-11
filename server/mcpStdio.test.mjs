import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { childEnv, safeCwd, stdioServerSpec } = await import('./mcpStdio.mjs')

test('a local server never inherits the host secrets', () => {
  const env = childEnv({ MY_KEY: 'typed' }, { PATH: '/usr/bin', HOME: '/home/u', DATABASE_URL: 'postgres://secret', OPENAI_API_KEY: 'sk-1' })
  assert.equal(env.PATH, '/usr/bin')
  assert.equal(env.HOME, '/home/u')
  assert.equal(env.MY_KEY, 'typed')
  assert.equal(env.DATABASE_URL, undefined)
  assert.equal(env.OPENAI_API_KEY, undefined)
})

test('working-directory validation refuses bad folders and accepts a real one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'byok-mcp-'))
  const file = join(dir, 'server.mjs')
  writeFileSync(file, '//')
  for (const [cwd, pattern] of [
    ['project', /absolute/],
    ['/home/you/project/../../etc', /\.\./],
    [join(tmpdir(), 'byok-does-not-exist-xyz'), /does not exist/],
    ['/', /filesystem root/],
    [file, /not a folder/],
  ]) assert.match(safeCwd(cwd).error, pattern, cwd)
  assert.equal(safeCwd(dir).cwd, dir)
})

test('the server spec carries the resolved folder and refuses a bad one instead of spawning', () => {
  const dir = mkdtempSync(join(tmpdir(), 'byok-mcp-spec-'))
  const spec = stdioServerSpec({ command: 'node', args: ['server.js'], env: { TOKEN: 'x' }, cwd: dir })
  assert.equal(spec.error, undefined)
  assert.equal(spec.server.cwd, dir)
  assert.deepEqual(spec.server.env, { TOKEN: 'x' })
  assert.match(stdioServerSpec({ command: 'node', cwd: '/etc/../..' }).error, /\.\./)
})
