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

test('period ranges cover session, 24h, 7d, 30d, all time and custom', () => {
  const now = 100 * DAY
  assert.deepEqual(statsRange({ period: 'day', now }), { start: now - DAY, end: Infinity, period: 'day', invalid: false })
  assert.deepEqual(statsRange({ period: 'week', now }), { start: now - 7 * DAY, end: Infinity, period: 'week', invalid: false })
  assert.deepEqual(statsRange({ period: 'month', now }), { start: now - 30 * DAY, end: Infinity, period: 'month', invalid: false })
  assert.deepEqual(statsRange({ period: 'all', now }), { start: 0, end: Infinity, period: 'all', invalid: false })
  assert.deepEqual(statsRange({ period: 'session', now }), { start: SESSION_START, end: Infinity, period: 'session', invalid: false })
  assert.deepEqual(USAGE_PERIODS.map(([k]) => k), ['session', 'day', 'week', 'month', 'all', 'custom'])
})

test('custom ranges are inclusive of the Through date and invalid ranges are explicit', () => {
  const r = statsRange({ period: 'custom', from: '1970-01-02', to: '1970-01-03' })
  assert.equal(r.invalid, false)
  assert.equal(r.start, new Date(1970, 0, 2).getTime())
  assert.equal(r.end, new Date(1970, 0, 4).getTime())
  const oneDay = statsRange({ period: 'custom', from: '2026-01-02', to: '2026-01-02' })
  assert.equal(oneDay.end - oneDay.start, DAY, 'a single Through day is included')

  assert.equal(statsRange({ period: 'custom', from: '2026-02-02', to: '2026-02-01' }).invalid, true)
  assert.equal(statsRange({ period: 'custom', from: 'nope', to: '2026-02-01' }).invalid, true)
  assert.equal(statsRange({ period: 'custom', from: '2026-01-01', to: '2026-13-70' }).invalid, true)

  const openFrom = statsRange({ period: 'custom', from: '2026-01-01', to: '' })
  assert.equal(openFrom.invalid, false)
  assert.equal(openFrom.end, Infinity)
  const openTo = statsRange({ period: 'custom', from: '', to: '2026-01-01' })
  assert.equal(openTo.start, 0)
  assert.deepEqual(statsRange({ period: 'bogus', now: 5 }), { start: 0, end: Infinity, period: 'all', invalid: false })
})

test('half-open membership excludes the custom Through boundary', () => {
  const r = statsRange({ period: 'custom', from: '2026-01-02', to: '2026-01-02' })
  assert.equal(inRange(r.start, r), true)
  assert.equal(inRange(r.end - 1, r), true)
  assert.equal(inRange(r.end, r), false)
  assert.equal(inRange(r.start - 1, r), false)
  assert.equal(inRange(0, statsRange({ period: 'custom', from: '2026-02-02', to: '2026-02-01' })), false)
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

test('only records inside the window survive; failures are counted, not measured', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [attempt({ at: at(0) })] },
    { id: 'a2', r: 'assistant', at: at(10), log: [attempt({ at: at(10), tin: 500, tout: 50 })] },
    { id: 'a3', r: 'assistant', at: at(8), log: [attempt({ at: at(8), err: 'boom' })] },
  ])], eps)
  const range = statsRange({ period: 'custom', from: '2026-01-05', to: '2026-01-05' })
  const inWindow = recordsInRange(records, range)
  assert.equal(inWindow.length, 3)
  const early = recordsInRange(records, statsRange({ period: 'custom', from: '2026-01-04', to: '2026-01-04' }))
  assert.equal(early.length, 0)
  const s = summarize(inWindow)
  assert.equal(s.attempts, 3)
  assert.equal(s.requests, 2)
  assert.equal(s.failed, 1)
  assert.equal(s.totalTokens, 120 + 550, 'failed attempts are excluded from token totals')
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

test('cost records carry endpoint/model identity and unknown rows survive', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), cost: 0.25 }),
      attempt({ at: at(0), n: 'Beta', m: 'm1' }),
      attempt({ at: at(0), n: 'Gone', m: 'ghost', tin: 10, tout: 1 }),
      attempt({ at: at(0), n: 'Alpha (effort)', m: 'effort-model', tin: 5, tout: 1 }),
    ] },
  ])], eps)
  assert.equal(records[0].endpointId, 'e1')
  assert.equal(records[0].endpointName, 'Alpha')
  assert.equal(records[0].estimated, false)
  assert.equal(records[1].endpointId, 'e2')
  assert.equal(records[1].cost, null)
  assert.equal(records[2].endpointId, '')
  assert.equal(records[2].endpointName, 'Unknown endpoint')
  assert.equal(records[2].modelLabel, 'Ghost', 'a removed endpoint still gets a display name, not the id')
  assert.equal(records[3].endpointId, 'e1', 'effort helpers resolve to their endpoint')
  assert.equal(records[3].modelId, 'effort-model')
  assert.doesNotThrow(() => summarize(records))
})

test('average cost uses only tokens that contributed a known cost', () => {
  const known = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [attempt({ at: at(0), tin: 1_000_000, tout: 0, cost: 2 })] },
  ])], eps)
  const all = summarize(known)
  assert.equal(all.totalTokens, 1_000_000)
  assert.equal(all.pricedTokens, 1_000_000)
  assert.equal(all.unpricedTokens, 0)
  assert.equal(all.average, 2)
  assert.equal(all.pricedRequests, 1)
  assert.equal(all.estimated, false)

  const partial = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), tin: 1_000_000, tout: 0, cost: 2 }),
      attempt({ at: at(0), n: 'Beta', m: 'm1', tin: 3_000_000, tout: 0 }),
    ] },
  ])], eps)
  const p = summarize(partial)
  assert.equal(p.totalTokens, 4_000_000)
  assert.equal(p.pricedTokens, 1_000_000)
  assert.equal(p.unpricedTokens, 3_000_000)
  assert.equal(p.average, 2, 'unpriced tokens must not dilute the average')
  assert.equal(p.unpricedRequests, 1)

  const unpriced = summarize(buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [attempt({ at: at(0), n: 'Beta', m: 'm1' })] },
  ])], eps))
  assert.equal(unpriced.pricedTokens, 0)
  assert.equal(unpriced.average, null)
  assert.equal(unpriced.totalCost, 0)
  assert.equal(unpriced.unpricedTokens, 120)

  const empty = summarize([])
  assert.equal(empty.average, null)
  assert.equal(empty.totalTokens, 0)
  assert.equal(empty.mostUsed, undefined)
  assert.equal(costPerMillion(0, 0), null)
  assert.equal(costPerMillion(1, 100), 10_000)
})

test('ranking sorts by tokens, then cost, then label, with shares', () => {
  const rows = [
    { key: 'a', label: 'A · X', tokens: { total: 10 }, cost: 1, average: 0.1, share: 0.25, requests: 1, lastUsed: 1 },
    { key: 'b', label: 'B · X', tokens: { total: 30 }, cost: 1, average: 0.2, share: 0.75, requests: 1, lastUsed: 2 },
    { key: 'c', label: 'C · X', tokens: { total: 10 }, cost: 5, average: 0.3, share: 0.25, requests: 1, lastUsed: 3 },
  ]
  assert.deepEqual(sortModels(rows).map((r) => r.key), ['b', 'c', 'a'])
  assert.deepEqual(sortModels(rows, 'tokens', 'asc').map((r) => r.key), ['c', 'a', 'b'])
  assert.deepEqual(sortModels(rows, 'cost').map((r) => r.key), ['c', 'b', 'a'])
  assert.deepEqual(sortModels(rows, 'model', 'asc').map((r) => r.key), ['a', 'b', 'c'])
  assert.deepEqual(sortModels(rows, 'share', 'desc').map((r) => r.key), ['b', 'c', 'a'])
  assert.deepEqual(sortModels([]), [])
  assert.equal(sharePct(0.333), '33.3%')
  assert.equal(sharePct(null), '—')
  assert.equal(percentOf(1, 3), '33.3%')
  assert.equal(percentOf(0, 0), '—')
})

test('aggregateModels ranks billable usage, ignores failed-only models and computes shares', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), tin: 100, tout: 0, cost: 0.1 }),
      attempt({ at: at(0), n: 'Beta', m: 'shared', tin: 300, tout: 0 }),
      attempt({ at: at(1), n: 'Beta', m: 'shared', tin: 300, tout: 0, err: 'no' }),
    ] },
  ])], eps)
  const rows = aggregateModels(records)
  assert.equal(rows.length, 2, 'a model with only failures has no ranking row')
  const alpha = rows.find((r) => r.endpointId === 'e1')
  const beta = rows.find((r) => r.endpointId === 'e2')
  assert.equal(alpha.tokens.total, 100)
  assert.equal(alpha.share, 0.25)
  assert.equal(alpha.average, 1000)
  assert.equal(beta.tokens.total, 300)
  assert.equal(beta.share, 0.75)
  assert.equal(beta.cost, 0)
  assert.equal(beta.average, null)
  assert.equal(summarize(records).failed, 1)
})

test('most-used model is the token leader and is absent for an empty period', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), tin: 100, tout: 0 }),
      attempt({ at: at(0), m: 'cheap', tin: 500, tout: 0 }),
    ] },
  ])], eps)
  assert.equal(summarize(records).mostUsed.modelId, 'cheap')
  const empty = summarize(recordsInRange(records, statsRange({ period: 'custom', from: '2020-01-01', to: '2020-01-02' })))
  assert.equal(empty.mostUsed, undefined)
  assert.equal(empty.requests, 0)
})

test('a removed endpoint still labels the most-used model by display name', () => {
  // The endpoint is gone, so there is no catalog entry to name the model from;
  // the stat must still show a readable name instead of the raw id.
  const [row] = buildRecordsFromRows([
    { at: at(0), chatId: 'c1', messageId: 'm1', endpoint: 'Gone', model: 'vendor/some-model', tin: 400, tout: 100 },
  ], [])
  assert.equal(row.modelLabel, 'Some Model')
  assert.equal(summarize([row]).mostUsed.modelLabel, 'Some Model')
})

test('model selection handles all, selected, absent and zero-token models', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), tin: 100, tout: 0, cost: 1 }),
      attempt({ at: at(0), m: 'cheap', tin: 0, tout: 0 }),
    ] },
  ])], eps)
  const rows = aggregateModels(records)
  assert.equal(findModel(rows, 'all') , undefined)
  assert.equal(rows.length, 2)
  const zero = rows.find((r) => r.modelId === 'cheap')
  assert.equal(zero.tokens.total, 0)
  assert.equal(zero.share, 0, 'a zero-token row is 0% of a period that has tokens')
  assert.equal(zero.average, null)
  assert.equal(findModel(rows, modelKey('e1', 'm1')).average, 10_000)
})

test('the same model on two endpoints stays distinct and removed endpoints survive', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), tin: 100, tout: 0 }),
      attempt({ at: at(0), n: 'Beta', m: 'm1', tin: 200, tout: 0 }),
      attempt({ at: at(0), n: 'Removed', m: 'm1', tin: 300, tout: 0 }),
    ] },
  ])], eps)
  const rows = aggregateModels(records)
  assert.equal(rows.length, 3)
  assert.notEqual(rows[0].key, rows[1].key)
  const removed = rows.find((r) => r.endpointName === 'Unknown endpoint')
  assert.equal(removed.endpointId, '')
  assert.equal(removed.tokens.total, 300)
  assert.equal(removed.average, null)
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

test('single-bucket and all-zero ranges render without divide-by-zero', () => {
  const base = new Date(2026, 0, 5, 10, 0, 0).getTime()
  const range = { start: base, end: base + 1000, period: 'custom', invalid: false }
  const empty = chartBuckets([], range, 'hour', base)
  assert.equal(empty.length, 1)
  assert.deepEqual(seriesTotals(empty), { tokens: 0, cost: 0, requests: 0 })

  const zero = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: base, log: [attempt({ at: base, tin: 0, tout: 0 })] },
  ])], eps)
  const buckets = chartBuckets(zero, range, 'hour', base)
  assert.equal(buckets.length, 1)
  assert.deepEqual(seriesTotals(buckets), { tokens: 0, cost: 0, requests: 1 })

  const emptyAll = chartBuckets([], { start: 0, end: Infinity, period: 'all', invalid: false }, 'month', base)
  assert.equal(emptyAll.length, 1)
  assert.deepEqual(seriesTotals(emptyAll), { tokens: 0, cost: 0, requests: 0 })
})

test('all-time charts start at the first record and monthly buckets split by month', () => {
  const jan = new Date(2026, 0, 10).getTime()
  const feb = new Date(2026, 1, 10).getTime()
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: jan, log: [attempt({ at: jan, tin: 10, tout: 0 })] },
    { id: 'a2', r: 'assistant', at: feb, log: [attempt({ at: feb, tin: 20, tout: 0 })] },
  ])], eps)
  const range = { start: 0, end: Infinity, period: 'all', invalid: false }
  const span = chartSpan(records, range, feb + DAY)
  assert.equal(span.start, jan)
  const buckets = chartBuckets(records, range, 'month', feb + DAY)
  assert.equal(buckets.length, 2)
  assert.equal(buckets[0].tokens.total, 10)
  assert.equal(buckets[1].tokens.total, 20)
  const totals = seriesTotals(buckets)
  assert.equal(totals.tokens, 30)
  assert.equal(totals.requests, 2)
  assert.ok(Math.abs(totals.cost - 0.00006) < 1e-12)
})

test('invalid ranges never chart or filter silently', () => {
  const range = statsRange({ period: 'custom', from: '2026-02-02', to: '2026-02-01' })
  assert.deepEqual(chartBuckets([], range), [])
  assert.deepEqual(recordsInRange([], range), [])
  assert.equal(rangeLabel(range, [], 0), 'Invalid custom range')
})

test('range labels describe the period and its boundaries', () => {
  const now = new Date(2026, 9, 27, 12, 0).getTime()
  const day = statsRange({ period: 'day', now })
  assert.match(rangeLabel(day, [], now), /last 24 hours/)
  const month = statsRange({ period: 'month', now })
  assert.match(rangeLabel(month, [], now), /last 30 days/)
  const custom = statsRange({ period: 'custom', from: '2026-10-01', to: '2026-10-27' })
  assert.match(rangeLabel(custom, [], now), /2026 · custom range$/)
  const openTo = statsRange({ period: 'custom', from: '2026-10-01', to: '' })
  assert.match(rangeLabel(openTo, [], now), /– now · custom range$/)
})

test('formatting helpers keep exact values and readable abbreviations', () => {
  assert.equal(compactTokens(999), '999')
  assert.equal(compactTokens(1_500), '1.5K')
  assert.equal(compactTokens(2_000_000), '2M')
  assert.equal(money(0.00001234, 4), '$0.0000')
  assert.equal(money(null, 4), '—')
  assert.equal(moneyExact(0.00001234), '$0.00001234')
  assert.equal(moneyExact(null), 'Cost unavailable')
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

test('deleted chats keep their usage and are marked unavailable', () => {
  const original = [chat([{ id: 'a1', r: 'assistant', at: at(0), log: [
    attempt({ at: at(0) }),
    attempt({ at: at(1), tin: 50, tout: 5 }),
  ] }])]
  const rows = usageRowsFromChats(original)
  const records = buildRecordsFromRows(rows, eps, usageTitlesFromChats(original), new Set())
  assert.equal(records.length, 2)
  assert.equal(records[0].chatTitle, 'First chat')
  assert.equal(records[0].available, false)
  assert.equal(records[0].endpointId, 'e1')
  assert.equal(records[0].tokens.total, 120)
  assert.equal(summarize(records).totalTokens, 120 + 55)
})

test('the live title wins and kept history fills gaps beside live attempts', () => {
  const live = [chat([{ id: 'a1', r: 'assistant', at: at(0), log: [attempt()] }])]
  const kept = usageRowsFromChats(live)
  const renamed = [{ ...live[0], title: 'Renamed' }]
  const records = buildUsageRecordsFromHistory({
    ledger: kept, titles: { c1: 'Old title' },
    logs: allAttemptLogs(renamed), ats: allAttemptAts(renamed), contexts: attemptContexts(renamed),
    eps, chats: renamed,
  })
  assert.equal(records.length, 1)
  assert.equal(records[0].chatTitle, 'Renamed')
  assert.equal(records[0].available, true)

  // An attempt that exists only on a live chat (e.g. a chat restored from
  // sync) is included once, and a deleted chat's rows keep their label.
  const onlyLive = buildUsageRecordsFromHistory({
    ledger: kept, titles: { c1: 'First chat' },
    logs: allAttemptLogs(live), ats: allAttemptAts(live), contexts: attemptContexts(live),
    eps, chats: [],
  })
  assert.equal(onlyLive.length, 1)
  assert.equal(onlyLive[0].available, false)
  assert.equal(onlyLive[0].chatTitle, 'First chat')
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

test('widget roll-up groups kept rows by endpoint or model across a window', async () => {
  const { groupUsageRows } = await import('./usageStats.ts')
  const rows = [
    usageRowOf('c1', 'a1', { n: 'Alpha', m: 'm1', tin: 10, tout: 1, at: at(0) }, 0),
    usageRowOf('c1', 'a1', { n: 'Alpha', m: 'm1', tin: 20, tout: 2, at: at(2) }, 0),
    usageRowOf('c2', 'a2', { n: 'Alpha (classifier)', m: 'cheap', tin: 5, tout: 0, at: at(2) }, 0),
    usageRowOf('c2', 'a2', { n: 'Beta', m: 'm1', err: 'no', at: at(2) }, 0),
  ]
  const all = groupUsageRows(rows, undefined, { start: 0, end: Infinity })
  const alpha = all.find((g) => g.key === 'Alpha')
  assert.deepEqual(alpha, { key: 'Alpha', ok: 3, bad: 0, tin: 35, tout: 3 }, 'helper calls bill to their endpoint')
  assert.deepEqual(all.find((g) => g.key === 'Beta'), { key: 'Beta', ok: 0, bad: 1, tin: 0, tout: 0 })
  const byModel = groupUsageRows(rows, 'model', { start: 0, end: Infinity })
  assert.equal(byModel.length, 3)
  assert.equal(byModel.find((g) => g.key === 'Alpha · m1').tin, 30)
  assert.deepEqual(groupUsageRows(rows, undefined, { start: at(1), end: Infinity }).map((g) => g.key), ['Alpha', 'Beta'])
})

/* ---- tool calls ---- */

test('tool calls are read from saved rounds with labels, timing and failures', () => {
  const chats = [chat([
    { id: 'u1', r: 'user', t: 'go', at: at(0) },
    { id: 'a1', r: 'assistant', at: at(0), toolRounds: [
      { text: '', calls: [
        { id: 't1', name: 'search', arguments: '{}', result: 'ok', ms: 200 },
        { id: 't2', name: 'calc', arguments: '{}', result: 'bad', error: true },
      ] },
      { text: '', calls: [{ id: 't3', name: 'search', arguments: '{}', result: 'ok', ms: 400 }] },
    ] },
    { id: 'a2', r: 'assistant', at: at(2), toolRounds: [
      { text: '', calls: [{ id: 't4', name: 'mcp_docs_lookup', arguments: '{}', result: 'ok', ms: 0 }] },
    ] },
  ])]
  const calls = buildToolUsageRecords(chats)
  assert.equal(calls.length, 4)
  assert.deepEqual(calls.map((c) => c.name), ['search', 'calc', 'search', 'mcp_docs_lookup'])
  assert.equal(calls[0].label, 'Web search')
  assert.equal(calls[0].at, at(0))
  assert.equal(calls[1].failed, true)
  assert.equal(calls[1].ms, null)
  assert.equal(calls[3].label, 'MCP · docs lookup')
  assert.equal(calls[3].at, at(2))
  assert.equal(allToolRounds(chats).length, 2)

  const rows = aggregateTools(calls)
  const search = rows.find((r) => r.name === 'search')
  assert.equal(search.calls, 2)
  assert.equal(search.failed, 0)
  assert.equal(search.share, 0.5)
  assert.equal(search.timedCalls, 2)
  assert.equal(search.averageMs, 300)
  assert.equal(search.firstUsed, at(0))
  assert.equal(search.lastUsed, at(0))
  const calc = rows.find((r) => r.name === 'calc')
  assert.equal(calc.averageMs, null)
  assert.equal(calc.failed, 1)

  assert.deepEqual(sortTools(rows).map((r) => r.name), ['search', 'calc', 'mcp_docs_lookup'])
  assert.deepEqual(sortTools(rows, 'tool', 'asc').map((r) => r.label), ['Calculator', 'MCP · docs lookup', 'Web search'])
  assert.deepEqual(sortTools(rows, 'average', 'desc').map((r) => r.name), ['search', 'mcp_docs_lookup', 'calc'])
  assert.equal(sharePct(search.share), '50.0%')
  assert.deepEqual(aggregateTools([]), [])
})

test('tool rounds without a timestamp in their chat are skipped, not charted at the epoch', () => {
  const chats = [{ id: 'c1', title: 'No times', msgs: [
    { id: 'a1', r: 'assistant', toolRounds: [{ text: '', calls: [{ id: 't1', name: 'search', arguments: '{}', result: 'ok' }] }] },
  ] }]
  assert.deepEqual(buildToolUsageRecords(chats), [])
})

test('tool calls land in chart buckets without touching model totals', () => {
  const base = new Date(2026, 0, 5, 10, 0, 0).getTime()
  const chats = [chat([
    { id: 'a1', r: 'assistant', at: base, log: [attempt({ at: base, tin: 10, tout: 1, cost: 0.1 })], toolRounds: [
      { text: '', calls: [
        { id: 't1', name: 'search', arguments: '{}', result: 'ok' },
        { id: 't2', name: 'search', arguments: '{}', result: 'ok' },
      ] },
    ] },
    { id: 'a2', r: 'assistant', at: base + 2 * HOUR, toolRounds: [
      { text: '', calls: [{ id: 't3', name: 'calc', arguments: '{}', result: 'no', error: true }] },
    ] },
  ])]
  const records = buildUsageRecords(chats, eps)
  const tools = buildToolUsageRecords(chats)
  const range = { start: base, end: base + 3 * HOUR, period: 'custom', invalid: false }
  const buckets = chartBuckets(records, range, 'hour', base + 3 * HOUR, tools)
  assert.equal(buckets.length, 3)
  assert.equal(buckets[0].toolCalls, 2)
  assert.deepEqual(buckets[0].byTool, { search: 2 })
  assert.equal(buckets[0].toolFailed, 0)
  assert.equal(buckets[1].toolCalls, 0)
  assert.equal(buckets[2].toolCalls, 1)
  assert.equal(buckets[2].toolFailed, 1)
  assert.equal(buckets[0].tokens.total, 11, 'tool calls do not leak into model totals')
  assert.deepEqual(seriesTotals(buckets), { tokens: 11, cost: 0.1, requests: 1 })

  // An open-ended span includes tool calls past the last model attempt.
  const span = chartSpan(records, { start: 0, end: Infinity, period: 'all', invalid: false }, base + DAY, tools.map((t) => t.at))
  assert.equal(span.start, base)
  assert.equal(span.end, base + 2 * HOUR + 1, 'a tool call past the last model attempt extends the span')
  const later = chartSpan(records, { start: 0, end: Infinity, period: 'all', invalid: false }, base + DAY, [base + 5 * HOUR])
  assert.equal(later.end, base + 5 * HOUR + 1)
})

test('chart maxima scale from small values with headroom instead of an absolute floor', () => {
  assert.equal(chartMax([]), 1)
  assert.equal(chartMax([0, 0]), 1)
  assert.ok(Math.abs(chartMax([0.3]) - 0.4) < 1e-12, 'sub-dollar buckets scale into the plot')
  assert.ok(chartMax([0.3]) > 0.3 && chartMax([0.3]) < 1)
  assert.ok(Math.abs(chartMax([0.0004]) - 0.0005) < 1e-12)
  assert.equal(chartMax([120]), 125)
  assert.equal(chartMax([1]), 1.25)
  assert.ok(chartMax([1234]) > 1234 && chartMax([1234]) < 2468)
})

/* ---- purpose: chat replies vs helpers ---- */

test('helper calls are classified from their logged endpoint name', () => {
  assert.deepEqual(usageKindOf('Alpha'), { kind: 'chat' })
  assert.deepEqual(usageKindOf('Alpha (classifier)'), { kind: 'helper', helperLabel: 'Classifier' })
  assert.deepEqual(usageKindOf('Alpha (effort)'), { kind: 'helper', helperLabel: 'Effort' })
  assert.deepEqual(usageKindOf('Regulatory timeline (subagent)'), { kind: 'helper', helperLabel: 'Research subagent' })
  // F38: title and recall calls record attempts under these suffixes.
  assert.deepEqual(usageKindOf('Alpha (title)'), { kind: 'helper', helperLabel: 'Title generation' })
  assert.deepEqual(usageKindOf('Alpha (recall)'), { kind: 'helper', helperLabel: 'Memory recall' })
  assert.deepEqual(usageKindOf('Regulatory timeline (follow-up)'), { kind: 'helper', helperLabel: 'Research follow-up' })
  assert.deepEqual(usageKindOf('Page summary'), { kind: 'helper', helperLabel: 'Page summary' })
  assert.deepEqual(usageKindOf('Context compaction'), { kind: 'helper', helperLabel: 'Context handoff' })
  assert.deepEqual(usageKindOf('Memory recall'), { kind: 'helper', helperLabel: 'Memory recall' })
  assert.deepEqual(usageKindOf(''), { kind: 'chat' }, 'an unknown name is never guessed into a helper')
})

test('purpose totals split chat from helpers, price helpers against their endpoint, and add up exactly', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0), tin: 100, tout: 20, cost: 0.1 }),
      attempt({ at: at(0), n: 'Alpha (classifier)', m: 'm1', tin: 50, tout: 0 }),
      attempt({ at: at(0), n: 'Page summary', m: 'Alpha · m1', tin: 30, tout: 5, cost: 0.02 }),
      attempt({ at: at(0), n: 'Alpha (effort)', m: 'm1', err: 'no', at: at(0) }),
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

test('the purpose filter keeps only its rows and an unknown value keeps every row', () => {
  const records = buildUsageRecords([chat([
    { id: 'a1', r: 'assistant', at: at(0), log: [
      attempt({ at: at(0) }),
      attempt({ at: at(0), n: 'Alpha (classifier)', m: 'm1' }),
      attempt({ at: at(0), n: 'Page summary', m: 'Alpha · m1' }),
    ] },
  ])], eps)
  assert.equal(records.length, 3)
  assert.equal(filterByPurpose(records, 'all').length, 3)
  assert.equal(filterByPurpose(records, undefined).length, 3)
  assert.equal(filterByPurpose(records, 'chat').length, 1)
  assert.equal(filterByPurpose(records, 'helper').length, 2)
  assert.deepEqual(filterByPurpose(records, 'helper').map((r) => r.helperLabel), ['Classifier', 'Page summary'])
  const empty = purposeTotals([])
  assert.equal(empty.total.tokens.total, 0)
  assert.equal(empty.helperCostShare, null)
  assert.equal(empty.helperTokenShare, null)
  assert.equal(empty.topHelper, undefined)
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

test('a page-summary helper is attributed to the endpoint and model that ran it', () => {
  const summary = { n: 'Page summary', m: 'Alpha · m1', tin: 1_000, tout: 100, cost: 0, at: at(0) }
  const live = buildUsageRecords([chat([{ id: 'a1', r: 'assistant', at: at(0), log: [summary] }])], eps)
  assert.equal(live[0].kind, 'helper')
  assert.equal(live[0].helperLabel, 'Page summary')
  assert.equal(live[0].endpointId, 'e1', 'the real endpoint, not "Page summary"')
  assert.equal(live[0].endpointName, 'Alpha')
  assert.equal(live[0].modelId, 'm1')
  assert.equal(live[0].modelLabel, 'Alpha One')
  assert.equal(live[0].cost, 0, 'reported free spend stays known')

  const row = usageRowOf('c1', 'a1', summary, at(0))
  const fromLedger = buildRecordsFromRows([row], eps)[0]
  assert.equal(fromLedger.endpointId, 'e1')
  assert.equal(fromLedger.modelLabel, 'Alpha One')
  assert.equal(fromLedger.cost, 0)
})
