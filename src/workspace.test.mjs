import test from 'node:test'
import assert from 'node:assert/strict'

const { applyWorkspaceCall, sanitizePath, parseWorkspaceArgsPartial, truncateWorkspaceContent, groupWorkspaceVersions, countWorkspaceFiles, compactWorkspaceHistory, buildZipEntries, zipFilename, WORKSPACE_MAX_CONTENT, migrateLegacyCanvasGroups, applyUnifiedDiff, diffLines, diffStat, changedFilesBetween, sanitizeHtmlPreview, buildRunnablePreview, RUN_PREVIEW_SANDBOX, RUN_PREVIEW_CSP, previewKindFor, parseCsvPreview, fileChangeStats, WORKSPACE_TEMPLATES, templateById, pendingLiveCalls, findWritingPath, readWorkspaceRange, searchWorkspaceFiles, replaceWorkspaceFiles, workspaceTree, workspacePathMatches, unifiedDiffFor, isWorkspaceReadAction, addWorkspaceBinaryFiles, isBinaryWorkspaceFile, workspaceBytes, WORKSPACE_READ_MAX_LINES, pruneWorkspacesForPersist, mergeWorkspacesForBoot, WORKSPACE_PERSIST_MAX_FILE_CHARS } = await import('./workspace.ts')

test('workspace edits require the file to have been read in the same reply', () => {
  const uid = (() => { let n = 0; return () => `id-${++n}` })()
  const seen = new Set()
  const ctx = { msgId: 'm1', uid, now: 1, seen }
  const created = applyWorkspaceCall({}, { action: 'create', createNew: true, workspaceName: 'Demo', revisionName: 'Init', path: 'app.js', content: 'const a = 1\n' }, ctx)
  const workspaces = created.workspaces
  const workspaceId = created.result.workspaceId
  // A write in the same reply counts as knowing the file.
  assert.ok(seen.has('app.js'))
  const patch = { workspaceId, action: 'patch', revisionName: 'Edit', path: 'app.js', content: '@@\n-const a = 1\n+const a = 2\n' }
  const fresh = new Set()
  assert.throws(
    () => applyWorkspaceCall(workspaces, patch, { msgId: 'm2', uid, now: 2, seen: fresh }),
    /Read app\.js before changing it/,
  )
  assert.equal(applyWorkspaceCall(workspaces, { workspaceId, action: 'read', path: 'app.js' }, { msgId: 'm2', uid, now: 2, seen: fresh }).result.action, 'read')
  assert.equal(applyWorkspaceCall(workspaces, patch, { msgId: 'm2', uid, now: 2, seen: fresh }).result.action, 'ready')
})

test('creating over an existing file also requires a read', () => {
  const uid = (() => { let n = 0; return () => `id-${++n}` })()
  const seen = new Set()
  const first = applyWorkspaceCall({}, { action: 'create', createNew: true, workspaceName: 'Demo', revisionName: 'Init', path: 'a.txt', content: 'one' }, { msgId: 'm1', uid, seen })
  assert.throws(
    () => applyWorkspaceCall(first.workspaces, { workspaceId: first.result.workspaceId, action: 'create', revisionName: 'Replace', path: 'a.txt', content: 'two' }, { msgId: 'm2', uid, seen: new Set() }),
    /Read a\.txt before changing it/,
  )
  assert.equal(applyWorkspaceCall(first.workspaces, { workspaceId: first.result.workspaceId, action: 'create', revisionName: 'New', path: 'b.txt', content: 'two' }, { msgId: 'm2', uid, seen: new Set() }).result.action, 'ready')
})

test('sanitizePath coerces traversal and illegal input to a root basename', () => {
  assert.equal(sanitizePath('../evil.sh'), 'evil.sh')
  assert.equal(sanitizePath('a/../../evil.sh'), 'evil.sh')
  assert.equal(sanitizePath('..'), 'file.txt')
  assert.equal(sanitizePath('/etc/passwd'), 'etc/passwd')
  const weird = sanitizePath('src/my file (1).py')
  assert.match(weird, /^[\w\-./]+$/)
  assert.ok(!weird.startsWith('/'))
  assert.ok(!weird.includes('..'))
  const long = sanitizePath(`a/${'x'.repeat(300)}.py`)
  assert.ok(long.length <= 200)
  assert.match(long, /^[\w\-./]+$/)
})

test('content truncation marks oversized files', () => {
  const big = 'x'.repeat(WORKSPACE_MAX_CONTENT + 10)
  const { text, truncated } = truncateWorkspaceContent(big)
  assert.equal(truncated, true)
  assert.ok(text.startsWith('x'.repeat(WORKSPACE_MAX_CONTENT)))
  assert.match(text, /truncated/)
  assert.equal(truncateWorkspaceContent('small').truncated, false)
})

test('sanitizeHtmlPreview strips scripts, handlers and javascript urls', () => {
  const out = sanitizeHtmlPreview('<p onclick="evil()">Hi</p><script>alert(1)</script><a href="javascript:alert(2)">x</a><iframe src="e"></iframe>')
  assert.doesNotMatch(out, /script|onclick|javascript|iframe/)
  assert.match(out, /Hi/)
})

test('a write over the per-file limit is refused instead of stored truncated', async () => {
  const { applyWorkspaceCall, WORKSPACE_MAX_CONTENT, isTruncatedContent } = await import('./workspace.ts')
  let n = 0
  const uid = () => `id-${++n}`

  // Refused, not cut: a truncated file is corrupt and the model must split it.
  assert.throws(() => applyWorkspaceCall({}, {
    createNew: true, workspaceName: 'Huge', revisionName: 'Huge', action: 'create', path: 'huge.js',
    content: 'x'.repeat(WORKSPACE_MAX_CONTENT + 1),
  }, { msgId: 'm1', uid }), /per-file limit/i)

  // A file exactly at the limit is stored whole and is not marked incomplete.
  const exact = applyWorkspaceCall({}, {
    createNew: true, workspaceName: 'Exact', revisionName: 'Exact', action: 'create', path: 'exact.js',
    content: 'y'.repeat(WORKSPACE_MAX_CONTENT),
  }, { msgId: 'm2', uid })
  const exactFile = exact.workspaces[exact.result.workspaceId].revisions[0].files[0]
  assert.equal(exactFile.content.length, WORKSPACE_MAX_CONTENT)
  assert.equal(exactFile.truncated, false)
  assert.ok(!exactFile.content.includes('truncated'))

  // A file cut by an earlier version keeps its old 50,000 marker; continue
  // strips that marker and appends the missing text.
  const legacyMarker = '\n\n[truncated: content exceeded 50,000 characters]'
  assert.equal(isTruncatedContent('head\n' + legacyMarker), true)
  assert.equal(isTruncatedContent('plain text'), false)
  const legacy = {
    'ws-old': { id: 'ws-old', name: 'Old', revisions: [{ id: 'r1', name: 'Old', msgId: 'm0', createdAt: 0, files: [
      { path: 'site.js', language: 'js', content: 'head\n' + legacyMarker, truncated: true },
    ] }] },
  }
  const finished = applyWorkspaceCall(legacy, {
    workspaceId: 'ws-old', revisionName: 'Finish', action: 'continue', path: 'site.js', content: 'tail\n',
  }, { msgId: 'm3', uid })
  const done = finished.workspaces['ws-old'].revisions.at(-1).files[0]
  assert.equal(done.content, 'head\ntail\n')
  assert.equal(done.truncated, false)

  // Continuing past the limit is refused, and a patch on an incomplete file
  // points at continue/update instead of leaving the marker in the middle.
  assert.throws(() => applyWorkspaceCall(legacy, {
    workspaceId: 'ws-old', revisionName: 'Too big', action: 'continue', path: 'site.js', content: 'z'.repeat(WORKSPACE_MAX_CONTENT),
  }, { msgId: 'm4', uid }), /per-file limit/i)
  assert.throws(() => applyWorkspaceCall(legacy, {
    workspaceId: 'ws-old', revisionName: 'Patch', action: 'patch', path: 'site.js', content: '@@ -1,1 +1,1 @@\n-head\n+HEAD\n',
  }, { msgId: 'm4', uid }), /incomplete/i)
})

test('applyUnifiedDiff applies the user-reported apply_patch block with bare @@ hunks', () => {
  const base = [
    'let saved = readProgress();',
    '  function readProgress() {',
    '    return {',
    '        badges: Array.isArray(parsed.badges) ? parsed.badges.filter(id => BADGES.some(b => b.id === id)) : []',
    '    };',
    '  }',
    '  function renderStats() {',
    '    const count = saved.bestDigits;',
    '  }',
    '  function updateTimer() {',
    "    if (startedAt === null) { startedAt = performance.now(); if (mode === 'trial') timer = setInterval(updateTimer, 100); }",
    '  }',
    "  els['digit-input'].addEventListener('keydown', event => { if (event.key === 'Enter') checkAnswer(); });",
  ].join('\n') + '\n'
  const diff = [
    '@@',
    '-        badges: Array.isArray(parsed.badges) ? parsed.badges.filter(id => BADGES.some(b => b.id === id)) : []',
    '+        badges: Array.isArray(parsed.badges) ? parsed.badges.filter(id => BADGES.some(b => b.id === id)) : [],',
    '+        streak: 0',
    '@@',
    '   function renderStats() {',
    '+    saved.streak = currentStreak();',
    '@@',
    '   }',
    '+  function currentStreak() {',
    '+    const days = new Set(saved.practiceDays);',
    '+    let cursor = new Date(`${today()}T12:00:00`);',
    '+    if (!days.has(today())) cursor.setDate(cursor.getDate() - 1);',
    '+    let streak = 0;',
    '+    while (true) {',
    "+      const key = `${cursor.getFullYear()}-${String(cursor.getMonth()+1).padStart(2,'0')}-${String(cursor.getDate()).padStart(2,'0')}`;",
    '+      if (!days.has(key)) return streak;',
    '+      streak++;',
    '+      cursor.setDate(cursor.getDate() - 1);',
    '+    }',
    '+  }',
    '@@',
    "-    if (startedAt === null) { startedAt = performance.now(); if (mode === 'trial') timer = setInterval(updateTimer, 100); }",
    '+    if (startedAt === null) startedAt = performance.now();',
    '@@',
    "   els['digit-input'].addEventListener('keydown', event => { if (event.key === 'Enter') checkAnswer(); });",
    "+  els['digit-input'].addEventListener('input', () => {",
    "+    if (mode === 'trial' && active && startedAt === null && cleanInput(els['digit-input'].value)) {",
    '+      startedAt = performance.now();',
    '+      timer = setInterval(updateTimer, 100);',
    "+      els['input-feedback'].textContent = 'Timer running: 0.0 seconds';",
    "+      els['input-feedback'].className = '';",
    '+    }',
    '+  });',
    '*** End Patch',
  ].join('\n')
  const r = applyUnifiedDiff(base, diff)
  assert.equal(r.applied, true)
  assert.match(r.text, /streak: 0/)
  assert.match(r.text, /saved\.streak = currentStreak\(\);/)
  assert.ok(r.text.indexOf('function currentStreak') > r.text.indexOf('function renderStats'))
  assert.ok(r.text.indexOf('function currentStreak') < r.text.indexOf('function updateTimer'))
  assert.match(r.text, /if \(startedAt === null\) startedAt = performance\.now\(\);/)
  assert.ok(!r.text.includes("if (startedAt === null) { startedAt = performance.now(); if (mode === 'trial')"))
  assert.match(r.text, /addEventListener\('keydown'[^\n]*\n {2}els\['digit-input'\]\.addEventListener\('input'/)
})

test('applyUnifiedDiff warns when a hunk is ambiguous', () => {
  const r = applyUnifiedDiff('x\ny\nx\ny\n', '@@\n-x\n+X\n')
  assert.equal(r.applied, true)
  assert.equal(r.text, 'X\ny\nx\ny\n')
  assert.ok(r.warnings?.some((w) => /2 places/.test(w)))
})

test('applyUnifiedDiff refuses a patch that changes more than one file', () => {
  const r = applyUnifiedDiff('a\n', '*** Begin Patch\n*** Update File: a.js\n@@\n-a\n+b\n*** Update File: b.js\n@@\n-c\n+d\n*** End Patch')
  assert.equal(r.applied, false)
  assert.match(r.error ?? '', /more than one file/)
})

test('applyWorkspaceCall read returns current content without adding a revision', async () => {
  const { applyWorkspaceCall } = await import('./workspace.ts')
  let n = 0
  const uid = () => `id-${++n}`
  const first = applyWorkspaceCall({}, {
    createNew: true, workspaceName: 'W', revisionName: 'Start',
    action: 'create', path: 'a.txt', language: 'text', content: 'one\ntwo\n',
  }, { msgId: 'm1', uid })
  const read = applyWorkspaceCall(first.workspaces, {
    workspaceId: first.result.workspaceId, revisionName: 'Read', action: 'read', path: 'a.txt',
  }, { msgId: 'm2', uid })
  assert.equal(read.result.action, 'read')
  assert.equal(read.result.content, 'one\ntwo\n')
  assert.equal(read.result.lines, 3)
  assert.equal(read.workspaces[first.result.workspaceId].revisions.length, 1)
  assert.equal(read.selectedRevisionId, first.selectedRevisionId)
  assert.throws(() => applyWorkspaceCall(first.workspaces, {
    workspaceId: first.result.workspaceId, revisionName: 'Read', action: 'read', path: 'missing.txt',
  }, { msgId: 'm2', uid }), /not found for read/)
  assert.throws(() => applyWorkspaceCall({}, {
    revisionName: 'Read', action: 'read', path: 'a.txt',
  }, { msgId: 'm2', uid }), /needs an existing workspaceId/)
})

test('compactWorkspaceHistory elides obsolete file bodies from the wire copy', () => {
  const oldBody = `const x = 1\n${'// filler\n'.repeat(200)}`
  const newBody = `const x = 2\n${'// filler\n'.repeat(200)}`
  const patch = '@@\n-const x = 1\n+const x = 2'
  const rounds = [
    { text: '', calls: [
      { id: 'c1', name: 'workspace_upsert', arguments: JSON.stringify({ action: 'create', workspaceId: 'ws', revisionName: 'Create', path: 'app.js', content: oldBody }), result: JSON.stringify({ workspaceId: 'ws', path: 'app.js', action: 'ready', files: ['app.js'], fileCount: 1 }) },
      { id: 'c2', name: 'workspace_upsert', arguments: JSON.stringify({ action: 'patch', workspaceId: 'ws', revisionName: 'Patch', path: 'app.js', content: patch }), result: JSON.stringify({ workspaceId: 'ws', path: 'app.js', action: 'ready', files: ['app.js'], fileCount: 1 }) },
    ] },
    { text: '', calls: [
      { id: 'c3', name: 'workspace_upsert', arguments: JSON.stringify({ action: 'update', workspaceId: 'ws', revisionName: 'Update', path: 'app.js', content: newBody }), result: JSON.stringify({ workspaceId: 'ws', path: 'app.js', action: 'ready', files: ['app.js'], fileCount: 1 }) },
    ] },
  ]
  const msgs = [{ id: 'm', r: 'assistant', toolRounds: rounds }]
  const out = compactWorkspaceHistory(msgs)
  const first = JSON.parse(out[0].toolRounds[0].calls[0].arguments)
  assert.match(first.content, /earlier version omitted/)
  assert.equal(JSON.parse(out[0].toolRounds[0].calls[1].arguments).content, patch)
  assert.equal(JSON.parse(out[0].toolRounds[1].calls[0].arguments).content, newBody)
  const firstResult = JSON.parse(out[0].toolRounds[0].calls[0].result)
  assert.equal(firstResult.files, undefined)
  assert.match(firstResult.filesNote, /omitted/)
  assert.deepEqual(JSON.parse(out[0].toolRounds[1].calls[0].result).files, ['app.js'])
  // The stored history is untouched; only the request copy is compacted.
  assert.equal(JSON.parse(rounds[0].calls[0].arguments).content, oldBody)
  assert.deepEqual(JSON.parse(rounds[0].calls[0].result).files, ['app.js'])
})

test('compactWorkspaceHistory keeps only the newest read of a file', () => {
  const read = (id, result) => ({ id, name: 'workspace_upsert', arguments: JSON.stringify({ action: 'read', workspaceId: 'ws', revisionName: id, path: 'app.js' }), result: JSON.stringify({ workspaceId: 'ws', path: 'app.js', action: 'read', files: ['app.js'], content: result }) })
  const rounds = [{ text: '', calls: [read('r1', 'old body'), read('r2', 'new body')] }]
  const out = compactWorkspaceHistory([{ id: 'm', r: 'assistant', toolRounds: rounds }])
  const first = JSON.parse(out[0].toolRounds[0].calls[0].result)
  const second = JSON.parse(out[0].toolRounds[0].calls[1].result)
  assert.equal(first.content, undefined)
  assert.match(first.contentNote, /earlier read omitted/)
  assert.equal(second.content, 'new body')
  // The stored history keeps both full reads.
  assert.equal(JSON.parse(rounds[0].calls[0].result).content, 'old body')
})

test('compactWorkspaceHistory elides a read once the file is written again', () => {
  const body = '// next\n'.repeat(100)
  const call = (id, args, result) => ({ id, name: 'workspace_upsert', arguments: JSON.stringify({ revisionName: id, ...args }), result: JSON.stringify(result) })
  const rounds = [{ text: '', calls: [
    call('r1', { action: 'read', workspaceId: 'ws', path: 'app.js' }, { workspaceId: 'ws', path: 'app.js', action: 'read', files: ['app.js'], content: 'old body' }),
    call('u1', { action: 'update', workspaceId: 'ws', path: 'app.js', content: body }, { workspaceId: 'ws', path: 'app.js', action: 'ready', files: ['app.js'] }),
  ] }]
  const out = compactWorkspaceHistory([{ id: 'm', r: 'assistant', toolRounds: rounds }])
  const read = JSON.parse(out[0].toolRounds[0].calls[0].result)
  assert.equal(read.content, undefined)
  assert.match(read.contentNote, /changed after this read/)
  assert.equal(JSON.parse(out[0].toolRounds[0].calls[1].arguments).content, body)
})

test('applyUnifiedDiff refuses an unanchored insertion instead of appending it', () => {
  const r = applyUnifiedDiff('a\nb\n', '@@\n+orphan\n')
  assert.equal(r.applied, false)
  assert.match(r.error ?? '', /nothing to place them after/)
})

test('workspace update without content is rejected instead of blanking the file', async () => {
  const { applyWorkspaceCall } = await import('./workspace.ts')
  const uid = (() => { let n = 0; return () => `id${++n}` })()
  const first = applyWorkspaceCall({}, { action: 'create', path: 'a.txt', content: 'hello', revisionName: 'r1', createNew: true, workspaceName: 'W' }, { msgId: 'm1', uid })
  assert.throws(() => applyWorkspaceCall(first.workspaces, { action: 'update', path: 'a.txt', revisionName: 'r2', workspaceId: first.result.workspaceId }, { msgId: 'm2', uid }), /Missing content/)
})

/* ---- Inspection actions: ranged reads, grep, tree, diff, move ---------- */

const ids = () => { let n = 0; return () => `id${++n}` }

test('a binary workspace file refuses a text read instead of returning nothing', () => {
  const made = addWorkspaceBinaryFiles({}, { workspaceName: 'Files', msgId: 'm1', files: [{ path: 'scan.pdf', blobId: 'b1', mime: 'application/pdf' }] }, { uid: ids() })
  assert.throws(
    () => applyWorkspaceCall(made.workspaces, { workspaceId: made.workspaceId, action: 'read', path: 'scan.pdf' }, { msgId: 'm1', uid: ids() }),
    /binary file/,
  )
})

/* ---- Runnable preview and cross-file replace ---- */

test('buildRunnablePreview inlines local scripts and styles, blocks network and reports errors', () => {
  const files = [
    { path: 'site/index.html', content: '<!doctype html><html><head><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="../shared.css"><link rel="stylesheet" href="https://cdn.invalid/x.css"><meta http-equiv="Content-Security-Policy" content="script-src \'none\'"></head><body><h1>Hi</h1><script src="app.js"></script><script src="https://cdn.invalid/x.js"></script><script src="missing.js"></script></body></html>' },
    { path: 'site/style.css', content: 'body{color:red}/* </style> */' },
    { path: 'site/app.js', content: 'console.error("boom"); const s = "</script>";' },
    { path: 'shared.css', content: 'h1{font-size:2rem}' },
  ]
  const out = buildRunnablePreview('site/index.html', files)
  assert.equal(RUN_PREVIEW_SANDBOX, 'allow-scripts')
  assert.doesNotMatch(RUN_PREVIEW_SANDBOX, /allow-same-origin/)
  assert.match(RUN_PREVIEW_CSP, /connect-src 'none'/)
  assert.match(out.document, /Content-Security-Policy" content="default-src 'none'/)
  assert.match(out.document, /<style>body\{color:red\}/)
  assert.match(out.document, /<style>h1\{font-size:2rem\}/)
  assert.ok(out.document.includes('<script>console.error("boom")'))
  assert.ok(!out.document.includes('</script>";'))
  assert.ok(!out.document.includes('cdn.invalid/x.css'))
  assert.ok(!out.document.includes('cdn.invalid/x.js'))
  assert.ok(out.document.indexOf('byok-workspace-run') < out.document.indexOf('console.error("boom")'))
  assert.deepEqual(out.inlined.sort(), ['shared.css', 'site/app.js', 'site/style.css'])
  assert.deepEqual(out.missing, ['site/missing.js'])
  assert.match(out.document, /unhandledrejection/)
  assert.ok(!/<link\b/i.test(out.document))
  assert.ok(!/http-equiv="Content-Security-Policy" content="script-src/.test(out.document))
})

test('buildRunnablePreview wraps a fragment and resolves root-relative assets safely', () => {
  const files = [
    { path: 'page.html', content: '<p>Hi</p><script src="/js/app.js"></script>' },
    { path: 'js/app.js', content: 'document.title = "ok"' },
  ]
  const out = buildRunnablePreview('page.html', files)
  assert.match(out.document, /^<!doctype html><html><head>/)
  assert.match(out.document, /<body><p>Hi<\/p><script>document\.title = "ok"<\/script><\/body>/)
  assert.deepEqual(out.inlined, ['js/app.js'])
  assert.deepEqual(out.missing, [])
})

test('replaceWorkspaceFiles replaces literally, supports regex captures and refuses runaway queries', () => {
  const files = [
    { path: 'src/a.js', content: 'const foo = 1\nconst food = 2\n' },
    { path: 'src/b.js', content: 'foo(); foo();' },
    { path: 'img/pic.png', content: '', blobId: 'blob-1' },
    { path: 'readme.md', content: 'foo' },
  ]
  const lit = replaceWorkspaceFiles(files, 'foo', 'bar')
  assert.equal(lit.fileCount, 3)
  assert.equal(lit.totalReplacements, 5)
  assert.equal(lit.files.find((f) => f.path === 'src/a.js').content, 'const bar = 1\nconst bard = 2\n')
  assert.equal(lit.files.find((f) => f.path === 'src/b.js').content, 'bar(); bar();')
  // Literal replacement does not interpret $& or $1.
  const literalCash = replaceWorkspaceFiles(files, 'foo', '$&-$1')
  assert.equal(literalCash.files.find((f) => f.path === 'readme.md').content, '$&-$1')
  // Scoped by path.
  const scoped = replaceWorkspaceFiles(files, 'foo', 'x', { path: 'src' })
  assert.deepEqual(scoped.files.map((f) => f.path).sort(), ['src/a.js', 'src/b.js'])
  // Bare | means OR, like search.
  const or = replaceWorkspaceFiles([{ path: 'x.txt', content: 'cat dog' }], 'cat|dog', 'pet')
  assert.equal(or.totalReplacements, 2)
  assert.equal(or.files[0].content, 'pet pet')
  // Regex captures work in regex mode.
  const re = replaceWorkspaceFiles([{ path: 'n.txt', content: 'v1.2 and v3.4' }], 'v(\\d)\\.(\\d)', 'v$1-$2', { regex: true })
  assert.equal(re.files[0].content, 'v1-2 and v3-4')
  // Case-insensitive by default, exact when asked.
  const ci = replaceWorkspaceFiles([{ path: 'n.txt', content: 'Foo foo' }], 'foo', 'x')
  assert.equal(ci.totalReplacements, 2)
  const cs = replaceWorkspaceFiles([{ path: 'n.txt', content: 'Foo foo' }], 'foo', 'x', { caseSensitive: true })
  assert.equal(cs.totalReplacements, 1)
  // Runaway caps refuse instead of rewriting everything.
  assert.throws(() => replaceWorkspaceFiles(files, 'foo', 'x', { maxReplacements: 2 }), /limit/)
  assert.throws(() => replaceWorkspaceFiles(files, 'foo', 'x', { maxFiles: 1 }), /more than 1 files/)
  assert.throws(() => replaceWorkspaceFiles(files, '', 'x'), /needs a query/)
  assert.throws(() => replaceWorkspaceFiles(files, '(a+)+', 'x', { regex: true }), /nests a quantifier/)
})

test('persisted workspace shaping keeps the newest revisions and caps huge file bodies', () => {
  const big = 'x'.repeat(25_000)
  const input = { w: { id: 'w', name: 'App', revisions: [
    { id: 'r1', name: 'one', msgId: 'm1', files: [{ path: 'a.js', language: 'js', content: 'a' }], createdAt: 1 },
    { id: 'r2', name: 'two', msgId: 'm2', files: [{ path: 'a.js', language: 'js', content: 'b' }], createdAt: 2 },
    { id: 'r3', name: 'three', msgId: 'm3', files: [{ path: 'b.js', language: 'js', content: big }], createdAt: 3 },
  ] } }
  const out = pruneWorkspacesForPersist(input)
  assert.deepEqual(out.w.revisions.map((r) => r.id), ['r2', 'r3'])
  const capped = out.w.revisions[1].files[0]
  assert.equal(capped.truncated, true)
  assert.ok(capped.content.startsWith('x'.repeat(WORKSPACE_PERSIST_MAX_FILE_CHARS)))
  assert.match(capped.content, /compacted/)
  assert.equal(input.w.revisions.length, 3, 'input history is not mutated')
  assert.equal(input.w.revisions[2].files[0].content.length, 25_000, 'input content is not mutated')
})

test('boot workspace merge restores durable history while keeping a newer local revision and name', () => {
  const local = { w: { id: 'w', name: 'Renamed', revisions: [
    { id: 'r2', name: 'two', msgId: 'm2', files: [{ path: 'a.js', language: 'js', content: 'short local' }], createdAt: 2 },
    { id: 'r3', name: 'three', msgId: 'm3', files: [{ path: 'a.js', language: 'js', content: 'newer local edit' }], createdAt: 4 },
  ] } }
  const durable = { w: { id: 'w', name: 'Old', revisions: [
    { id: 'r1', name: 'one', msgId: 'm1', files: [{ path: 'a.js', language: 'js', content: 'old history' }], createdAt: 1 },
    { id: 'r2', name: 'two', msgId: 'm2', files: [{ path: 'a.js', language: 'js', content: 'full durable body' }], createdAt: 2 },
    { id: 'r3', name: 'three', msgId: 'm3', files: [{ path: 'a.js', language: 'js', content: 'old durable r3' }], createdAt: 3 },
  ] } }
  const out = mergeWorkspacesForBoot(local, durable)
  assert.deepEqual(out.w.revisions.map((r) => r.id), ['r1', 'r2', 'r3'])
  assert.equal(out.w.name, 'Renamed')
  assert.equal(out.w.revisions[1].files[0].content, 'full durable body')
  assert.equal(out.w.revisions[2].files[0].content, 'newer local edit')
})

test('boot workspace merge prefers the durable body when the same revision was pruned locally', () => {
  const local = { w: { id: 'w', name: 'App', revisions: [{ id: 'r1', name: 'one', msgId: 'm1', files: [{ path: 'a.js', language: 'js', content: 'short' }], createdAt: 1 }] } }
  const durable = { w: { id: 'w', name: 'App', revisions: [{ id: 'r1', name: 'one', msgId: 'm1', files: [{ path: 'a.js', language: 'js', content: 'FULL BODY' }], createdAt: 1 }] } }
  const out = mergeWorkspacesForBoot(local, durable)
  assert.equal(out.w.revisions[0].files[0].content, 'FULL BODY')
})
