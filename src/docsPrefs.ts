/* Lightweight document preference types and text truncation helper.
 * Kept separate from src/docs.ts so the fflate/PDF/Office extractors stay off
 * the initial entry bundle until a user actually attaches a document. */

export type OcrMode = 'off' | 'auto' | 'always'
export type DocPrefs = {
  pdfText: boolean
  office: boolean
  archives: boolean
  ocr: OcrMode
  ocrEp: string
  ocrModel: string
}

/** Fixed text budgets: 60k characters per document, 500k across one message. */
export const DOC_PER_FILE_CHARS = 60000
export const DOC_TOTAL_CHARS = 500000

export const BLANK_DOCS: DocPrefs = {
  pdfText: true,
  office: true,
  archives: true,
  ocr: 'auto',
  ocrEp: '',
  ocrModel: '',
}

export const normDocs = (v: any): DocPrefs => ({
  pdfText: v?.pdfText !== false,
  office: v?.office !== false,
  archives: v?.archives !== false,
  ocr: v?.ocr === 'always' ? 'always' : v?.ocr === 'off' ? 'off' : 'auto',
  ocrEp: typeof v?.ocrEp === 'string' ? v.ocrEp : '',
  ocrModel: typeof v?.ocrModel === 'string' ? v.ocrModel : '',
})

/** Fit a long document within `maxChars`, keeping opening + conclusion on
 *  paragraph/line boundaries and marking truncation explicitly. */
export function fitDoc(text: string, maxChars: number): { text: string; truncated: boolean; kept: number; total: number } {
  const t = String(text ?? '')
  const total = t.length
  if (total <= maxChars) return { text: t, truncated: false, kept: total, total }
  const reserve = 120
  const usable = Math.max(20, maxChars - reserve)
  const headBudget = Math.floor(usable * 0.72)
  const tailBudget = usable - headBudget
  let headEnd = headBudget
  const header = t.lastIndexOf('\n#', headBudget)
  const line = t.lastIndexOf('\n', headBudget)
  if (header > headBudget * 0.4) headEnd = header + 1
  else if (line > headBudget * 0.5) headEnd = line
  let tailStart = Math.max(headEnd, total - tailBudget)
  const nextLine = t.indexOf('\n', tailStart)
  if (nextLine >= 0 && nextLine < tailStart + 200) tailStart = nextLine + 1
  const head = t.slice(0, headEnd).trimEnd()
  const tail = t.slice(tailStart).trimStart()
  const kept = head.length + tail.length
  const marker = `\n[truncated: kept ${kept.toLocaleString()} of ${total.toLocaleString()} characters; the middle was omitted]\n`
  return { text: `${head}\n${marker}${tail}`, truncated: true, kept, total }
}
