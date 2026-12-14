/* The context receipt: what one request is made of, part by part.
 *
 * The token breakdown apportions reported usage after a reply. The receipt
 * is the same idea before the reply (or frozen onto it): each part with its
 * size, why it is there, and what was trimmed away to fit. Parts that are
 * the reader's own doing (a pinned reply, recalled memories, project files,
 * the compaction handoff, the recall catalogue) can be switched off for the
 * next send, so the receipt doubles as a small experiment instead of a
 * report you can only read.
 */

export type ReceiptRowId =
  | 'system' | 'skills' | 'tools' | 'pinned' | 'memory' | 'project'
  | 'compaction' | 'recall' | 'history' | 'docs' | 'prompt' | 'trimmed'

export type ReceiptRow = {
  id: ReceiptRowId
  label: string
  tokens: number
  /** Why this part is in the request, in one plain line. */
  why: string
  excludable: boolean
  excluded?: boolean
}

export type ReceiptSegment = {
  id: ReceiptRowId
  label: string
  why: string
  /** Estimated tokens, or characters when `chars` is set. */
  tokens?: number
  chars?: number
  excludable?: boolean
}

export type ReceiptInput = {
  segments: ReceiptSegment[]
  charsPerToken?: number
  /** Row ids switched off for this send. */
  excluded?: readonly string[]
  /** Estimated tokens dropped to fit the budget. Shown for information;
   *  trimmed text travelled in no request, so it adds nothing to the total. */
  trimmedTokens?: number
}

const LABELS: Record<ReceiptRowId, string> = {
  system: 'System prompt',
  skills: 'Skills',
  tools: 'Tool definitions',
  pinned: 'Pinned reply',
  memory: 'Memories',
  project: 'Project files',
  compaction: 'Compaction handoff',
  recall: 'Earlier tool results list',
  history: 'Conversation',
  docs: 'Attached files',
  prompt: 'Your message',
  trimmed: 'Trimmed to fit',
}

export const RECEIPT_EXCLUDABLE: ReceiptRowId[] = ['pinned', 'memory', 'project', 'compaction', 'recall', 'skills', 'tools']

/** Build receipt rows from measured segments. Sizes are estimates on the
 *  same scale the context meter uses. Zero-size parts are dropped, except
 *  the trimmed note when something was actually cut. */
export function buildReceipt({ segments, charsPerToken = 4, excluded = [], trimmedTokens = 0 }: ReceiptInput): ReceiptRow[] {
  const cpt = Math.min(10, Math.max(1, Math.floor(Number(charsPerToken) || 4)))
  const off = new Set(excluded)
  const rows: ReceiptRow[] = []
  for (const seg of segments) {
    const tokens = seg.tokens != null
      ? Math.max(0, Math.round(Number(seg.tokens) || 0))
      : seg.chars != null && seg.chars > 0
        ? Math.ceil(seg.chars / cpt)
        : 0
    if (tokens <= 0) continue
    const excludable = seg.excludable === true
    rows.push({
      id: seg.id,
      label: seg.label || LABELS[seg.id],
      tokens,
      why: seg.why,
      excludable,
      ...(excludable && off.has(seg.id) ? { excluded: true } : {}),
    })
  }
  const trimmed = Math.max(0, Math.round(Number(trimmedTokens) || 0))
  if (trimmed > 0) {
    rows.push({
      id: 'trimmed',
      label: LABELS.trimmed,
      tokens: trimmed,
      why: 'Older messages left out of this request to fit the context limit. They stay in the chat.',
      excludable: false,
    })
  }
  return rows
}

/** Tokens the request itself will carry: every row except the trimmed note
 *  and the rows switched off for this send. */
export function receiptTotal(rows: readonly ReceiptRow[]): number {
  return rows.reduce((n, r) => (r.id === 'trimmed' || r.excluded ? n : n + r.tokens), 0)
}

export const receiptHas = (rows: readonly ReceiptRow[] | undefined, id: ReceiptRowId): boolean =>
  !!rows?.some((r) => r.id === id && !r.excluded)

/** Toggle one excludable row in an exclusion list, keeping a clean array. */
export function toggleReceiptSkip(current: readonly string[] | undefined, id: string): string[] {
  const list = [...(current ?? [])]
  const at = list.indexOf(id)
  if (at >= 0) list.splice(at, 1)
  else list.push(id)
  return list
}

export const normReceiptRows = (value: unknown): ReceiptRow[] | undefined => {
  if (!Array.isArray(value)) return undefined
  const rows = value.filter((r): r is ReceiptRow =>
    !!r && typeof r === 'object'
    && typeof (r as ReceiptRow).id === 'string'
    && typeof (r as ReceiptRow).label === 'string'
    && typeof (r as ReceiptRow).tokens === 'number'
    && Number.isFinite((r as ReceiptRow).tokens)
    && (r as ReceiptRow).tokens > 0)
    .map((r) => ({
      id: r.id, label: r.label, tokens: Math.round(r.tokens),
      why: typeof r.why === 'string' ? r.why : '',
      excludable: r.excludable === true,
      ...(r.excluded === true ? { excluded: true } : {}),
    }))
  return rows.length ? rows : undefined
}
