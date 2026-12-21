/* Release durable attachment bytes when chats or branches go away.
 *
 * A conversation is a tree: inactive continuations live in `chat.fork.paths`
 * and `msg.fork.paths` at any depth. Saved copies strip attachment bytes (see
 * lean.ts) and rely on the blob store, so cleanup must walk the whole tree:
 * dropping only the live path leaves deleted branches' files in IndexedDB and
 * OPFS with nothing left to reference them. */

import { dropAttachmentBytes } from './boot'

type BlobMsg = { id: string; att?: Array<{ name: string; kind: string }>; fork?: { paths?: BlobMsg[][] } }
type BlobChat = { msgs?: BlobMsg[]; fork?: { paths?: BlobMsg[][] } }

/** Every message in a chat, including inactive branch paths at any depth. */
export function chatMessages(chat: BlobChat): BlobMsg[] {
  const out: BlobMsg[] = []
  const seen = new Set<unknown>()
  const walk = (msg: BlobMsg | null | undefined) => {
    if (!msg || typeof msg !== 'object' || seen.has(msg)) return
    seen.add(msg)
    out.push(msg)
    for (const path of msg.fork?.paths ?? []) for (const m of path) walk(m)
  }
  for (const path of chat.fork?.paths ?? []) for (const m of path) walk(m)
  for (const m of chat.msgs ?? []) walk(m)
  return out
}

/** Drop the durable attachment bytes for every message in the given chats. */
export async function dropChatAttachmentBlobs(chats: BlobChat[]): Promise<void> {
  const msgs: BlobMsg[] = []
  const seen = new Set<string>()
  for (const chat of chats) {
    for (const m of chatMessages(chat)) {
      if (typeof m.id !== 'string' || !m.id || seen.has(m.id) || !m.att?.length) continue
      seen.add(m.id)
      msgs.push(m)
    }
  }
  if (msgs.length) await dropAttachmentBytes(msgs).catch(() => {})
}
