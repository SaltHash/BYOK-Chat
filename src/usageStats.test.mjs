import test from 'node:test'
import assert from 'node:assert/strict'

const {
  statsRange, inRange, attemptContexts, buildUsageRecords, buildUsageRecordsFrom,
  recordsInRange, tokensOf, summarize, aggregateModels, sortModels, findModel,
  modelKey, chartBuckets, bucketUnitFor, bucketStart, nextBucket, chartSpan,
  seriesTotals, chartMax, buildToolUsageRecords, aggregateTools, sortTools, allToolRounds,
  rangeLabel, money, moneyExact, compactTokens, costPerMillion,
  percentOf, sharePct, USAGE_PERIODS,
  usageRowsFromChats, usageTitlesFromChats, usageRowOf, appendUsageRows,
  collectUsageRows, buildRecordsFromRows, buildUsageRecordsFromHistory,
  normUsageRows, normUsageTitles, MAX_USAGE_ROWS,
  usageKindOf, purposeTotals, filterByPurpose,
} = await import('./usageStats.ts')
const { attemptCost, allAttemptLogs, allAttemptAts, SESSION_START } = await import('./usage.ts')

const HOUR = 3_600_000
const DAY = 24 * HOUR

const eps = [
  {
    id: 'e1', name: 'Alpha', on: true, url: 'https://a', model: 'm1',
    models: ['m1', 'shared', 'cheap'],
    modelNames: { m1: 'Alpha One' },
    prices: {
      m1: { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 2.5 },
      shared: { input: 1, output: 2 },
      cheap: { input: 1, output: 1 },
    },
  },
  { id: 'e2', name: 'Beta', on: true, url: 'https://b', model: 'm1', models: ['m1', 'shared'] },
]

const at = (h) => new Date(2026, 0, 5, 12, 0, 0).getTime() + h * HOUR

const attempt = (over = {}) => ({ n: 'Alpha', m: 'm1', tin: 100, tout: 20, at: at(0), ...over })

const chat = (msgs) => ({ id: 'c1', title: 'First chat', msgs })

test('token counts from a title or recall helper bill to the endpoint that ran them', () => {
  // The auto-title and memory-recall calls log under their own suffix. Stats
  // must keep pricing them against the endpoint the user configured instead of
  // filing them under "Unknown endpoint".
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), tin: 400, tout: 10 }),
      attempt({ at: at(0), n: 'Alpha (title)', m: 'm1', tin: 800, tout: 24 }),
      attempt({ at: at(0), n: 'Alpha (recall)', m: 'm1', tin: 200, tout: 5 }),
      // A transient retry logs the same endpoint with the suffix and no usage.
      attempt({ at: at(0), n: 'Alpha (retry)', m: 'm1', tin: undefined, tout: undefined }),
    ] },
  ])], eps)
  assert.deepEqual(records.map((r) => r.endpointName), ['Alpha', 'Alpha', 'Alpha', 'Alpha'])
  for (const r of records) {
    assert.equal(r.endpointId, 'e1', 'a helper still resolves to its endpoint')
    assert.equal(r.modelLabel, 'Alpha One')
    assert.notEqual(r.cost, null, 'priced from the endpoint table, not left unknown')
  }
  assert.deepEqual(records.map((r) => r.kind), ['chat', 'helper', 'helper', 'helper'])
  assert.deepEqual(records.map((r) => r.helperLabel), [undefined, 'Title generation', 'Memory recall', 'Retry'])
})

test('records fall back to the owning message timestamp', () => {
  const chats = [chat([
    { id: 'a1', r: 'assistant', at: at(3), log: [{ n: 'Alpha', m: 'm1', tin: 10, tout: 1 }] },
    { id: 'u1', r: 'user', at: at(4), t: 'hi' },
  ])]
  const records = buildUsageRecords(chats, eps)
  assert.equal(records.length, 1)
  assert.equal(records[0].at, at(3))
  assert.equal(records[0].chatId, 'c1')
  assert.equal(records[0].chatTitle, 'First chat')
  assert.equal(records[0].messageId, 'a1')

  const logs = allAttemptLogs(chats), ats = allAttemptAts(chats)
  const viaNarrow = buildUsageRecordsFrom(logs, ats, attemptContexts(chats), eps)
  assert.deepEqual(viaNarrow, records)
})

test('tokens count cached input exactly once and clamp bad values', () => {
  const t = tokensOf({ n: 'A', m: 'm', tin: 100, cacheRead: 30, cacheWrite: 5, tout: 20 })
  assert.deepEqual(t, { uncached: 100, cacheRead: 30, cacheWrite: 5, output: 20, total: 155 })
  assert.deepEqual(tokensOf({ n: 'A', m: 'm', tin: -5, cacheRead: -1, tout: undefined }), { uncached: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 })
  assert.deepEqual(tokensOf({ n: 'A', m: 'm', tin: Infinity, cacheRead: NaN, tout: 2 }), { uncached: 0, cacheRead: 0, cacheWrite: 0, output: 2, total: 2 })
})

test('provider-reported cost wins and price-table costs are marked estimated', () => {
  const reported = attemptCost(eps, attempt({ cost: 0.42, tin: 1_000_000, tout: 1_000_000 }))
  assert.deepEqual(reported, { cost: 0.42, estimated: false })

  // cacheRead and cacheWrite use their own rates; input/output use theirs.
  const priced = attemptCost(eps, attempt({ tin: 1_000_000, cacheRead: 1_000_000, cacheWrite: 1_000_000, tout: 1_000_000 }))
  assert.equal(priced.cost, 2 + 0.5 + 2.5 + 8)
  assert.equal(priced.estimated, true)

  // A price table without cache rates falls back to the input rate.
  const shared = attemptCost(eps, attempt({ m: 'shared', tin: 1_000_000, cacheRead: 1_000_000, cacheWrite: 1_000_000, tout: 1_000_000 }))
  assert.equal(shared.cost, 1 + 1 + 1 + 2)

  // No table entry is unavailable, never a fabricated zero.
  const unknown = attemptCost(eps, attempt({ n: 'Beta', m: 'ghost' }))
  assert.deepEqual(unknown, { cost: null, estimated: false })
  const removed = attemptCost(eps, attempt({ n: 'Gone', m: 'm1' }))
  assert.equal(removed.cost, null)

  // Routing helpers are real spend against the configured endpoint.
  const classifier = attemptCost(eps, attempt({ n: 'Alpha (classifier)', tin: 1_000_000, tout: 0 }))
  assert.equal(classifier.cost, 2)
  const effort = attemptCost(eps, attempt({ n: 'Alpha (effort)', tin: 1_000_000, tout: 0 }))
  assert.equal(effort.cost, 2)
})

test('chart buckets cover the period once and series totals match the summary', () => {
  const base = new Date(2026, 0, 5, 10, 0, 0).getTime()
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: base, log: [attempt({ at: base, tin: 10, tout: 1, cost: 0.1 })] },
    { id: 'a2', r: 'assistant', at: base + HOUR, log: [attempt({ at: base + HOUR, tin: 20, tout: 2, cost: 0.2 })] },
    { id: 'a3', r: 'assistant', at: base + 3 * HOUR, log: [attempt({ at: base + 3 * HOUR, tin: 30, tout: 3, err: 'x' })] },
  ])], eps)
  const range = { start: base, end: base + 4 * HOUR, period: 'custom', invalid: false }
  assert.equal(bucketUnitFor(range, base + 4 * HOUR), 'hour')
  const buckets = chartBuckets(records, range, 'hour', base + 4 * HOUR)
  assert.equal(buckets.length, 4)
  assert.equal(buckets[0].start, bucketStart(base, 'hour'))
  assert.equal(nextBucket(buckets[0].start, 'hour'), buckets[1].start)
  assert.equal(buckets[0].tokens.total, 11)
  assert.equal(buckets[1].tokens.total, 22)
  assert.equal(buckets[2].tokens.total, 0)
  assert.deepEqual(seriesTotals(buckets), { tokens: 33, cost: 0.30000000000000004, requests: 2 })
  const s = summarize(recordsInRange(records, range))
  assert.equal(s.totalTokens, 33)
  assert.equal(s.totalCost, 0.30000000000000004)
  assert.equal(s.failed, 1)
})

test('bucketing picks hourly, daily, weekly and monthly across ranges', () => {
  const now = new Date(2026, 5, 1, 12, 0, 0).getTime()
  assert.equal(bucketUnitFor({ start: now - 2 * HOUR, end: Infinity, period: 'day', invalid: false }, now), 'hour')
  assert.equal(bucketUnitFor({ start: now - 20 * DAY, end: Infinity, period: 'month', invalid: false }, now), 'day')
  assert.equal(bucketUnitFor({ start: now - 200 * DAY, end: Infinity, period: 'custom', invalid: false }, now), 'week')
  assert.equal(bucketUnitFor({ start: 0, end: Infinity, period: 'all', invalid: false }, now), 'month')

  const d = new Date(2026, 0, 7, 15, 30).getTime() // Wednesday
  assert.equal(bucketStart(d, 'hour'), new Date(2026, 0, 7, 15, 0).getTime())
  assert.equal(bucketStart(d, 'day'), new Date(2026, 0, 7).getTime())
  assert.equal(bucketStart(d, 'week'), new Date(2026, 0, 5).getTime(), 'weeks start on Monday')
  assert.equal(bucketStart(d, 'month'), new Date(2026, 0, 1).getTime())
  assert.equal(nextBucket(bucketStart(d, 'month'), 'month'), new Date(2026, 1, 1).getTime())
})

/* ---- permanently kept usage history ---- */

test('kept rows capture every attempt, including helpers and failures', () => {
  const chats = [chat([
    { id: 'a1', r: 'assistant', at: at(2), log: [
      attempt({ at: at(2) }),
      { n: 'Alpha (effort)', m: 'high', tin: 7, tout: 0, at: at(2) },
      { n: 'Alpha', m: 'm1', err: 'boom', at: at(2) },
      { n: 'Routing', m: '', detail: 'order' },
    ] },
  ])]
  const rows = usageRowsFromChats(chats)
  assert.equal(rows.length, 4)
  assert.equal(rows[0].chatId, 'c1')
  assert.equal(rows[0].messageId, 'a1')
  assert.equal(rows[0].tin, 100)
  assert.equal(rows[0].cost, 0, 'no reported cost stays 0 so the price table can price it')
  assert.equal(rows[1].endpoint, 'Alpha (effort)', 'helper suffixes survive for labelling')
  assert.equal(rows[2].failed, true)
  assert.equal(rows[2].tin, 0)
  assert.equal(rows[3].at, at(2), 'attempts without a timestamp inherit the message time')
  assert.deepEqual(usageTitlesFromChats(chats), { c1: 'First chat' })
})

test('an attempt still on a live chat is never counted twice', () => {
  const chats = [chat([{ id: 'a1', r: 'assistant', at: at(0), log: [attempt()] }])]
  const rows = usageRowsFromChats(chats)
  const logs = allAttemptLogs(chats), ats = allAttemptAts(chats), contexts = attemptContexts(chats)
  const merged = collectUsageRows(rows, logs, ats, contexts)
  assert.equal(merged.length, 1)
  assert.equal(buildRecordsFromRows(merged, eps).length, 1)
  // A second copy (e.g. the same chat restored from sync) still dedupes.
  assert.equal(collectUsageRows([...rows, ...rows], logs, ats, contexts).length, 1)
})

test('ledger appends dedupe, cap at the newest rows and reject malformed data', () => {
  const a = usageRowOf('c1', 'a1', attempt(), at(0))
  const existing = [a]
  assert.strictEqual(appendUsageRows(existing, []), existing, 'an empty append keeps the same array')
  assert.strictEqual(appendUsageRows(existing, [a]), existing, 'a duplicate-only append keeps the same array')
  assert.equal(appendUsageRows([a], [a]).length, 1)

  const many = Array.from({ length: MAX_USAGE_ROWS + 5 }, (_, i) => usageRowOf('c1', 'a1', attempt({ at: i }), 0))
  const capped = appendUsageRows([], many)
  assert.equal(capped.length, MAX_USAGE_ROWS)
  assert.equal(capped[0].at, 5, 'the oldest rows fall off first')

  assert.deepEqual(normUsageRows([
    { at: 1, chatId: 'c', messageId: 'm', endpoint: 'Alpha', model: 'm1', tin: -5, cost: 'x' },
    { nope: true },
    'x',
    { at: 'nope', chatId: 'c', messageId: 'm' },
  ]), [{ at: 1, chatId: 'c', messageId: 'm', endpoint: 'Alpha', model: 'm1', tin: 0, tout: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }])
  assert.deepEqual(normUsageTitles({ a: 'One', b: 2, '': 'x' }), { a: 'One' })
})

/* ---- tool calls ---- */

/* ---- purpose: chat replies vs helpers ---- */

test('purpose totals split chat from helpers, price helpers against their endpoint, and add up exactly', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), tin: 100, tout: 20, cost: 0.1 }),
      attempt({ at: at(0), n: 'Alpha (classifier)', m: 'm1', tin: 50, tout: 0 }),
      attempt({ at: at(0), n: 'Page summary', m: 'Alpha · m1', tin: 30, tout: 5, cost: 0.02 }),
      attempt({ at: at(0), n: 'Alpha (effort)', m: 'm1', err: 'no' }),
    ] },
  ])], eps)
  assert.equal(records[0].kind, 'chat')
  assert.equal(records[1].kind, 'helper')
  assert.equal(records[1].helperLabel, 'Classifier')
  assert.equal(records[1].endpointId, 'e1', 'a helper still bills to its endpoint')
  assert.equal(records[1].cost, 50 * 2 / 1e6, 'the price table prices helper tokens too')
  assert.equal(records[2].helperLabel, 'Page summary')
  assert.equal(records[3].failed, true)

  const full = summarize(records)
  const p = purposeTotals(records)
  assert.equal(p.chat.tokens.total, 120)
  assert.equal(p.helper.tokens.total, 85)
  assert.equal(p.total.tokens.total, 205)
  assert.equal(p.total.tokens.total, full.totalTokens, 'chat + helper equals the unfiltered total')
  assert.equal(p.chat.requests, 1)
  assert.equal(p.helper.requests, 2)
  assert.equal(p.helper.failed, 1)
  assert.equal(p.total.failed, 1)
  assert.ok(Math.abs(p.helper.cost - (0.02 + 50 * 2 / 1e6)) < 1e-12)
  assert.ok(Math.abs(p.total.cost - (0.1 + 0.02 + 50 * 2 / 1e6)) < 1e-12)
  assert.ok(Math.abs((p.helperCostShare ?? 0) - p.helper.cost / p.total.cost) < 1e-12)
  assert.ok(Math.abs((p.helperTokenShare ?? 0) - 85 / 205) < 1e-12)
  assert.deepEqual(p.topHelper, { label: 'Classifier', requests: 1 })
})

test('a provider-reported zero cost is known free usage, not an unknown price', () => {
  const free = { n: 'Alpha', m: 'unpriced', tin: 100, tout: 20, cost: 0, at: at(0) }
  const records = buildUsageRecords([chat([{ id: 'a1', r: 'assistant', at: at(0), log: [free] }])], eps)
  assert.equal(records.length, 1)
  assert.equal(records[0].cost, 0)
  assert.equal(records[0].estimated, false)
  const s = summarize(records)
  assert.equal(s.pricedRequests, 1)
  assert.equal(s.totalCost, 0)
  assert.equal(s.average, 0, 'a known zero average is zero, not unavailable')

  // The ledger keeps the report, so history shows the same free spend.
  const row = usageRowOf('c1', 'a1', free, at(0))
  assert.equal(row.costKnown, true)
  assert.equal(buildRecordsFromRows([row], eps)[0].cost, 0)

  // A row saved before the flag existed has no way to tell a report from a
  // missing price, so it keeps the old unknown result instead of claiming $0.
  const legacy = { ...row }
  delete legacy.costKnown
  assert.equal(buildRecordsFromRows([legacy], eps)[0].cost, null)
  assert.equal(buildRecordsFromRows([legacy], eps)[0].estimated, false)
})

