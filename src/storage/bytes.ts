/* One UTF-8 byte counter for every wire budget. A single encoder avoids
 * rebuilding one per call and keeps byte accounting identical between the
 * chunk sizer, the delta pre-check and the sync envelope. */
const encoder = new TextEncoder()

export const utf8Bytes = (text: string): number => encoder.encode(text).length

export const jsonBytes = (value: unknown): number => utf8Bytes(JSON.stringify(value))
