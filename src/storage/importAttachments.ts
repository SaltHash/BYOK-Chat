/* Store attachment bytes carried by imported or restored chats.
 *
 * A saved copy strips attachment bytes (storage/lean.ts) and restores them
 * from the durable blob store on boot. Imported chats arrive with the bytes
 * inline, so they must be written to that blob store before the next persist
 * write drops them from the chat copy. */

import { persistAttachmentBytes } from './boot'

type ImportedAtt = { name: string; data?: string; text?: string }
type ImportedMsg = { id?: unknown; att?: unknown; fork?: { paths?: unknown } }
type ImportedChat = { msgs?: unknown; fork?: { paths?: unknown } }

const isAtt = (v: unknown): v is ImportedAtt =>
  !!v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string'

/** Keep the array positions: blob ids include the attachment index. */
const attSlots = (value: unknown): ImportedAtt[] =>
  Array.isArray(value) ? value.map((a) => (isAtt(a) ? a : { name: '' })) : []

const hasBytes = (att: ImportedAtt[]): boolean => att.some((a) => !!a.data || !!a.text)

/** Collect messages in a chat tree that carry attachment bytes, including
 *  inactive branch paths at any depth. Pure. */
export function messagesWithAttachmentBytes(chats: readonly unknown[]): { id: string; att: ImportedAtt[] }[] {
  const out: { id: string; att: ImportedAtt[] }[] = []
  const seen = new Set<string>()
  const visitMsg = (value: unknown): void => {
    if (!value || typeof value !== 'object') return
    const m = value as ImportedMsg
    const att = attSlots(m.att)
    if (typeof m.id === 'string' && m.id && !seen.has(m.id) && hasBytes(att)) {
      seen.add(m.id)
      out.push({ id: m.id, att })
    }
    const fork = m.fork && typeof m.fork === 'object' ? m.fork : null
    for (const path of Array.isArray(fork?.paths) ? fork.paths : []) {
      if (Array.isArray(path)) for (const msg of path) visitMsg(msg)
    }
  }
  for (const value of chats) {
    if (!value || typeof value !== 'object') continue
    const chat = value as ImportedChat
    for (const msg of Array.isArray(chat.msgs) ? chat.msgs : []) visitMsg(msg)
    const fork = chat.fork && typeof chat.fork === 'object' ? chat.fork : null
    for (const path of Array.isArray(fork?.paths) ? fork.paths : []) {
      if (Array.isArray(path)) for (const msg of path) visitMsg(msg)
    }
  }
  return out
}

/** Write every inline attachment byte in the given chats to durable storage.
 *  Returns how many attachment payloads were written. */
export async function persistImportedAttachmentBytes(chats: readonly unknown[]): Promise<number> {
  const found = messagesWithAttachmentBytes(chats)
  let count = 0
  for (const item of found) count += item.att.filter((a) => !!a.data || !!a.text).length
  await Promise.all(found.map(({ id, att }) => persistAttachmentBytes(id, att).catch(() => {})))
  return count
}
