/* Sync persistence: Neon Postgres when DATABASE_URL is set, otherwise an
 * in-memory Map (dev/test). The API layer never touches SQL directly.
 * Secrets are never stored raw: only sha256(secret) is persisted.
 *
 * Storage is deliberately split by access pattern:
 *
 *   sync_states    one small metadata row per slot (no save data at all);
 *   sync_snapshots the latest encrypted settings snapshot;
 *   sync_deltas    one encrypted row per incremental change;
 *   sync_chats     one row per chat (metadata, order, tombstone);
 *   sync_messages  one row per message (body, position, tombstone).
 *
 * Reading the whole save on every poll is what made an idle device pull
 * megabytes from the database each time it checked in. Pulls and pushes now
 * touch the metadata row on the common path, the missed delta rows for an
 * incremental pull, and a single message row for a single message change. */

import { createHash, timingSafeEqual } from 'node:crypto'

export function sha256Hex(s) {
  return createHash('sha256').update(String(s)).digest('hex')
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a)), bb = Buffer.from(String(b))
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

const mem = new Map()
// The in-memory backend exists for local dev and for hosts without a
// database. Keep it bounded — by rows and by stored bytes — so anonymous
// pushes cannot grow it without limit.
const MEM_MAX_ROWS = 200
const MEM_MAX_BYTES = 64_000_000
let memBytes = 0
/* Stored rows expire after 30 idle days (the protocol TTL, duplicated here
 * so the store can prune on write without importing the protocol layer).
 * Capacity is enforced by refusing NEW rows at the cap (audit F10), never
 * by evicting live ones: an anonymous flood must not be able to push a
 * legitimate slot out. Updates to existing rows always land. */
const MEM_ROW_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const storeCapacityError = () => {
  const e = Error('Sync storage is full. Try again later.')
  e.code = 'store_full'
  e.status = 503
  return e
}
function pruneExpired(now = Date.now()) {
  for (const id of [...mem.keys()]) {
    const entry = mem.get(id)
    if (entry && now - (entry.row.updatedAt ?? 0) > MEM_ROW_TTL_MS) forget(id)
  }
}
function assertSlotForRecord(id, bytes, maxRows, maxBytes) {
  pruneExpired()
  const previous = mem.get(id)?.bytes ?? 0
  if (!mem.has(id) && mem.size >= maxRows) throw storeCapacityError()
  if (memBytes - previous + bytes > maxBytes) throw storeCapacityError()
}

/* One pull page, per row kind. The protocol layer (sync.mjs) trims every page
 * to these soft caps and then stops the page at the last sequence it fully
 * delivers, so a capped read can never make a client believe it is caught up.
 * `changes()` must return whole sequences, so it reads `SYNC_MAX_* + 1` rows
 * for chats and messages (the bound one push can write at one seq) and one
 * extra delta. */
export const SYNC_PULL_MAX_DELTAS = 500
export const SYNC_PULL_MAX_CHATS = 2000
export const SYNC_PULL_MAX_MESSAGES = 5000
/** Upper bound on one push, enforced by the protocol layer. A pull read must
 *  be able to fetch every row one push wrote at a single sequence, because a
 *  page never splits a sequence: these bound that read. */
export const SYNC_MAX_CHAT_OPS = 5000
export const SYNC_MAX_MESSAGES_PER_PUSH = 20_000

function jsonBytes(value) {
  try { return JSON.stringify(value ?? {}).length } catch { return 0 }
}

function recordBytes(row) {
  return jsonBytes(row.payload) + jsonBytes(row.deltas) +
    jsonBytes([...(row.chats?.values?.() ?? [])]) +
    jsonBytes([...(row.messages?.values?.() ?? [])])
}

function forget(id) {
  const entry = mem.get(id)
  if (entry === undefined) return
  mem.delete(id)
  memBytes -= entry.bytes
}

function newRecord(fields) {
  return {
    payload: {},
    deltas: [],
    storeVersion: 18,
    exportVersion: 4,
    seq: 0,
    baseSeq: 0,
    chatStore: false,
    updatedAt: Date.now(),
    chats: new Map(),
    messages: new Map(),
    ...fields,
  }
}

const msgKey = (chatId, id) => `${chatId}\u0000${id}`

/** Bounded fan-out for row writes. A chunked first sync can carry thousands of
 *  rows; firing one statement per row through `Promise.all` is a burst the
 *  serverless driver's pool cannot serve (and hits its own query limits), so at
 *  most `SYNC_WRITE_CONCURRENCY` statements are in flight. */
export const SYNC_WRITE_CONCURRENCY = 16
async function mapLimit(items, fn, limit = SYNC_WRITE_CONCURRENCY) {
  const width = Math.max(1, Math.min(limit, items.length))
  let next = 0
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < items.length) {
      const index = next++
      await fn(items[index], index)
    }
  }))
}

export function memStore(options = {}) {
  const maxRows = Number.isFinite(options.maxRows) ? Math.max(1, Math.floor(options.maxRows)) : MEM_MAX_ROWS
  const maxBytes = Number.isFinite(options.maxBytes) ? Math.max(0, Math.floor(options.maxBytes)) : MEM_MAX_BYTES
  return {
    kind: 'memory',
    /** Full read, kept for tests and migration tooling. Handlers use meta(). */
    async get(id) {
      const entry = mem.get(id)
      if (entry !== undefined) { mem.delete(id); mem.set(id, entry) } // refresh LRU order
      return entry?.row ?? null
    },
    async meta(id) {
      const row = mem.get(id)?.row
      if (!row) return null
      return {
        id: row.id,
        secretHash: row.secretHash,
        storeVersion: row.storeVersion,
        exportVersion: row.exportVersion,
        seq: row.seq,
        baseSeq: row.baseSeq,
        updatedAt: row.updatedAt,
        deltaCount: row.deltas.length,
        chatStore: row.chatStore === true,
      }
    },
    async snapshot(id) {
      const row = mem.get(id)?.row
      if (!row) return null
      return { payload: row.payload, baseSeq: row.baseSeq }
    },
    // The in-memory backend never has a pre-split row to migrate.
    async hasSnapshot() { return true },
    async changes(id, since = 0, entitySince = since) {
      const row = mem.get(id)?.row
      if (!row) return { deltas: [], chats: [], messages: [] }
      const deltaAfter = since == null ? 0 : Number(since)
      const entityAfter = entitySince == null ? 0 : Number(entitySince)
      return {
        deltas: row.deltas.filter((entry) => Number(entry.seq) > deltaAfter).map((entry) => ({ seq: entry.seq, delta: entry.delta })),
        chats: [...row.chats.values()].filter((chat) => Number(chat.seq) > entityAfter).map((chat) => ({ ...chat })),
        messages: [...row.messages.values()].filter((message) => Number(message.seq) > entityAfter).map((message) => ({ ...message })),
      }
    },
    async put(row) {
      const next = newRecord({
        ...row,
        deltas: Array.isArray(row.deltas) ? row.deltas : [],
        chats: row.chats instanceof Map ? row.chats : new Map(),
        messages: row.messages instanceof Map ? row.messages : new Map(),
      })
      const bytes = recordBytes(next)
      assertSlotForRecord(row.id, bytes, maxRows, maxBytes)
      forget(row.id)
      mem.set(row.id, { row: next, bytes })
      memBytes += bytes
      return next
    },
    async putFull({ id, secretHash, payload, storeVersion, exportVersion, seq, baseSeq, keepChats, chatStore, expectSeq = null }) {
      const previous = mem.get(id)?.row
      // Compare-and-set: a full push built on a sequence another device already
      // moved past must lose, never overwrite the newer work. `null` means the
      // claim failed and is reported as a conflict by the protocol layer.
      // Only an existing row can lose the claim: a missing row is a first push
      // (or a re-seed after the slot expired) and is created whatever base it
      // names, exactly like Neon's guarded upsert. Rejecting it turned a
      // stale-base re-seed into a permanent 409 the client could not resolve.
      if (expectSeq != null && previous && previous.seq !== expectSeq) return null
      const next = newRecord({
        id,
        secretHash,
        payload,
        storeVersion,
        exportVersion,
        seq,
        baseSeq,
        // A push that states no policy keeps the slot's; a new slot starts off.
        chatStore: typeof chatStore === 'boolean' ? chatStore : previous?.chatStore === true,
        updatedAt: Date.now(),
        deltas: [],
        chats: keepChats ? (previous?.chats ?? new Map()) : new Map(),
        messages: keepChats ? (previous?.messages ?? new Map()) : new Map(),
      })
      const bytes = recordBytes(next)
      assertSlotForRecord(id, bytes, maxRows, maxBytes)
      forget(id)
      mem.set(id, { row: next, bytes })
      memBytes += bytes
      return next
    },
    async putDelta(id, seq, delta, meta = {}, expectSeq = null) {
      const entry = mem.get(id)
      if (!entry) return null
      if (expectSeq != null && entry.row.seq !== expectSeq) return null
      const deltas = [...entry.row.deltas, { seq, delta }]
      const bytes = recordBytes({ ...entry.row, deltas })
      assertSlotForRecord(id, bytes, maxRows, maxBytes)
      entry.row.deltas = deltas
      entry.row.seq = seq
      if (meta.storeVersion != null) entry.row.storeVersion = meta.storeVersion
      if (meta.exportVersion != null) entry.row.exportVersion = meta.exportVersion
      if (typeof meta.chatStore === 'boolean') entry.row.chatStore = meta.chatStore
      entry.row.updatedAt = meta.updatedAt ?? Date.now()
      memBytes += bytes - entry.bytes
      entry.bytes = bytes
      return entry.row.deltas.length
    },
    /** Chat-only push: advance the slot sequence without a settings delta. */
    async bump(id, seq, meta = {}, expectSeq = null) {
      const entry = mem.get(id)
      if (!entry) return null
      if (expectSeq != null && entry.row.seq !== expectSeq) return null
      entry.row.seq = seq
      if (meta.storeVersion != null) entry.row.storeVersion = meta.storeVersion
      if (meta.exportVersion != null) entry.row.exportVersion = meta.exportVersion
      if (typeof meta.chatStore === 'boolean') entry.row.chatStore = meta.chatStore
      entry.row.updatedAt = meta.updatedAt ?? Date.now()
      return entry.row.deltas.length
    },
    async putChats(id, rows, seq) {
      const entry = mem.get(id)
      if (!entry) return
      const chats = new Map(entry.row.chats)
      for (const row of rows) {
        const previous = chats.get(row.id)
        chats.set(row.id, {
          chatId: row.id,
          // A message-only change carries no metadata; keep the stored title
          // instead of replacing it with an empty object.
          meta: row.meta && typeof row.meta === 'object' ? row.meta : (previous?.meta ?? {}),
          order: Array.isArray(row.order) ? row.order : (previous?.order ?? []),
          seq,
          at: row.at ?? Date.now(),
          deleted: false,
          ...(row.deleted ? { deleted: true, meta: {}, order: [] } : {}),
        })
      }
      const bytes = recordBytes({ ...entry.row, chats })
      assertSlotForRecord(id, bytes, maxRows, maxBytes)
      entry.row.chats = chats
      memBytes += bytes - entry.bytes
      entry.bytes = bytes
    },
    async putMessages(id, rows, seq) {
      const entry = mem.get(id)
      if (!entry) return
      const messages = new Map(entry.row.messages)
      for (const row of rows) {
        const key = msgKey(row.chatId, row.id)
        const previous = messages.get(key)
        messages.set(key, {
          chatId: row.chatId,
          id: row.id,
          body: row.deleted ? {} : (row.body ?? {}),
          // An edit that did not carry the chat's order keeps the stored
          // position; only an explicit ord moves the message.
          ord: Number.isInteger(row.ord) ? row.ord : (previous?.ord ?? 0),
          seq,
          at: row.at ?? Date.now(),
          deleted: row.deleted === true,
        })
      }
      const bytes = recordBytes({ ...entry.row, messages })
      assertSlotForRecord(id, bytes, maxRows, maxBytes)
      entry.row.messages = messages
      memBytes += bytes - entry.bytes
      entry.bytes = bytes
    },
    async delChats(id, chatIds, seq) {
      const entry = mem.get(id)
      if (!entry) return
      const chats = new Map(entry.row.chats)
      const messages = new Map(entry.row.messages)
      for (const chatId of chatIds) {
        chats.set(chatId, { chatId, meta: {}, order: [], seq, at: Date.now(), deleted: true })
        for (const key of [...messages.keys()]) {
          if (messages.get(key)?.chatId === chatId) messages.delete(key)
        }
      }
      const bytes = recordBytes({ ...entry.row, chats, messages })
      assertSlotForRecord(id, bytes, maxRows, maxBytes)
      entry.row.chats = chats
      entry.row.messages = messages
      memBytes += bytes - entry.bytes
      entry.bytes = bytes
    },
    async delChatRows(id) {
      const entry = mem.get(id)
      if (!entry) return
      entry.row.chats.clear()
      entry.row.messages.clear()
      const bytes = recordBytes(entry.row)
      memBytes += bytes - entry.bytes
      entry.bytes = bytes
    },
    async del(id) {
      forget(id)
    },
    // TTL keep-alive only. Never rewrite the whole row from a stale read: a
    // pull must not be able to erase a delta that landed while it was reading.
    async touch(id, at = Date.now()) {
      const entry = mem.get(id)
      if (entry) entry.row.updatedAt = at
    },
  }
}

/* Connection strings must never reach logs: Neon echoes the offending string
 * when it cannot parse DATABASE_URL, which can include the password. Every
 * URL-shaped token is collapsed to `scheme://***`. */
export function redact(text, limit = 300) {
  return String(text ?? '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, (m) => `${m.slice(0, m.indexOf('://') + 3)}***`)
    .slice(0, limit)
}

let neonClient = null
/** Build the Neon backend over a SQL driver. `sqlFn` is the driver seam the
 *  tests use (a recording fake), so the guarded writes' control flow is proven
 *  without a database; production passes nothing and the driver is created from
 *  DATABASE_URL once per process. */
export async function neonStore(env = process.env, sqlFn = null) {
  if (!sqlFn) {
    if (!env.DATABASE_URL) return null
    if (neonClient) return neonClient
  }
  let sql = sqlFn
  if (!sql) {
    const { neon } = await import('@neondatabase/serverless')
    sql = neon(env.DATABASE_URL)
  }
  let ready = null
  /* Create-on-first-use keeps a fresh deployment working without a manual
   * migration step. The original single-row table is upgraded in place: its
   * payload/deltas columns are kept for old builds (and lazily migrated on the
   * first full pull) but are no longer read on the poll path. A failure clears
   * the cached promise so the next request retries. */
  const ensure = () => {
    if (!ready) ready = (async () => {
      await sql`create table if not exists sync_states (id text primary key, secret_hash text not null, payload jsonb not null default '{}'::jsonb, store_version integer not null default 18, export_version integer not null default 4, chat_store boolean not null default false, updated_at timestamptz not null default now(), created_at timestamptz not null default now())`
      await sql`alter table sync_states add column if not exists seq bigint not null default 0`
      await sql`alter table sync_states add column if not exists chat_store boolean not null default false`
      await sql`alter table sync_states add column if not exists base_seq bigint not null default 0`
      await sql`alter table sync_states add column if not exists deltas jsonb not null default '[]'::jsonb`
      await sql`create table if not exists sync_snapshots (id text primary key, payload jsonb not null default '{}'::jsonb)`
      await sql`create table if not exists sync_deltas (id text not null, seq bigint not null, delta jsonb not null, primary key (id, seq))`
      await sql`create table if not exists sync_chats (id text not null, chat_id text not null, meta jsonb not null default '{}'::jsonb, ord jsonb not null default '[]'::jsonb, seq bigint not null default 0, at bigint not null default 0, deleted boolean not null default false, primary key (id, chat_id))`
      await sql`create table if not exists sync_messages (id text not null, chat_id text not null, msg_id text not null, body jsonb not null default '{}'::jsonb, ord integer not null default 0, seq bigint not null default 0, at bigint not null default 0, deleted boolean not null default false, primary key (id, chat_id, msg_id))`
      await sql`create index if not exists sync_deltas_id_seq_idx on sync_deltas (id, seq)`
      await sql`create index if not exists sync_messages_id_seq_idx on sync_messages (id, seq)`
      await sql`create index if not exists sync_chats_id_seq_idx on sync_chats (id, seq)`
      await sql`alter table sync_states enable row level security`
      await sql`alter table sync_snapshots enable row level security`
      await sql`alter table sync_deltas enable row level security`
      await sql`alter table sync_chats enable row level security`
      await sql`alter table sync_messages enable row level security`
    })().catch((e) => { ready = null; throw e })
    return ready
  }

  const metaOf = (r) => r ? {
    id: r.id,
    secretHash: r.secret_hash,
    storeVersion: Number(r.store_version) || 18,
    exportVersion: Number(r.export_version) || 4,
    seq: Number(r.seq) || 0,
    baseSeq: Number(r.base_seq) || 0,
    updatedAt: Number(r.updated_ms) || 0,
    deltaCount: Number(r.delta_count) || 0,
    chatStore: r.chat_store === true,
  } : null

  const client = {
    kind: 'neon',
    async get(id) {
      await ensure()
      const rows = await sql`select id, secret_hash, store_version, export_version, seq, base_seq, deltas, payload, chat_store, extract(epoch from updated_at) * 1000 as updated_ms from sync_states where id = ${id} limit 1`
      const r = rows[0]
      if (!r) return null
      let deltas = r.deltas
      if (typeof deltas === 'string') { try { deltas = JSON.parse(deltas) } catch { deltas = [] } }
      const snap = await sql`select payload from sync_snapshots where id = ${id} limit 1`
      return {
        ...metaOf(r),
        payload: snap[0]?.payload ?? r.payload ?? {},
        deltas: Array.isArray(deltas) ? deltas : [],
      }
    },
    async meta(id) {
      await ensure()
      const rows = await sql`select id, secret_hash, store_version, export_version, seq, base_seq, chat_store, extract(epoch from updated_at) * 1000 as updated_ms, coalesce((select count(*) from sync_deltas d where d.id = sync_states.id), 0) as delta_count from sync_states where id = ${id} limit 1`
      return metaOf(rows[0])
    },
    async snapshot(id) {
      await ensure()
      const rows = await sql`select payload from sync_snapshots where id = ${id} limit 1`
      if (rows[0]) return { payload: rows[0].payload }
      // Rows written before the split kept their snapshot in sync_states.
      const legacy = await sql`select payload from sync_states where id = ${id} limit 1`
      return legacy[0] ? { payload: legacy[0].payload } : null
    },
    /** Whether the slot has a snapshot in the split table. A legacy slot has
     *  none until its next full push, which is how the migration completes. */
    async hasSnapshot(id) {
      await ensure()
      const rows = await sql`select 1 from sync_snapshots where id = ${id} limit 1`
      return rows.length > 0
    },
    async changes(id, since = 0, entitySince = since) {
      await ensure()
      // `since` cuts the settings log, `entitySince` cuts chat/message rows:
      // after a settings compaction the snapshot covers older deltas, but chat
      // rows are never compacted and can still be read from a lower sequence.
      const deltaFrom = since == null ? 0 : Number(since)
      const entityFrom = entitySince == null ? 0 : Number(entitySince)
      const [deltas, legacyRow, chats, messages] = await Promise.all([
        sql`select seq, delta from sync_deltas where id = ${id} and seq > ${deltaFrom} order by seq asc limit ${SYNC_PULL_MAX_DELTAS + 1}`,
        // A slot written before the split keeps its log in the metadata row.
        sql`select deltas from sync_states where id = ${id} limit 1`,
        sql`select chat_id, meta, ord, seq, at, deleted from sync_chats where id = ${id} and seq > ${entityFrom} order by seq asc limit ${SYNC_MAX_CHAT_OPS + 1}`,
        sql`select chat_id, msg_id, body, ord, seq, at, deleted from sync_messages where id = ${id} and seq > ${entityFrom} order by seq asc limit ${SYNC_MAX_MESSAGES_PER_PUSH + 1}`,
      ])
      let legacy = legacyRow[0]?.deltas
      if (typeof legacy === 'string') { try { legacy = JSON.parse(legacy) } catch { legacy = [] } }
      const rowsOut = deltas.map((r) => ({ seq: Number(r.seq) || 0, delta: r.delta }))
      const seen = new Set(rowsOut.map((row) => row.seq))
      const merged = [
        ...(Array.isArray(legacy) ? legacy : []).filter((row) => row && Number(row.seq) > deltaFrom && !seen.has(Number(row.seq))),
        ...rowsOut,
      ].sort((a, b) => Number(a.seq) - Number(b.seq))
      return {
        deltas: merged,
        chats: chats.map((r) => ({ chatId: r.chat_id, meta: r.meta ?? {}, order: Array.isArray(r.ord) ? r.ord : [], seq: Number(r.seq) || 0, at: Number(r.at) || 0, deleted: r.deleted === true })),
        messages: messages.map((r) => ({ chatId: r.chat_id, id: r.msg_id, body: r.body ?? {}, ord: Number(r.ord) || 0, seq: Number(r.seq) || 0, at: Number(r.at) || 0, deleted: r.deleted === true })),
      }
    },
    async putFull({ id, secretHash, payload, storeVersion, exportVersion, seq, baseSeq, keepChats, chatStore, expectSeq = null }) {
      await ensure()
      // `expectSeq` makes the sequence claim a compare-and-set inside the same
      // statement that moves it, so two workers cannot both win from one base
      // sequence. An empty result means another writer got there first; the
      // caller reports a conflict and writes nothing else.
      const expect = expectSeq == null ? null : Number(expectSeq)
      const claimed = await sql`insert into sync_states (id, secret_hash, payload, store_version, export_version, seq, base_seq, deltas, chat_store, updated_at)
        values (${id}, ${secretHash}, '{}'::jsonb, ${storeVersion ?? 18}, ${exportVersion ?? 4}, ${seq ?? 0}, ${baseSeq ?? seq ?? 0}, '[]'::jsonb, ${chatStore === true}, now())
        on conflict (id) do update set secret_hash = excluded.secret_hash, payload = '{}'::jsonb,
          store_version = excluded.store_version, export_version = excluded.export_version,
          seq = excluded.seq, base_seq = excluded.base_seq, deltas = '[]'::jsonb,
          chat_store = coalesce(${typeof chatStore === 'boolean' ? chatStore : null}::boolean, sync_states.chat_store),
          updated_at = now()
        where ${expect}::bigint is null or sync_states.seq = ${expect}::bigint
        returning seq`
      if (!claimed.length) return null
      await sql`insert into sync_snapshots (id, payload) values (${id}, ${JSON.stringify(payload ?? {})}::jsonb)
        on conflict (id) do update set payload = excluded.payload`
      await sql`delete from sync_deltas where id = ${id}`
      if (!keepChats) {
        await sql`delete from sync_chats where id = ${id}`
        await sql`delete from sync_messages where id = ${id}`
      }
      return { id, seq, baseSeq: baseSeq ?? seq ?? 0 }
    },
    async putDelta(id, seq, delta, meta = {}, expectSeq = null) {
      await ensure()
      // Claiming the sequence and writing the change are one statement: the
      // claim only matches when the slot is still at the base this push was
      // built on, and the insert is gated on that claim. Two workers pushing
      // the same base therefore cannot both store a change at the same seq —
      // the loser's insert selects no rows and it reports a conflict.
      const expect = expectSeq == null ? null : Number(expectSeq)
      const rows = await sql`with claimed as (
          update sync_states set seq = ${seq}, updated_at = now(),
            store_version = ${meta.storeVersion ?? 18}, export_version = ${meta.exportVersion ?? 4},
            chat_store = coalesce(${meta.chatStore === undefined ? null : meta.chatStore}::boolean, sync_states.chat_store)
          where id = ${id} and (${expect}::bigint is null or seq = ${expect}::bigint)
          returning seq
        ), written as (
          insert into sync_deltas (id, seq, delta)
            select ${id}, ${seq}, ${JSON.stringify(delta)}::jsonb where exists (select 1 from claimed)
            on conflict (id, seq) do update set delta = excluded.delta
            returning seq
        )
        select (select count(*) from sync_deltas d where d.id = ${id}) + 1 as delta_count from claimed`
      if (!rows.length) return null
      return Number(rows[0]?.delta_count) || 0
    },
    async bump(id, seq, meta = {}, expectSeq = null) {
      await ensure()
      const expect = expectSeq == null ? null : Number(expectSeq)
      const rows = await sql`update sync_states set seq = ${seq}, updated_at = now(),
        store_version = ${meta.storeVersion ?? 18}, export_version = ${meta.exportVersion ?? 4},
        chat_store = coalesce(${meta.chatStore === undefined ? null : meta.chatStore}::boolean, sync_states.chat_store)
        where id = ${id} and (${expect}::bigint is null or seq = ${expect}::bigint)
        returning (select count(*) from sync_deltas d where d.id = ${id}) as delta_count`
      if (!rows.length) return null
      return Number(rows[0]?.delta_count) || 0
    },
    async putChats(id, rows, seq) {
      if (!rows.length) return
      await ensure()
      // Independent rows, one round trip's worth of latency rather than one
      // per chat (a first sync can carry hundreds), at a bounded concurrency so
      // one push cannot open a connection per row at once.
      await mapLimit(rows, (row) => {
        const deleted = row.deleted === true
        const at = row.at ?? Date.now()
        const hasOrder = Array.isArray(row.order)
        const hasMeta = row.meta && typeof row.meta === 'object'
        if (deleted) {
          return sql`insert into sync_chats (id, chat_id, meta, ord, seq, at, deleted)
            values (${id}, ${row.id}, '{}'::jsonb, '[]'::jsonb, ${seq}, ${at}, true)
            on conflict (id, chat_id) do update set meta = '{}'::jsonb, ord = '[]'::jsonb, seq = excluded.seq, at = excluded.at, deleted = true`
        }
        const orderJson = JSON.stringify(hasOrder ? row.order : [])
        if (hasOrder && hasMeta) {
          const metaJson = JSON.stringify(row.meta)
          return sql`insert into sync_chats (id, chat_id, meta, ord, seq, at, deleted)
            values (${id}, ${row.id}, ${metaJson}::jsonb, ${orderJson}::jsonb, ${seq}, ${at}, false)
            on conflict (id, chat_id) do update set meta = excluded.meta, ord = excluded.ord, seq = excluded.seq, at = excluded.at, deleted = false`
        }
        if (hasOrder) {
          return sql`insert into sync_chats (id, chat_id, meta, ord, seq, at, deleted)
            values (${id}, ${row.id}, '{}'::jsonb, ${orderJson}::jsonb, ${seq}, ${at}, false)
            on conflict (id, chat_id) do update set ord = excluded.ord, seq = excluded.seq, at = excluded.at, deleted = false`
        }
        // Metadata only: keep the stored order.
        const metaJson = JSON.stringify(row.meta)
        return sql`insert into sync_chats (id, chat_id, meta, ord, seq, at, deleted)
          values (${id}, ${row.id}, ${metaJson}::jsonb, '[]'::jsonb, ${seq}, ${at}, false)
          on conflict (id, chat_id) do update set meta = excluded.meta, seq = excluded.seq, at = excluded.at, deleted = false`
      })
    },
    async putMessages(id, rows, seq) {
      if (!rows.length) return
      await ensure()
      await mapLimit(rows, (row) => {
        const deleted = row.deleted === true
        const bodyJson = JSON.stringify(deleted ? {} : (row.body ?? {}))
        const at = row.at ?? Date.now()
        if (Number.isInteger(row.ord)) {
          return sql`insert into sync_messages (id, chat_id, msg_id, body, ord, seq, at, deleted)
            values (${id}, ${row.chatId}, ${row.id}, ${bodyJson}::jsonb, ${row.ord}, ${seq}, ${at}, ${deleted})
            on conflict (id, chat_id, msg_id) do update set body = excluded.body, ord = excluded.ord, seq = excluded.seq, at = excluded.at, deleted = excluded.deleted`
        }
        // No position in this change: keep the stored one.
        return sql`insert into sync_messages (id, chat_id, msg_id, body, ord, seq, at, deleted)
          values (${id}, ${row.chatId}, ${row.id}, ${bodyJson}::jsonb, 0, ${seq}, ${at}, ${deleted})
          on conflict (id, chat_id, msg_id) do update set body = excluded.body, seq = excluded.seq, at = excluded.at, deleted = excluded.deleted`
      })
    },
    async delChats(id, chatIds, seq) {
      if (!chatIds.length) return
      await ensure()
      const at = Date.now()
      await mapLimit(chatIds.flatMap((chatId) => [
        () => sql`insert into sync_chats (id, chat_id, meta, ord, seq, at, deleted)
          values (${id}, ${chatId}, '{}'::jsonb, '[]'::jsonb, ${seq}, ${at}, true)
          on conflict (id, chat_id) do update set meta = '{}'::jsonb, ord = '[]'::jsonb, seq = excluded.seq, at = excluded.at, deleted = true`,
        // A chat tombstone carries the deletion; its message bodies are no
        // longer needed by any device that pulls the tombstone.
        () => sql`delete from sync_messages where id = ${id} and chat_id = ${chatId}`,
      ]), (write) => write())
    },
    async delChatRows(id) {
      await ensure()
      await sql`delete from sync_chats where id = ${id}`
      await sql`delete from sync_messages where id = ${id}`
    },
    async del(id) {
      await ensure()
      await sql`delete from sync_deltas where id = ${id}`
      await sql`delete from sync_snapshots where id = ${id}`
      await sql`delete from sync_chats where id = ${id}`
      await sql`delete from sync_messages where id = ${id}`
      await sql`delete from sync_states where id = ${id}`
    },
    async touch(id, at = Date.now()) {
      await ensure()
      await sql`update sync_states set updated_at = to_timestamp(${Math.floor(at / 1000)}) where id = ${id}`
    },
  }
  if (!sqlFn) neonClient = client
  return client
}

/* Whether the Neon backend is on. `SYNC_BACKEND` wins when it is set: "memory"
 * forces the in-memory store, "neon" forces the database. When it is unset,
 * the presence of DATABASE_URL decides, so local `npm run dev` (which loads
 * `.env`) and any self-hosted Node host use Neon with only a connection string,
 * while a deployment without the secret stays in memory. */
export function neonSyncEnabled(env = process.env) {
  const mode = String(env?.SYNC_BACKEND ?? '').trim().toLowerCase()
  if (mode === 'memory') return false
  if (mode === 'neon') return true
  return Boolean(String(env?.DATABASE_URL ?? '').trim())
}

export async function syncBackend(env = process.env) {
  if (!neonSyncEnabled(env)) return memStore()
  if (!String(env?.DATABASE_URL || '').trim()) return memStore()
  try {
    return await neonStore(env)
  } catch (error) {
    // DATABASE_URL is set: silently falling back to the in-memory store here
    // would split sync data across devices, so surface the failure instead.
    const e = Error(`Sync database is unavailable: ${redact(error?.message)}`)
    e.code = 'sync_unavailable'
    e.status = 503
    console.error(`[sync] database unavailable: ${redact(error?.message)}`)
    throw e
  }
}

export { safeEqual }
