/* Sliding-window rate limiting shared by every /api route.
 *
 * A fixed window lets a client send the full allowance at the end of one
 * window and the full allowance again at the start of the next, so the window
 * slides with each request instead. Buckets live in module scope: the Node
 * host runs one process (exact limits), while each Cloudflare isolate keeps
 * its own copy (approximate, bounded by the number of live isolates).
 */

export const RATE_LIMIT = 30
export const RATE_WINDOW_MS = 60_000

function hitsInWindow(bucket, ip, now) {
  const times = bucket.get(ip)
  if (!times) return []
  while (times.length && now - times[0] >= RATE_WINDOW_MS) times.shift()
  return times
}

export function overRateLimit(bucket, ip, now, limit = RATE_LIMIT) {
  return hitsInWindow(bucket, ip, now).length >= limit
}

/* Per-IP byte budgets (audit F10): request counts alone let one caller store
 * ~240 MB/min through 30 max-size bodies. Byte buckets record declared body
 * sizes in the same sliding window; only the declared length is available
 * before the body is read, which is the strict end for honest clients and
 * still caps declared floods for dishonest ones. */
function byteHitsInWindow(bucket, ip, now) {
  const hits = bucket.get(ip)
  if (!hits) return []
  while (hits.length && now - hits[0].at >= RATE_WINDOW_MS) hits.shift()
  if (!hits.length) bucket.delete(ip)
  return hits
}

export function overByteBudget(bucket, ip, now, bytes, budget) {
  if (!(bytes > 0) || !(budget > 0)) return false
  const used = byteHitsInWindow(bucket, ip, now).reduce((sum, hit) => sum + hit.bytes, 0)
  return used + bytes > budget
}

export function bumpByteBudget(bucket, ip, now, bytes) {
  if (!(bytes > 0)) return
  const hits = byteHitsInWindow(bucket, ip, now)
  hits.push({ at: now, bytes })
  bucket.set(ip, hits)
  if (bucket.size > 1000) {
    for (const key of [...bucket.keys()]) byteHitsInWindow(bucket, key, now)
    while (bucket.size > 100000) bucket.delete(bucket.keys().next().value)
  }
}

export function bumpRateLimit(bucket, ip, now) {
  const times = hitsInWindow(bucket, ip, now)
  times.push(now)
  bucket.set(ip, times)
  // Prune expired buckets first (audit F3): evicting the oldest live bucket
  // let 1,001 junk identities reset a victim's limit. Only a hard cap far
  // above normal use evicts live entries, to bound memory.
  if (bucket.size > 1000) {
    for (const key of [...bucket.keys()]) {
      if (!hitsInWindow(bucket, key, now).length) bucket.delete(key)
    }
    while (bucket.size > 100000) bucket.delete(bucket.keys().next().value)
  }
}
