/* One id source for persisted records: chats, messages, project files and
 * widgets. Eight base36 characters keep ids cheap inside the encrypted sync
 * envelope, while crypto randomness avoids the `Math.random()`/`Date` pair the
 * two old copies used (which also gave project files a different shape). */
type RandomSource = { getRandomValues?: (bytes: Uint8Array) => Uint8Array } | null

export const uid = (source: RandomSource = globalThis.crypto as RandomSource): string => {
  const bytes = new Uint8Array(5)
  if (source?.getRandomValues) source.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  let n = 0
  for (const b of bytes) n = n * 256 + b
  return n.toString(36).padStart(8, '0')
}
