/* Public read-only chat snapshots behind the Share button.
 *
 * Unlike sync, share rows are readable by anyone holding the link, so they
 * store exactly what sanitizeSharedChat allowed through (title, message text,
 * byline) and nothing else: no keys, no system prompts, no tool payloads, no
 * attachments. A private share also stores the SHA-256 of its owner token, so
 * the API can gate reads/updates without keeping the token itself. Neon is
 * used when DATABASE_URL is set (columns are created on first use), otherwise
 * a bounded in-memory map backs local development. */
import { redact } from './syncStore.mjs'

const MEM_MAX_ROWS = 300
const MEM_MAX_BYTES = 64_000_000
const mem = new Map()
let memBytes = 0
const payloadBytes = (payload) => { try { return JSON.stringify(payload ?? {}).length } catch { return 0 } }
export const shareCapacityError = () => {
  const e = Error('Share storage is full. Try again later.')
  e.code = 'store_full'
  e.status = 503
  return e
}

export function memStore(limits = {}) {
  const maxRows = Number.isFinite(limits?.maxRows) ? Math.max(1, Number(limits.maxRows)) : MEM_MAX_ROWS
  const maxBytes = Number.isFinite(limits?.maxBytes) ? Math.max(0, Number(limits.maxBytes)) : MEM_MAX_BYTES
  return {
    kind: 'memory',
    async get(id) {
      const entry = mem.get(id)
      if (entry === undefined) return null
      mem.delete(id); mem.set(id, entry) // refresh LRU order
      const { bytes: _bytes, ...row } = entry
      return row
    },
    async put(id, payload, meta = {}) {
      const bytes = payloadBytes(payload)
      const existing = mem.get(id)
      // Refuse a write that would grow this slot or the store past its caps,
      // leaving the stored row unchanged. The row cap only applies to NEW
      // rows so existing shares stay updateable (audit F10); an update must
      // still respect the byte cap or many large updates could exhaust memory.
      if (!existing && mem.size >= maxRows) throw shareCapacityError()
      if (memBytes - (existing?.bytes ?? 0) + bytes > maxBytes) throw shareCapacityError()
      if (existing) memBytes -= existing.bytes
      mem.delete(id)
      mem.set(id, { payload, createdAt: Date.now(), private: meta.private === true, tokenHash: String(meta.tokenHash ?? ''), bytes })
      memBytes += bytes
      return true
    },
  }
}

let neonClient = null
async function neonStore(env = process.env) {
  if (!env.DATABASE_URL) return null
  if (neonClient) return neonClient
  const { neon } = await import('@neondatabase/serverless')
  const sql = neon(env.DATABASE_URL)
  let ready = null
  const ensure = () => {
    // Create-on-first-use keeps a fresh deployment working without a manual
    // migration step; the alter statements upgrade a table created before
    // private shares existed. RLS is left enabled with no permissive policies,
    // so only the service role (this API) can read the table. A failure clears
    // the cached promise so the next request retries instead of replaying the
    // same rejection forever.
    if (!ready) ready = (async () => {
      await sql`create table if not exists shared_chats (id text primary key, payload jsonb not null, created_at timestamptz not null default now(), is_private boolean not null default false, token_hash text)`
      await sql`alter table shared_chats add column if not exists is_private boolean not null default false`
      await sql`alter table shared_chats add column if not exists token_hash text`
      await sql`alter table shared_chats enable row level security`
    })().catch((e) => { ready = null; throw e })
    return ready
  }
  neonClient = {
    kind: 'neon',
    async get(id) {
      await ensure()
      const rows = await sql`select payload, extract(epoch from created_at) * 1000 as created_ms, is_private, token_hash from shared_chats where id = ${id} limit 1`
      const r = rows[0]
      if (!r) return null
      return { payload: r.payload, createdAt: Number(r.created_ms) || 0, private: r.is_private === true, tokenHash: r.token_hash ?? '' }
    },
    async put(id, payload, meta = {}) {
      await ensure()
      await sql`insert into shared_chats (id, payload, created_at, is_private, token_hash) values (${id}, ${JSON.stringify(payload)}::jsonb, now(), ${meta.private === true}, ${String(meta.tokenHash ?? '')})
        on conflict (id) do update set payload = excluded.payload, created_at = now(), is_private = excluded.is_private, token_hash = excluded.token_hash`
      return true
    },
  }
  return neonClient
}

export async function shareBackend(env = process.env) {
  if (!String(env?.DATABASE_URL || '').trim()) return memStore()
  try {
    return await neonStore(env)
  } catch (error) {
    const e = Error(`Share storage is unavailable: ${redact(error?.message)}`)
    e.code = 'share_unavailable'
    e.status = 503
    console.error(`[share] database unavailable: ${redact(error?.message)}`)
    throw e
  }
}
