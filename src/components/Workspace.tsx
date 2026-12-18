import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, ChevronRight, ChevronDown, ChevronUp, Download, ExternalLink, Eye, Maximize2, Minimize2, FileCode, FileJson, FileText, Globe, Image, Music, Video, Braces, Terminal, Database, Cog, Hash, LayoutTemplate, Files, Folder, FolderOpen, Pencil, X, Diff as DiffIcon, Trash2, Send, Share2, Save, RotateCcw, Search, TriangleAlert, type LucideIcon } from 'lucide-react'
import { strToU8, zipSync } from 'fflate'
import { useS, uid, type Msg } from '../store'
import { clampWorkspaceSplit } from '../layout'
import type { ToolCall } from '../engine'
import { Md } from './Md'
import { Area, Btn, Checkbox, Confirm, Dialog, Field, Input, Modal, SearchInput, Seg, Sel, Toggle, cx } from './ui'
import { extractPdfText } from '../docs'
import { buildZipEntries, workspaceLines, workspaceSize, workspaceBytes, isBinaryWorkspaceFile, buildFolderTree, expandedFoldersForPath, findWritingPath, groupWorkspaceVersions, sanitizePath, zipFilename, diffLines, diffStat, changedFilesBetween, sanitizeHtmlPreview, buildRunnablePreview, RUN_PREVIEW_SANDBOX, previewKindFor, highlightLanguageFor, parseCsvPreview, isTruncatedContent, fileChangeStats, searchWorkspaceFiles, replaceWorkspaceFiles, type Workspace, type WorkspaceFile, type WorkspaceRevision, type WorkspaceReplaceResult, type FileChangeStat } from '../workspace'
import { blobGet } from '../storage/durable'

const fence = (lang: string, code: string) => {
  const runs = code.match(/`{3,}/g)
  const n = runs ? Math.max(...runs.map((x) => x.length)) + 1 : 3
  const f = '`'.repeat(n)
  return `${f}${lang || 'text'}\n${code}\n${f}`
}
const base = (p: string) => sanitizePath(p).split('/').pop() || 'file.txt'

const fileIconMap: Record<string, LucideIcon> = {
  js: FileCode, ts: FileCode, jsx: FileCode, tsx: FileCode, mjs: FileCode,
  json: FileJson, yaml: Braces, yml: Braces,
  html: Globe, htm: Globe,
  css: LayoutTemplate, scss: LayoutTemplate, sass: LayoutTemplate, less: LayoutTemplate,
  md: FileText, txt: FileText,
  png: Image, jpg: Image, jpeg: Image, gif: Image, svg: Image, webp: Image, bmp: Image,
  mp3: Music, wav: Music, ogg: Music,
  mp4: Video, mov: Video, avi: Video, webm: Video,
  py: Terminal, sh: Terminal, bash: Terminal, zsh: Terminal,
  sql: Database, sqlite: Database,
  xml: Braces, ini: Cog, config: Cog, conf: Cog, env: Hash,
  log: FileText, csv: Database, tsv: Database,
}

export function fileIconFor(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return fileIconMap[ext] ?? FileText
}
/** Accent color for file icons (single token, replaces per-extension helper). */
export const FILE_ICON_COLOR = 'var(--ac)'
export const saveBlob = (name: string, blob: Blob) => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 999)
}

export function useWorkspaceFiles(msg: Msg, live?: ToolCall[], workspace?: Workspace, selectedRevisionId?: string | null) {
  const finalCalls = useMemo(() => (msg.toolRounds ?? []).flatMap((r) => r.calls).filter((c) => c.name === 'workspace_upsert'), [msg.toolRounds])
  const liveCalls = useMemo(() => (live ?? []).filter((c) => c.name === 'workspace_upsert'), [live])
  const groups = useMemo(() => {
    const done = new Set(finalCalls.map((c) => c.id))
    const pending = liveCalls.filter((c) => !c.id || !done.has(c.id))
    return groupWorkspaceVersions([...finalCalls, ...pending.map((c) => ({ ...c }))])
  }, [finalCalls, liveCalls])
  const isLive = liveCalls.length > 0
  return { groups, isLive }
}

const bytesOfB64 = (b64: string): Uint8Array => {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/* A project download includes generated binaries: a PDF a run produced is
 * part of the project, and quietly leaving it out of the zip would be worse
 * than the little extra work of reading its bytes back from blob storage. */
export async function downloadAllFiles(groups: { path: string; versions: { action: string; content: string; blobId?: string }[] }[], edits: Record<string, { content: string }[]>, workspaceName?: string) {
  const latest = (path: string) => {
    const g = groups.find((x) => x.path === path)!
    const all = [...g.versions, ...((edits[path] ?? []).map((e) => ({ action: 'update', content: e.content, blobId: undefined })))]
    return all[all.length - 1]
  }
  const files = groups.filter((g) => {
    const all = [...g.versions, ...(edits[g.path] ?? []).map((e) => ({ action: 'update', content: e.content, blobId: undefined }))]
    return all[all.length - 1].action !== 'delete'
  }).map((g) => ({ path: g.path, ...latest(g.path) }))
  if (!files.length) return
  const rootName = workspaceName ? workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'project' : ''
  const entries = buildZipEntries(files)
  const zipPaths = entries.map((e, i) => ({ ...e, path: rootName ? `${rootName}/${e.path}` : e.path, blobId: files[i]?.blobId }))
  const obj: Record<string, Uint8Array> = {}
  for (const e of zipPaths) {
    if (e.blobId) {
      const raw = await blobGet(e.blobId).catch(() => null)
      try { const v = JSON.parse(raw ?? ''); if (typeof v?.b64 === 'string') { obj[e.path] = bytesOfB64(v.b64); continue } } catch { /* fall through to an empty entry */ }
    }
    obj[e.path] = strToU8(e.content ?? '')
  }
  saveBlob(`${rootName || zipFilename(entries).replace(/\.zip$/, '')}.zip`, new Blob([zipSync(obj)], { type: 'application/zip' }))
}

/** Size label for a file row: a binary has no lines, so it reports its bytes. */
const fileMeta = (f: { content: string; blobId?: string; size?: number; mime?: string }) =>
  isBinaryWorkspaceFile(f)
    ? (f.size != null ? workspaceBytes(f.size) : (f.mime ?? 'binary'))
    : `${workspaceLines(f.content)} lines`

/** Load a generated file's bytes from local blob storage. */
function useBinaryData(blobId?: string): { b64: string | null; missing: boolean } {
  const [b64, setB64] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    setB64(null)
    setMissing(false)
    if (!blobId) { setMissing(true); return }
    let live = true
    void blobGet(blobId).then((raw) => {
      if (!live) return
      try {
        const v = JSON.parse(raw ?? '')
        if (typeof v?.b64 === 'string') setB64(v.b64)
        else setMissing(true)
      } catch { setMissing(true) }
    }).catch(() => { if (live) setMissing(true) })
    return () => { live = false }
  }, [blobId])
  return { b64, missing }
}

/** A PDF shown the way any other file's preview is: in the panel body, in the
 *  pop-out window, or full screen. The browser's own viewer draws the pages;
 *  a blob URL is used because a large data: URL is refused in a frame. */
export function PdfPreview({ data, title }: { data?: string | null; title: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!data) { setUrl(null); return }
    let made = ''
    try {
      made = URL.createObjectURL(new Blob([bytesOfB64(data) as BlobPart], { type: 'application/pdf' }))
      setUrl(made)
    } catch { setUrl(null) }
    return () => { if (made) URL.revokeObjectURL(made) }
  }, [data])
  if (!url) return <p className="p-4 text-sm text-mu">{data ? 'This PDF could not be opened for preview.' : 'Opening the PDF…'}</p>
  return <iframe title={`PDF: ${title}`} src={url} className="min-h-64 w-full flex-1 border-0 bg-white" />
}

/** The Code tab of a PDF: its text layer, for reading or copying the words
 *  without the page layout. Rendered only when that tab is open. */
export function PdfText({ b64 }: { b64: string | null }) {
  const parsed = useMemo(() => {
    if (!b64) return null
    try { return extractPdfText(bytesOfB64(b64)) } catch { return { text: '', pages: 0 } }
  }, [b64])
  if (!b64) return <p className="px-4 py-3 text-sm text-mu">Opening the PDF…</p>
  const text = parsed?.text ?? ''
  if (!text.trim()) return <p className="px-4 py-3 text-sm text-mu">This PDF has no text layer to show. Open Preview to read its pages.</p>
  const clipped = text.length > 200000 ? `${text.slice(0, 200000)}\n\n[text cut at 200,000 characters]` : text
  return (
    <div className="px-4 py-3">
      <p className="mb-2 text-xs text-mu">Extracted text{parsed?.pages ? ` · ${parsed.pages} page${parsed.pages === 1 ? '' : 's'}` : ''}{text.length > 200000 ? ' · cut at 200,000 characters' : ''}</p>
      <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-6">{clipped}</pre>
    </div>
  )
}

/** A PDF cannot be compared line by line; the Diff tab says what changed in
 *  the terms a binary actually has: added, unchanged, or replaced by size. */
export function BinaryDiff({ file, base, baseName }: { file: WorkspaceFile; base?: WorkspaceFile | null; baseName?: string }) {
  const size = (f: WorkspaceFile) => (f.size != null ? workspaceBytes(f.size) : (f.mime ?? 'binary'))
  if (!base) return <p className="px-4 py-3 text-sm text-mu">Added in this revision · {size(file)}.</p>
  if (base.blobId === file.blobId) return <p className="px-4 py-3 text-sm text-mu">No changes since {baseName ? `“${baseName}”` : 'the earlier revision'}.</p>
  return <p className="px-4 py-3 text-sm text-mu">Replaced in this revision · {size(base)} → {size(file)}.</p>
}

/** A generated file with no rich preview (an archive, a font): a card that
 *  names it and hands over its bytes. */
export function BinaryFileView({ file }: { file: WorkspaceFile }) {
  const { b64, missing } = useBinaryData(file.blobId)
  if (missing) return <p className="px-4 py-3 text-sm text-mu">This file's contents are no longer in local storage.</p>
  if (!b64) return <div aria-label="Loading file" className="mx-4 my-3 h-40 animate-pulse rounded-xl bg-surf" />
  const name = sanitizePath(file.path).split('/').pop() || 'file'
  const mime = file.mime || 'application/octet-stream'
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-6">
      <div className="w-full max-w-md rounded-xl border border-bor bg-surf p-6 text-center">
        <span className="mx-auto grid size-12 place-items-center rounded-xl bg-bg text-ac"><FileText size={22} /></span>
        <p className="mt-3 break-words font-mono text-sm">{name}</p>
        <p className="mt-1 text-xs text-mu">{mime}{file.size != null ? ` · ${workspaceBytes(file.size)}` : ''}</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <a href={`data:${mime};base64,${b64}`} download={name} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-bor bg-bg px-3 py-1.5 text-sm font-medium transition-colors hover:bg-hov"><Download size={14} />Download</a>
        </div>
      </div>
    </div>
  )
}

/* Line diff renderer (shared by the per-file Diff tab and compare mode). */
export function DiffView({ oldText, newText, maxLines = 2000 }: { oldText: string; newText: string; maxLines?: number }) {
  const lines = useMemo(() => diffLines(oldText, newText), [oldText, newText])
  const { added, removed } = diffStat(lines)
  const shown = lines.slice(0, maxLines)
  if (!added && !removed) return <p className="px-4 py-3 text-sm text-mu">No changes.</p>
  return (
    <div className="py-2 font-mono text-xs leading-5">
      <p className="px-4 pb-2 text-mu">+{added} −{removed}</p>
      {shown.map((l, i) => (
        <div key={i} className={cx('flex gap-2 overflow-x-auto whitespace-pre px-4', l.type === 'add' && 'bg-ac/10 text-tx', l.type === 'del' && 'bg-er/10 text-tx', l.type === 'same' && 'text-mu')}>
          <span aria-hidden="true" className="w-3 shrink-0 select-none text-mu">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>
          <span className="min-w-0">{l.text || ' '}</span>
        </div>
      ))}
      {lines.length > shown.length && <p className="px-4 pt-2 text-mu">Showing {shown.length} of {lines.length} changed lines.</p>}
    </div>
  )
}

/* Rich previews: sandboxed HTML iframe (static or runnable), rendered Markdown,
 *  SVG image, CSV table, and the browser's PDF viewer. */
type RunPreviewIssue = { message: string; source?: string; line?: number; col?: number; stack?: string }

export function FilePreview({ path, language, content, data, files, onAskFix }: {
  path: string; language: string; content: string; /** Base64 bytes for a binary preview (a PDF). */ data?: string | null
  /** All text files of the revision, so Run can inline local scripts and styles. */
  files?: { path: string; content: string; blobId?: string }[]
  /** Offer "Ask AI to fix" when the runnable preview reports runtime errors. */
  onAskFix?: (issues: RunPreviewIssue[]) => void
}) {
  const kind = previewKindFor(path, language)
  const [svgUrl, setSvgUrl] = useState<string | null>(null)
  const [runMode, setRunMode] = useState(false)
  const [runNonce, setRunNonce] = useState(0)
  const [issues, setIssues] = useState<RunPreviewIssue[]>([])
  const frameRef = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    if (kind !== 'svg') return
    const url = URL.createObjectURL(new Blob([content], { type: 'image/svg+xml' }))
    setSvgUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [kind, content])
  useEffect(() => { setRunMode(false); setIssues([]) }, [path])
  const runnable = useMemo(
    () => (kind === 'html' ? buildRunnablePreview(path, files?.length ? files : [{ path, content }]) : null),
    [kind, path, files, content],
  )
  useEffect(() => {
    if (kind !== 'html' || !runMode) return
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return
      const d = event.data as Record<string, unknown> | null
      if (!d || typeof d !== 'object' || d.source !== 'byok-workspace-run') return
      if (d.type !== 'error' && d.type !== 'console') return
      const message = typeof d.message === 'string' ? d.message.trim().slice(0, 600) : ''
      if (!message) return
      const next: RunPreviewIssue = {
        message,
        ...(typeof d.source === 'string' && d.source ? { source: d.source.slice(0, 300) } : {}),
        ...(typeof d.line === 'number' && d.line > 0 ? { line: Math.round(d.line) } : {}),
        ...(typeof d.col === 'number' && d.col > 0 ? { col: Math.round(d.col) } : {}),
        ...(typeof d.stack === 'string' && d.stack ? { stack: d.stack.slice(0, 1200) } : {}),
      }
      setIssues((prev) => {
        const key = `${next.message}\u0000${next.source ?? ''}\u0000${next.line ?? 0}`
        if (prev.some((x) => `${x.message}\u0000${x.source ?? ''}\u0000${x.line ?? 0}` === key)) return prev
        return [...prev, next].slice(-30)
      })
    }
    addEventListener('message', onMessage)
    return () => removeEventListener('message', onMessage)
  }, [kind, runMode])
  if (kind === 'pdf') return <PdfPreview data={data} title={path} />
  /* Every preview is a flex child of the panel body (or of the pop-out
     window), so the frame takes the space it is given instead of collapsing
     to its min-height, and a small margin keeps it off the toolbar above. */
  if (kind === 'html') {
    const showIssues = runMode && issues.length > 0
    return (
      <div className="flex min-h-0 flex-1 flex-col p-3">
        <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
          <Seg kind="tabs" size="sm" label="Preview mode" v={runMode ? 'run' : 'static'} set={(v) => { setRunMode(v === 'run'); setIssues([]) }}
            opts={[['static', 'Static'], ['run', 'Run']] as ['static' | 'run', string][]} />
          {runMode ? (
            <>
              <Btn sm icon={RotateCcw} title="Run the page again, starting from fresh state" onClick={() => { setIssues([]); setRunNonce((n) => n + 1) }} />
              <span className="min-w-0 truncate text-xs text-mu" title="Scripts run in a sandbox with no network access. The app's own .js and .css files are inlined.">
                Offline sandbox{runnable?.inlined.length ? ` · ${runnable.inlined.length} file${runnable.inlined.length === 1 ? '' : 's'} inlined` : ''}{runnable?.missing.length ? ` · ${runnable.missing.length} missing` : ''}
              </span>
            </>
          ) : (
            <span className="min-w-0 text-xs text-mu">Scripts and forms are off. Switch to Run to execute the page offline.</span>
          )}
        </div>
        {runMode ? (
          <iframe
            key={`${path}:${runNonce}`}
            ref={frameRef}
            title={`Running ${path}`}
            sandbox={RUN_PREVIEW_SANDBOX}
            srcDoc={runnable?.document ?? ''}
            className="min-h-64 w-full flex-1 rounded-lg border border-bor bg-white"
          />
        ) : (
          <iframe title={`Preview of ${path}`} sandbox="" srcDoc={sanitizeHtmlPreview(content)} className="min-h-64 w-full flex-1 rounded-lg border border-bor bg-white" />
        )}
        {runMode && runnable?.missing.length ? (
          <p className="mt-2 shrink-0 text-xs text-mu">Not found while inlining: {runnable.missing.slice(0, 4).join(', ')}{runnable.missing.length > 4 ? ` +${runnable.missing.length - 4} more` : ''}</p>
        ) : null}
        {showIssues && (
          <div role="status" className="mt-2 max-h-44 shrink-0 overflow-y-auto rounded-lg border border-er/30 bg-er/10 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <TriangleAlert size={13} className="shrink-0 text-er" aria-hidden="true" />
              <span className="font-medium text-er">{issues.length} runtime issue{issues.length === 1 ? '' : 's'}</span>
              {onAskFix && (
                <Btn sm v="soft" title="Send these errors to the model so it can find and fix the cause" onClick={() => onAskFix(issues)} className="ml-auto">Ask AI to fix</Btn>
              )}
            </div>
            <ul className="mt-1.5 space-y-1 font-mono text-[11px] leading-4 text-mu">
              {issues.slice(-12).map((x, i) => (
                <li key={`${i}-${x.message}`} className="break-words">
                  {x.message}{x.source ? <span className="text-mu/70"> · {x.source}{x.line ? `:${x.line}${x.col ? `:${x.col}` : ''}` : ''}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    )
  }
  if (kind === 'svg' && svgUrl) {
    return <div className="grid min-h-64 flex-1 place-items-center overflow-auto rounded-lg border border-bor bg-white m-3"><img src={svgUrl} alt={path} className="max-h-full max-w-full p-4" /></div>
  }
  if (kind === 'markdown') {
    return <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3"><Md t={content} /></div>
  }
  if (kind === 'csv') {
    const rows = parseCsvPreview(content)
    if (!rows.length) return <p className="px-4 py-3 text-sm text-mu">No rows to preview.</p>
    return (
      <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
        <table className="w-full border-collapse text-xs">
          <thead><tr>{rows[0].map((c, i) => <th key={i} className="border border-bor bg-surf px-2 py-1 text-left font-semibold">{c}</th>)}</tr></thead>
          <tbody>{rows.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="border border-bor px-2 py-1">{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    )
  }
  return null
}

/* A preview can leave the split panel entirely: popped out as a floating,
 *  resizable window, or opened straight into that window's full-screen state.
 *  Both entry points render this one shell so they cannot drift apart. */
function PreviewWindow({ path, language, content, data, files, onAskFix, startFull = false, close }: {
  path: string; language: string; content: string; data?: string | null
  files?: { path: string; content: string; blobId?: string }[]
  onAskFix?: (issues: RunPreviewIssue[]) => void
  startFull?: boolean; close: () => void
}) {
  const [full, setFull] = useState(startFull)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const panel = useRef<HTMLDivElement>(null)

  /* Pointer capture keeps a drag alive over the preview's own iframe, which
     would otherwise swallow the moves. */
  const track = (e: ReactPointerEvent<HTMLElement>, move: (ev: PointerEvent) => void) => {
    const node = e.currentTarget
    node.setPointerCapture(e.pointerId)
    const end = () => {
      node.removeEventListener('pointermove', move)
      node.removeEventListener('pointerup', end)
      node.removeEventListener('pointercancel', end)
    }
    node.addEventListener('pointermove', move)
    node.addEventListener('pointerup', end)
    node.addEventListener('pointercancel', end)
  }

  /* Drag by the title bar, like a desktop window. The bar's own buttons keep
     their clicks. */
  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (full || (e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    const from = { x: e.clientX - pos.x, y: e.clientY - pos.y }
    track(e, (ev) => setPos({ x: ev.clientX - from.x, y: ev.clientY - from.y }))
  }

  /* Resize from the bottom-right grip. The window opens at its CSS size, so
     the first drag measures what is already on screen. */
  const grab = (e: ReactPointerEvent<HTMLDivElement>) => {
    const node = panel.current
    if (!node) return
    e.preventDefault()
    const rect = node.getBoundingClientRect()
    const from = { x: e.clientX, y: e.clientY }
    track(e, (ev) => setSize({
      w: Math.max(320, Math.round(rect.width + ev.clientX - from.x)),
      h: Math.max(240, Math.round(rect.height + ev.clientY - from.y)),
    }))
  }

  return createPortal(
    <Modal close={close} blur={false} opacity={30} label={`Preview of ${path}`}>
      <div
        ref={panel}
        style={full ? undefined : { transform: `translate(${pos.x}px, ${pos.y}px)`, width: size?.w, height: size?.h }}
        className={cx(
          'flex flex-col overflow-hidden bg-bg',
          full
            ? 'fixed inset-0 z-[51]'
            : 'relative h-[min(78dvh,760px)] w-[min(92vw,1040px)] min-h-60 min-w-80 rounded-xl border border-bor shadow-2xl',
        )}
      >
        <div onPointerDown={drag} style={full ? undefined : { cursor: 'grab', touchAction: 'none' }} className="flex shrink-0 items-center gap-2 border-b border-bor px-3 py-2">
          <Globe size={14} className="shrink-0 text-ac" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{path}</span>
          <Btn sm icon={full ? Minimize2 : Maximize2} title={full ? 'Restore window' : 'Full screen'} onClick={() => setFull(!full)} />
          <Btn sm icon={X} title="Close preview" onClick={close} />
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <FilePreview path={path} language={language} content={content} data={data} files={files} onAskFix={onAskFix} />
        </div>
        {!full && (
          /* Pointer-only, like a desktop window's corner; keyboard users reach
             the same sizes through the full-screen button. */
          <div aria-hidden="true" title="Resize" onPointerDown={grab} style={{ touchAction: 'none' }}
            className="absolute bottom-0 right-0 z-10 size-4 cursor-nwse-resize">
            <span className="pointer-events-none absolute bottom-1 right-1 size-2.5 rounded-br-[3px] border-b-2 border-r-2 border-mu/60" />
          </div>
        )}
      </div>
    </Modal>,
    document.body,
  )
}

/* Optional GitHub Gist export: plain fetch with the user's own token
 * (BYOK-style, stored only in this browser). No new dependencies. */
export async function exportGist(token: string, description: string, pub: boolean, files: { path: string; content: string }[]): Promise<string> {
  const t = token.trim()
  if (!t) throw Error('Paste a GitHub personal access token (classic, gist scope) first.')
  if (!files.length) throw Error('Nothing to share.')
  const r = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${t}`, 'content-type': 'application/json' },
    body: JSON.stringify({ description: description || 'Workspace export', public: pub, files: Object.fromEntries(files.map((f) => [f.path.replace(/\//g, '-'), { content: f.content }])) }),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw Error(data?.message ? `GitHub: ${data.message}` : `GitHub returned HTTP ${r.status}.`)
  if (typeof data?.html_url !== 'string') throw Error('GitHub returned an unexpected response.')
  return data.html_url
}

/* Shared folder/file tree used by both the workspace card and the side panel.
 * `variant` preserves each caller's styling; recursion + sorting live here once.
 * `stats` turns each changed file's line count into the diff badge beside it. */
export function WorkspaceFileTree<T extends { path: string; content: string; blobId?: string; size?: number; mime?: string }>({
  tree, expanded, selectedPath, onToggle, onSelect, variant = 'tile', stats,
}: {
  tree: Record<string, { files: T[]; folders: Set<string> }>
  expanded: Record<string, boolean>
  selectedPath: string | null
  onToggle: (path: string) => void
  onSelect: (path: string) => void
  variant?: 'tile' | 'panel'
  stats?: Record<string, FileChangeStat>
}) {
  const renderFolder = (path: string, depth = 0): React.ReactNode => {
    const node = tree[path]
    if (!node) return null
    const isExpanded = expanded[path] ?? false
    const displayName = path === '/' ? 'Root' : path.split('/').pop() || ''
    const indent = depth * 16
    const showButton = path !== '/'
    return (
      <div key={path} className={variant === 'tile' ? 'space-y-1' : 'space-y-0.5'}>
        {showButton && (
          <button
            onClick={() => onToggle(path)}
            className={variant === 'tile'
              ? 'flex w-full items-start gap-2 px-2 py-1.5 text-sm hover:bg-hov rounded transition-colors'
              : cx('flex w-full items-start gap-2 px-2 py-1.5 text-sm hover:bg-hov rounded transition-colors', depth > 0 && 'ml-4')}
            style={{ paddingLeft: `${16 + indent}px` }}
            aria-expanded={isExpanded}
            aria-label={variant === 'tile' ? undefined : isExpanded ? `Collapse ${displayName}` : `Expand ${displayName}`}
          >
            <span className="flex-1 min-w-0 flex items-start gap-2">
              <span className="shrink-0">{isExpanded ? <FolderOpen size={14} className="text-mu" /> : <Folder size={14} className="text-mu" />}</span>
              <span className="font-mono text-xs text-mu text-left">{displayName}</span>
              {variant === 'panel' && <span className="relative -top-px text-xs text-mu/70">{node.files.length} file{node.files.length === 1 ? '' : 's'}{node.folders.size > 0 ? `, ${node.folders.size} folder${node.folders.size === 1 ? '' : 's'}` : ''}</span>}
              <ChevronRight size={12} className={cx('shrink-0 text-mu transition-transform', isExpanded && 'rotate-90')} />
            </span>
            {variant === 'tile' && <span className="text-xs text-mu">{node.files.length} file{node.files.length === 1 ? '' : 's'}</span>}
          </button>
        )}
        {(showButton ? isExpanded : true) && (
          <>
            {Array.from(node.folders).sort().map((name) => renderFolder(path === '/' ? `/${name}` : `${path}/${name}`, path === '/' ? depth : depth + 1))}
            {[...node.files].sort((a, b) => a.path.localeCompare(b.path)).map((f) => {
              const Icon = fileIconFor(f.path)
              const selected = selectedPath === f.path
              return (
                <button
                  key={f.path}
                  onClick={() => onSelect(f.path)}
                  className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1 text-sm transition-colors hover:bg-hov', selected ? 'text-tx' : 'text-tx/90', variant === 'panel' && depth > 0 && 'ml-4')}
                  style={{ paddingLeft: path === '/' ? `${16 + indent}px` : `${16 + indent + 14}px`, backgroundColor: selected ? 'color-mix(in srgb, var(--ac) 12%, transparent)' : undefined }}
                  aria-current={variant === 'panel' && selected ? 'true' : undefined}
                  aria-label={variant === 'panel' ? `${f.path} · ${fileMeta(f)}` : undefined}
                >
                  <span className="shrink-0" style={{ color: FILE_ICON_COLOR }}><Icon size={variant === 'tile' ? 14 : 13} /></span>
                  <span className="min-w-0 truncate font-mono text-xs">{f.path.split('/').pop()}</span>
                  {(() => {
                    const stat = stats?.[f.path]
                    if (!stat || stat.status === 'same') return null
                    return (
                      <span
                        title={`${stat.status === 'added' ? 'Added' : stat.status === 'removed' ? 'Removed' : 'Changed'} since the previous revision: +${stat.added} −${stat.removed} lines`}
                        className="ml-auto shrink-0 font-mono text-[11px] tabular-nums"
                      >
                        {stat.added > 0 && <span className="text-c2">+{stat.added}</span>}
                        {stat.added > 0 && stat.removed > 0 && ' '}
                        {stat.removed > 0 && <span className="text-er">−{stat.removed}</span>}
                      </span>
                    )
                  })()}
                  <span className={cx('shrink-0 text-xs text-mu', !stats?.[f.path] || stats[f.path].status === 'same' ? 'ml-auto' : 'ml-1.5')}>{fileMeta(f)}</span>
                </button>
              )
            })}
          </>
        )}
      </div>
    )
  }
  return <>{renderFolder('/')}</>
}

/* Only one workspace card may show a selected file at a time: the pick lives
 * in one session-only cell, never in the persisted store, so choosing a file
 * in one card clears the highlight in any other and a reload does not restore
 * a selection the reader has moved on from. */
let cardPick: { card: string; path: string } | null = null
const cardPickListeners = new Set<() => void>()
const subscribeCardPick = (fn: () => void) => { cardPickListeners.add(fn); return () => { cardPickListeners.delete(fn) } }
const cardPickOf = () => cardPick
function useCardPick(card: string) {
  const pick = useSyncExternalStore(subscribeCardPick, cardPickOf, cardPickOf)
  return {
    picked: pick && pick.card === card ? pick.path : null,
    pick: (path: string | null) => {
      cardPick = path ? { card, path } : null
      for (const fn of cardPickListeners) fn()
    },
  }
}

const NO_FILES: { path: string; content: string }[] = []

/* The card grows with the project instead of holding one fixed size: the file
 * list shows at most this many rows before it scrolls, so a one-file project
 * is a short summary and a large one stays a summary. The row height is the
 * tile tree's own rhythm (py-1 around one line of text-sm). */
const CARD_FILE_ROWS = 10
const CARD_ROW_REM = 1.75

/* The workspace card in the top right of the chat: what this chat's project
 * holds, what the shown revision changed, and one way into the files. It reads
 * as a change summary rather than a file manager — every changed file carries
 * the lines it gained or lost, opening it lands on its diff, and the card
 * collapses to a single line so it takes no more of the transcript than it
 * must. */
export function WorkspaceCard({ msg, live, workspace, selectedRevisionId, onOpen, onSelectRevision, workspaces, onPickWorkspace }: {
  msg: Msg; live?: ToolCall[]; workspace: Workspace; selectedRevisionId: string | null;
  onOpen?: (filePath?: string, view?: 'code' | 'diff' | 'preview') => void; onSelectRevision?: (revId: string) => void;
  /* Every workspace this chat uses, when there is more than one: the header
     then lets the reader switch instead of showing one name. */
  workspaces?: Workspace[]; onPickWorkspace?: (id: string) => void
}) {
  const { groups, isLive } = useWorkspaceFiles(msg, live)
  const writingPath = useMemo(() => findWritingPath(live, msg.toolRounds), [msg.toolRounds, live])
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({})
  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState(workspace.name)
  /* Open where the card is a summary beside the transcript (a wide window),
     collapsed where it would sit on top of it (a phone). */
  const [open, setOpen] = useState(() => typeof matchMedia !== 'function' || matchMedia('(min-width: 768px)').matches)
  /* One identity per card, so two cards never share a highlight: picking a file
     in one clears the other. */
  const [cardId] = useState(() => uid())
  const { picked, pick } = useCardPick(cardId)

  const revisions = workspace.revisions ?? []
  const revision = revisions.find((r) => r.id === selectedRevisionId) ?? revisions[revisions.length - 1]
  const files = revision?.files ?? NO_FILES
  const revIdx = revision ? revisions.findIndex((r) => r.id === revision.id) : -1
  const prevRev = revIdx > 0 ? revisions[revIdx - 1] : null
  const stats = useMemo(() => (prevRev ? fileChangeStats(prevRev.files, files) : {}), [prevRev, files])
  const changeStat = useMemo(() => {
    const values = Object.values(stats)
    const added = values.reduce((n, s) => n + s.added, 0)
    const removed = values.reduce((n, s) => n + s.removed, 0)
    return added + removed > 0
      ? { added, removed, files: values.filter((s) => s.status !== 'same').length }
      : null
  }, [stats])
  // Build nested folder tree for expandable folders
  const folderTree = useMemo(() => buildFolderTree(files), [files])
  const incompleteFiles = files.filter((f) => !isBinaryWorkspaceFile(f) && (f.truncated === true || isTruncatedContent(f.content)))
  /* What "Preview" opens: the page a static project is built around when there
     is one, else the newest file with any preview at all, else the newest
     file (the panel falls back to its code view for those). */
  const previewPath = useMemo(() => {
    const html = files.find((f) => previewKindFor(f.path, f.language) === 'html')
    const any = [...files].reverse().find((f) => previewKindFor(f.path, f.language) !== 'code')
    return (html ?? any ?? files[files.length - 1])?.path
  }, [files])
  const download = () => downloadAllFiles(files.map((f) => ({ path: f.path, versions: [{ action: 'create' as const, content: f.content, blobId: f.blobId }] })), {}, workspace.name)

  // Auto-expand only folders leading to the writing file; merge like the
  // panel so a null writingPath does not collapse what the user expanded.
  useEffect(() => {
    if (!writingPath) return
    setExpandedFolders((prev) => ({ ...prev, ...expandedFoldersForPath(writingPath) }))
  }, [writingPath])

  const saveName = () => {
    const name = nameDraft.trim().slice(0, 80)
    if (name && name !== workspace.name) {
      const st = useS.getState(), ws = st.workspaces[workspace.id]
      if (ws) st.patch({ workspaces: { ...st.workspaces, [workspace.id]: { ...ws, name } } })
    }
    setRenaming(false)
  }

  // Guard against empty placeholder workspace objects, after the hooks so a
  // card whose workspace is not known yet cannot change the hook order.
  if (!revision || (!groups.length && !workspace.id)) return null

  const toggleFolder = (folderPath: string) => {
    setExpandedFolders(prev => ({ ...prev, [folderPath]: !prev[folderPath] }))
  }
  /* A changed file opens on its diff, an untouched one on its code: the badge
     beside the name and what the click shows agree. */
  const selectFile = (path: string) => {
    pick(path)
    const stat = stats[path]
    const file = files.find((f) => f.path === path)
    // A PDF opens on its pages, like a page or a Markdown preview does.
    const pdf = !!file && previewKindFor(file.path, file.language) === 'pdf'
    onOpen?.(path, pdf ? 'preview' : stat && stat.status !== 'same' ? 'diff' : 'code')
  }

  /* Height follows the number of files, capped at ten rows: the list is sized
     by what the revision holds, and expanding a folder or picking a file only
     scrolls it. Nothing the reader clicks in the card changes its height. */
  const listHeight = `calc(${Math.min(Math.max(files.length, 1), CARD_FILE_ROWS) * CARD_ROW_REM}rem + 0.5rem)`

  return (
    /* The revision picker hangs under the card rather than taking a row inside
       it, so the card itself is nothing but the project summary. */
    <div className="flex flex-col items-end gap-1.5">
      <section aria-label="Workspace files" className={cx('flex max-h-[70vh] min-h-0 w-full flex-col overflow-hidden rounded-xl border border-bor bg-surf shadow-xl')}>
        <div className="flex shrink-0 items-center gap-2 px-3 py-2 text-sm">
          <Files size={15} className="shrink-0 text-ac" />
          {renaming ? (
            <Input autoFocus aria-label="Rename" value={nameDraft} set={setNameDraft} size="sm" tone="bg" onBlur={saveName} onKeyDown={(e) => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setRenaming(false) }} className="min-w-24 flex-1" />
          ) : workspaces && workspaces.length > 1 ? (
            <Sel className="min-w-0 flex-1" ariaLabel="Workspace" value={workspace.id} set={(id) => onPickWorkspace?.(id)} opts={workspaces.map((w) => [w.id, w.name] as [string, string])} />
          ) : (
            <span className="flex min-w-0 flex-1 items-center gap-1">
              <span className="truncate font-medium">{workspace.name}</span>
              <button type="button" aria-label="Rename workspace" title="Rename workspace" onClick={() => { setNameDraft(workspace.name); setRenaming(true) }} className="grid size-6 shrink-0 place-items-center rounded-md text-mu hover:bg-hov hover:text-tx"><Pencil size={12} /></button>
            </span>
          )}
          <span className="hidden shrink-0 text-xs text-mu sm:inline">
            {changeStat ? `${changeStat.files} changed` : `${files.length} file${files.length === 1 ? '' : 's'}`}
          </span>
          {changeStat && (
            <span className="shrink-0 font-mono text-xs tabular-nums" title="Changed lines vs the previous revision">
              <span className="text-c2">+{changeStat.added}</span> <span className="text-er">−{changeStat.removed}</span>
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-1">
            <Btn v="soft" compact icon={prevRev ? DiffIcon : FileCode} onClick={() => onOpen?.(undefined, prevRev ? 'diff' : 'code')}>
              {prevRev ? 'Open diff' : 'Open files'}
            </Btn>
            <Btn sm icon={open ? ChevronUp : ChevronDown} title={open ? 'Collapse workspace card' : 'Expand workspace card'} onClick={() => setOpen(!open)} />
          </span>
        </div>
        {open && (
          <>
            {isLive && writingPath && (
              <div className="flex shrink-0 items-center gap-1.5 border-t border-bor px-3 py-1.5 text-xs text-mu">
                <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-ac" />
                <span className="truncate">Writing {writingPath}…</span>
              </div>
            )}
            {incompleteFiles.length > 0 && (
              <p role="status" className="mx-2 mt-2 break-words rounded-lg bg-er/10 px-2 py-1.5 text-xs text-er">
                {incompleteFiles.length === 1 ? incompleteFiles[0].path : `${incompleteFiles.length} files`} {incompleteFiles.length === 1 ? 'is' : 'are'} incomplete — cut at the per-file limit. Ask the AI to continue {incompleteFiles.length === 1 ? 'it' : 'them'} before downloading or running the project.
              </p>
            )}
            <div className="min-h-0 shrink overflow-y-auto border-t border-bor px-1 py-1" style={{ maxHeight: listHeight }}>
              <WorkspaceFileTree
                tree={folderTree}
                expanded={expandedFolders}
                selectedPath={picked}
                stats={stats}
                onToggle={toggleFolder}
                onSelect={selectFile}
                variant="tile"
              />
            </div>
            {/* The card's own actions live in a bar of their own, so the
                header stays a summary and the row never moves with the files. */}
            <div className="flex shrink-0 items-center gap-1.5 border-t border-bor px-2 py-1.5">
              <Btn v="soft" compact icon={Eye} disabled={!previewPath} title="Open this project's page in a preview" onClick={() => previewPath && onOpen?.(previewPath, 'preview')}>Preview</Btn>
              <Btn v="soft" compact icon={Download} className="ml-auto" title="Download project" onClick={download}>Download</Btn>
            </div>
          </>
        )}
      </section>
      {/* One version to choose from is not a choice: the picker only appears
          once the project has a history to move between. */}
      {revisions.length > 1 && (
        <WorkspaceRevisionPicker
          workspace={workspace}
          selectedId={selectedRevisionId}
          onSelect={onSelectRevision ?? (() => {})}
          className="w-56 max-w-full"
        />
      )}
    </div>
  )
}

function WorkspaceRevisionPicker({ workspace, selectedId, onSelect, className }: {
  workspace: Workspace; selectedId: string | null; onSelect: (revId: string) => void; className?: string
}) {
  const selected = workspace.revisions.find(r => r.id === selectedId) ?? workspace.revisions[workspace.revisions.length - 1]
  return (
    <Sel
      className={className}
      ariaLabel="Workspace revision"
      value={selected.id}
      set={onSelect}
      opts={workspace.revisions.map((r, i) => [r.id, `${r.name} · v${i + 1} of ${workspace.revisions.length}`])}
    />
  )
}

/* Full file viewer rendered in the resizable splitscreen on the right. */
export function WorkspacePanel({ msg, live, workspace, selectedRevisionId, setSelectedRevisionId, onClose, initialFilePath, initialView, focus = 0, sharedOf }: {
  msg: Msg; live?: ToolCall[]; workspace: Workspace; selectedRevisionId: string | null;
  setSelectedRevisionId: (id: string) => void; onClose: () => void; initialFilePath?: string; initialView?: 'code' | 'diff' | 'preview'; focus?: number; sharedOf?: string
}) {
  const send = useS((s) => s.send)
  const busy = useS((s) => s.busyChats?.[s.chat] === true)
  const workspacePrefs = useS((s) => s.workspacePrefs ?? { defaultView: 'latest', autoOpen: true, autoFollow: true })
  const storedSplit = useS((s) => s.prefs.workspaceSplit)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  /* Which file the panel shows. `user` is an explicit choice (the tree or a
     file opened from the tile), `follow` is the file the AI is writing. The
     two are kept apart so following a new write never resets the panel to
     the first file of the revision. */
  const [sel, setSel] = useState<{ path: string; source: 'user' | 'follow' } | null>(null)
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({})
  const [view, setView] = useState<'code' | 'preview' | 'diff'>(initialView ?? 'code')
  const [diffBaseId, setDiffBaseId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState(workspace.name)
  const [gistOpen, setGistOpen] = useState(false)
  const [findOpen, setFindOpen] = useState(false)
  const [previewWindow, setPreviewWindow] = useState<'window' | 'full' | null>(null)
  const [flash, setFlash] = useState<'copy' | 'download' | null>(null)
  const flashFor = (k: 'copy' | 'download') => { setFlash(k); setTimeout(() => setFlash(null), 1200) }
  const split = clampWorkspaceSplit(storedSplit)
  const setSplit = (v: number) => {
    const st = useS.getState()
    st.patch({ prefs: { ...st.prefs, workspaceSplit: Math.round(clampWorkspaceSplit(v) * 1000) / 1000 } })
  }

  const revision = workspace.revisions.find(r => r.id === selectedRevisionId)
    ?? workspace.revisions[workspace.revisions.length - 1]
    ?? { id: '', name: '', msgId: msg.id, files: [], createdAt: 0 }
  const revIdx = workspace.revisions.findIndex(r => r.id === revision.id)

  // Determine the file currently being written by the AI
  const writingPath = useMemo(() => findWritingPath(live, msg.toolRounds), [msg.toolRounds, live])

  // Exit edit mode whenever the revision changes.
  useEffect(() => { setEditing(false); setDiffBaseId(null) }, [revision.id])

  /* Write generation: bumps every time the AI starts writing a different
     file. A file the user picked during the current write wins over the
     auto-follow until the next write starts. */
  const writeGenRef = useRef(0)
  const userGenRef = useRef(-1)
  const lastWriteRef = useRef<string | null>(null)
  useEffect(() => {
    if (writingPath && writingPath !== lastWriteRef.current) {
      lastWriteRef.current = writingPath
      writeGenRef.current++
    }
  }, [writingPath])

  // Auto-follow: show the file the AI writes. The file is only selected once
  // it exists in the shown revision, so the panel keeps the file the user was
  // looking at instead of falling back to the first file of the revision.
  useEffect(() => {
    if (!workspacePrefs.autoFollow) return
    const target = writingPath ?? lastWriteRef.current
    if (!target) return
    if (userGenRef.current >= writeGenRef.current) return
    if (!revision.files.some((f) => f.path === target)) return
    setSel({ path: target, source: 'follow' })
    setExpandedFolders((prev) => ({ ...prev, ...expandedFoldersForPath(target) }))
  }, [writingPath, workspacePrefs.autoFollow, revision.files])

  // A file opened from the inline tile (or picked in the tree) is an explicit
  // request and wins over the auto-follow. `focus` changes when the same file
  // is requested again.
  const pickFile = (path: string) => {
    userGenRef.current = writeGenRef.current
    setSel({ path, source: 'user' })
    setExpandedFolders((prev) => ({ ...prev, ...expandedFoldersForPath(path) }))
  }
  useEffect(() => {
    if (!initialFilePath) return
    pickFile(initialFilePath)
  }, [initialFilePath, focus])
  // "Open diff" names the view it wants; honour each explicit re-open even
  // when the panel is already mounted on this workspace.
  useEffect(() => {
    if (initialView) setView(initialView)
  }, [initialView, focus])

  const files = revision.files
  // The shown file: the chosen one when the revision still has it, else the
  // file being written, else the first file of the revision.
  const selectedFile = (sel && files.find(f => f.path === sel.path))
    ?? files.find(f => f.path === writingPath)
    ?? files[0]
  const selectedFilePath = selectedFile?.path ?? null
  // A generated binary (a PDF from a code run) has no text to show, edit or
  // diff: the panel gives it a file card with download and page preview.
  const binary = !!selectedFile && isBinaryWorkspaceFile(selectedFile)
  const { b64: binaryData, missing: binaryMissing } = useBinaryData(binary ? selectedFile!.blobId : undefined)
  // A file over the per-file cap is stored incomplete; make that visible before
  // the user downloads and runs a project that cannot build.
  const incomplete = !!selectedFile && !binary && (selectedFile.truncated === true || isTruncatedContent(selectedFile.content))
  const copy = (s: string) => { void navigator.clipboard?.writeText(s).catch(() => {}) }
  const downloadOne = (p: string, content: string) => saveBlob(base(p), new Blob([content], { type: 'text/plain;charset=utf-8' }))
  const downloadSelected = async () => {
    if (!selectedFile) return
    if (!isBinaryWorkspaceFile(selectedFile)) { downloadOne(selectedFile.path, selectedFile.content); flashFor('download'); return }
    const raw = await blobGet(selectedFile.blobId!).catch(() => null)
    try {
      const v = JSON.parse(raw ?? '')
      if (typeof v?.b64 !== 'string') return
      saveBlob(base(selectedFile.path), new Blob([bytesOfB64(v.b64) as BlobPart], { type: selectedFile.mime || 'application/octet-stream' }))
      flashFor('download')
    } catch { /* nothing to save */ }
  }


  const saveLocalEdit = () => {
    const st = useS.getState()
    const ws = st.workspaces[workspace.id]
    const file = selectedFile
    if (!ws || !file) return
    const latest = ws.revisions[ws.revisions.length - 1]
    const next: WorkspaceRevision = {
      id: uid(),
      name: 'Local edit',
      msgId: msg.id,
      // The edited file may exist only in the selected older revision: append
      // it instead of silently dropping the edit.
      files: latest.files.some((f) => f.path === file.path)
        ? latest.files.map((f) => (f.path === file.path ? { ...f, content: draft } : f))
        : [...latest.files, { ...file, content: draft }],
      createdAt: Date.now(),
    }
    st.patch({
      workspaces: { ...st.workspaces, [ws.id]: { ...ws, revisions: [...ws.revisions, next] } },
      selectedRevision: { ...st.selectedRevision, [ws.id]: next.id },
    })
    setSelectedRevisionId(next.id)
    setEditing(false)
  }

  const deleteLocalFile = () => {
    const st = useS.getState()
    const ws = st.workspaces[workspace.id]
    if (!ws || !selectedFilePath) return
    const latest = ws.revisions[ws.revisions.length - 1]
    const next: WorkspaceRevision = {
      id: uid(),
      name: `Removed ${base(selectedFilePath)}`,
      msgId: msg.id,
      files: latest.files.filter((f) => f.path !== selectedFilePath),
      createdAt: Date.now(),
    }
    st.patch({
      workspaces: { ...st.workspaces, [ws.id]: { ...ws, revisions: [...ws.revisions, next] } },
      selectedRevision: { ...st.selectedRevision, [ws.id]: next.id },
    })
    setSelectedRevisionId(next.id)
    if (next.files[0]) pickFile(next.files[0].path)
    else setSel(null)
    setConfirmDelete(false)
  }

  const askAboutFile = () => {
    if (busy || !selectedFile) return
    const clipped = selectedFile.content.length > 8000 ? selectedFile.content.slice(0, 8000) + '\n…[truncated]' : selectedFile.content
    void send(`About \`${selectedFile.path}\` in workspace "${workspace.name}" (workspaceId "${workspace.id}"):\n${fence(highlightLanguageFor(selectedFile.path, selectedFile.language), clipped)}\n\nReply with your thoughts, and apply any changes I ask for with workspace_upsert calls against that workspaceId. Read the file in this turn before editing it.`, [])
  }

  const askAboutIssues = (issues: RunPreviewIssue[]) => {
    if (busy || !selectedFile) return
    const lines = issues.slice(0, 20).map((x, i) => {
      const where = x.source ? ` (${x.source}${x.line ? `:${x.line}${x.col ? `:${x.col}` : ''}` : ''})` : ''
      const stack = x.stack ? `\n${x.stack.split('\n').slice(0, 4).join('\n')}` : ''
      return `${i + 1}. ${x.message}${where}${stack}`
    }).join('\n')
    void send(`The runnable preview of \`${selectedFile.path}\` in workspace "${workspace.name}" (workspaceId "${workspace.id}") reported these browser errors:\n${lines}\n\nFind the cause and fix it with workspace_upsert calls against that workspaceId. Read the affected files in this turn before editing them.`, [])
  }

  const applyReplaceAll = (result: WorkspaceReplaceResult) => {
    const st = useS.getState(), ws = st.workspaces[workspace.id]
    if (!ws || !result.fileCount) return
    const latest = ws.revisions[ws.revisions.length - 1]
    const changed = new Map(result.files.map((f) => [f.path, f.content]))
    const next: WorkspaceRevision = {
      id: uid(),
      name: `Replace all (${result.totalReplacements})`,
      msgId: msg.id,
      files: latest.files.map((f) => (changed.has(f.path) ? { ...f, content: changed.get(f.path)! } : f)),
      createdAt: Date.now(),
    }
    st.patch({
      workspaces: { ...st.workspaces, [ws.id]: { ...ws, revisions: [...ws.revisions, next] } },
      selectedRevision: { ...st.selectedRevision, [ws.id]: next.id },
      notice: { t: `Replaced ${result.totalReplacements.toLocaleString()} occurrence${result.totalReplacements === 1 ? '' : 's'} in ${result.fileCount} file${result.fileCount === 1 ? '' : 's'}.` },
    })
    setSelectedRevisionId(next.id)
    setFindOpen(false)
    const first = result.files[0]?.path
    if (first) { pickFile(first); setView('diff') }
  }

  const saveName = () => {
    const name = nameDraft.trim().slice(0, 80)
    const st = useS.getState(), ws = st.workspaces[workspace.id]
    if (name && ws && name !== ws.name) st.patch({ workspaces: { ...st.workspaces, [workspace.id]: { ...ws, name } } })
    setRenaming(false)
  }

  // Build folder tree for expandable folders
  const folderTree = useMemo(() => buildFolderTree(files), [files])

  const kind = selectedFile ? previewKindFor(selectedFile.path, selectedFile.language) : 'code'
  const canPreview = kind !== 'code'
  /* The tab group must highlight the view actually shown: a non-previewable
     file leaves `view` on "preview", which is not one of its tabs. */
  const shownView = view === 'preview' && !canPreview ? 'code' : view
  const fillBody = (shownView === 'preview' && canPreview) || (binary && !canPreview)
  const highlightLang = selectedFile ? highlightLanguageFor(selectedFile.path, selectedFile.language) : 'plaintext'
  // A PDF opens on its pages; a text file keeps its code view.
  useEffect(() => {
    if (initialView) return
    if (selectedFile && previewKindFor(selectedFile.path, selectedFile.language) === 'pdf') setView('preview')
  }, [initialView, focus, selectedFile?.path])

  // Diff base: explicit older revision, else the nearest earlier revision
  // that also contains this file (whole-file add when there is none).
  const olderRevs = workspace.revisions.slice(0, Math.max(0, revIdx))
  const diffBaseRev = (diffBaseId ? workspace.revisions.find((r) => r.id === diffBaseId) : undefined)
    ?? [...olderRevs].reverse().find((r) => selectedFile && r.files.some((f) => f.path === selectedFile.path))
    ?? null
  const diffBaseFile = selectedFile ? diffBaseRev?.files.find((f) => f.path === selectedFile.path) ?? null : null
  const diffBaseContent = diffBaseFile?.content ?? ''
  const revChanges = useMemo(
    () => (diffBaseRev ? changedFilesBetween(diffBaseRev.files, revision.files).filter((c) => c.status !== 'same') : []),
    [diffBaseRev, revision],
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div style={{ padding: 'calc(var(--ui-panel-pad) * 2 / 3) var(--ui-panel-pad)' }} className="flex items-center gap-2 border-b border-bor">
        <Files size={15} className="shrink-0 text-ac" />
        {renaming ? (
          <Input autoFocus aria-label="Rename" value={nameDraft} set={setNameDraft} size="sm" tone="bg" onBlur={saveName} onKeyDown={(e) => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setRenaming(false) }} className="flex-1" />
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{workspace.name} · {files.length} file{files.length === 1 ? '' : 's'}</span>
            <Btn sm icon={Pencil} title="Rename workspace" onClick={() => { setNameDraft(workspace.name); setRenaming(true) }} />
        {sharedOf != null && <span title={`Shared across the chats of the project "${sharedOf}"`} className="hidden shrink-0 rounded-full border border-dashed border-bor px-2 py-0.5 text-xs text-mu sm:inline">Shared project</span>}
          </>
        )}
        <WorkspaceRevisionPicker
          workspace={workspace}
          selectedId={selectedRevisionId}
          onSelect={setSelectedRevisionId}
          className="w-32 shrink-0 sm:w-64"
        />
        <Btn sm icon={Search} title="Find and replace across files" onClick={() => setFindOpen(true)} />
        <Btn sm icon={Share2} title="Share via GitHub Gist (optional token)" onClick={() => setGistOpen(true)} />
        <Btn sm icon={X} title="Close workspace panel" onClick={() => { setSel(null); onClose(); }} />
      </div>
      <div role="tree" aria-label="Workspace files" className="min-h-0 overflow-y-auto border-b border-bor px-2 py-2" style={{ flex: `0 0 ${split * 100}%` }}>
        <WorkspaceFileTree
          tree={folderTree}
          expanded={expandedFolders}
          selectedPath={selectedFilePath}
          onToggle={(p) => setExpandedFolders((prev) => ({ ...prev, [p]: !prev[p] }))}
          onSelect={(p) => pickFile(p)}
          variant="panel"
        />
      </div>
      <div role="separator" onPointerDown={(e) => {
        e.preventDefault()
        const startY = e.clientY
        const startSplit = split
        const row = (e.currentTarget as HTMLElement).parentElement
        const total = row?.getBoundingClientRect().height || 1
        const move = (ev: PointerEvent) => {
          const delta = ev.clientY - startY
          const newSplit = Math.max(0.1, Math.min(0.9, startSplit + delta / total))
          setSplit(newSplit)
        }
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
        addEventListener('pointermove', move)
        addEventListener('pointerup', up, { once: true })
      }} className="h-px shrink-0 cursor-row-resize bg-transparent hover:bg-ac/20 sm:block" aria-label="Resize workspace sections" aria-orientation="horizontal" />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden" style={{ flex: `0 0 ${(1 - split) * 100}%` }}>
        {selectedFile && (
          <div className="flex min-h-0 flex-1 flex-col bg-code">
            <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3">
              <span className="text-xs text-mu">{binary ? `${selectedFile.mime ?? 'Binary'}${selectedFile.size != null ? ` · ${workspaceBytes(selectedFile.size)}` : ''}` : `${workspaceLines(selectedFile.content)} lines · ${workspaceSize(selectedFile.content)}`}</span>
              {selectedFile.path === writingPath && <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-ac"><span className="size-1.5 animate-pulse rounded-full bg-ac" />Writing…</span>}
              <span className="flex-1" />
              {(!binary || canPreview) && <Seg kind="tabs" size="sm" label="File view" v={shownView} set={setView}
                opts={(['code', 'preview', 'diff'] as const).filter((v) => v !== 'preview' || canPreview).map((v) => [v, v === 'code' ? 'Code' : v === 'preview' ? 'Preview' : 'Diff'] as [typeof v, string])} />}
              {canPreview && shownView === 'preview' && (
                <>
                  <Btn sm icon={ExternalLink} title="Pop out preview" onClick={() => setPreviewWindow('window')} />
                  <Btn sm icon={Maximize2} title="Full screen preview" onClick={() => setPreviewWindow('full')} />
                </>
              )}
              <Btn sm icon={flash === 'download' ? Check : Download} title="Download file" onClick={() => { void downloadSelected() }} />
              {!binary && <Btn sm icon={Pencil} title="Edit locally" onClick={() => { setDraft(selectedFile.content); setEditing(true); setView('code') }} />}
              {!binary && <Btn sm icon={flash === 'copy' ? Check : Copy} title="Copy file" onClick={() => { copy(selectedFile.content); flashFor('copy') }} />}
              {!binary && <Btn sm icon={Send} title="Ask about this file in chat" onClick={askAboutFile} />}
              <Btn sm icon={Trash2} title="Delete file" onClick={() => setConfirmDelete(true)} />
            </div>
            {incomplete && (
              <p role="status" className="mx-4 mt-2 rounded-lg bg-er/10 px-3 py-2 text-xs text-er">
                This file is incomplete: it was cut at the per-file limit. Ask the AI to continue it before downloading or running the project.
              </p>
            )}
            {view === 'diff' && (!binary || canPreview) && (
              <div className="flex flex-wrap items-center gap-2 px-4 pt-2 text-xs text-mu">
                <DiffIcon size={13} className="shrink-0" />
                <span>vs</span>
                <Sel
                  className="max-w-56"
                  ariaLabel="Compare against revision"
                  value={diffBaseRev?.id ?? ''}
                  set={(v) => setDiffBaseId(v || null)}
                  opts={[...(diffBaseRev ? [] : [['', 'No earlier version'] as [string, string]]), ...olderRevs.map((r, i) => [r.id, `${r.name} (v${i + 1})`] as [string, string])]}
                />
                {revChanges.length > 0 && (
                  <span className="flex flex-wrap gap-1">
                    {revChanges.slice(0, 8).map((c) => (
                      <button
                        key={c.path}
                        onClick={() => pickFile(c.path)}
                        title={`${c.path} · ${c.status}`}
                        className={cx('rounded px-1.5 py-0.5 font-mono', c.path === selectedFile.path ? 'bg-ac/20 text-tx' : 'bg-codeh hover:text-tx', c.status === 'added' && 'text-ac', c.status === 'removed' && 'text-er')}
                      >
                        {c.status === 'added' ? '+' : c.status === 'removed' ? '−' : '~'}{base(c.path)}
                      </button>
                    ))}
                    {revChanges.length > 8 && <span>+{revChanges.length - 8} more</span>}
                  </span>
                )}
              </div>
            )}
            <div className={cx('min-h-0 flex-1', fillBody && !editing ? 'flex flex-col overflow-hidden' : 'overflow-y-auto')}>
              {binary && binaryMissing ? (
                <p className="px-4 py-3 text-sm text-mu">This file's contents are no longer in local storage.</p>
              ) : binary && !canPreview ? (
                <BinaryFileView file={selectedFile!} />
              ) : editing ? (
                <div className="flex h-full min-h-0 flex-col gap-2 p-4">
                  <Area autoFocus value={draft} set={setDraft} spellCheck={false} tone="bg" resize={false} className="min-h-0 flex-1 font-mono" />
                  <div className="flex justify-end gap-2">
                    <Btn v="soft" onClick={() => setEditing(false)}>Cancel</Btn>
                    <Btn v="solid" icon={Save} onClick={saveLocalEdit}>Save as new revision</Btn>
                  </div>
                </div>
              ) : shownView === 'preview' && canPreview ? (
                <FilePreview path={selectedFile.path} language={selectedFile.language} content={selectedFile.content} data={binary ? binaryData : undefined} files={files} onAskFix={askAboutIssues} />
              ) : shownView === 'diff' ? (
                binary
                  ? <BinaryDiff file={selectedFile} base={diffBaseFile} baseName={diffBaseRev?.name} />
                  : <DiffView oldText={diffBaseContent} newText={selectedFile.content} />
              ) : binary ? (
                <PdfText b64={binaryData} />
              ) : (
                <Md t={fence(highlightLang, selectedFile.content)} bare />
              )}
            </div>
          </div>
        )}
        {!selectedFile && files.length === 0 && (
          <p className="px-3 pt-2 text-sm text-mu">No files in this revision.</p>
        )}

      </div>
      {confirmDelete && selectedFile && (
        <Confirm title="Delete this file?" text={`"${selectedFile.path}" is removed in a new "Removed" revision. The model can recreate it later.`} ok="Delete file" close={() => setConfirmDelete(false)} run={deleteLocalFile} />
      )}
      {gistOpen && <GistModal workspace={workspace} revision={revision} close={() => setGistOpen(false)} />}
      {findOpen && (
        <WorkspaceFindDialog
          files={workspace.revisions[workspace.revisions.length - 1]?.files ?? files}
          onOpen={(p) => {
            const latest = workspace.revisions[workspace.revisions.length - 1]
            if (latest && selectedRevisionId !== latest.id) setSelectedRevisionId(latest.id)
            pickFile(p)
            setFindOpen(false)
          }}
          onReplace={applyReplaceAll}
          close={() => setFindOpen(false)}
        />
      )}
      {previewWindow && selectedFile && (
        <PreviewWindow
          path={selectedFile.path}
          language={selectedFile.language}
          content={selectedFile.content}
          data={binary ? binaryData : undefined}
          files={files}
          onAskFix={askAboutIssues}
          startFull={previewWindow === 'full'}
          close={() => setPreviewWindow(null)}
        />
      )}
    </div>
  )
}

/* Find and replace across the latest revision's text files. Search shows the
 * matches with a click-to-open row; Replace all writes one new revision so the
 * change is reviewable in the diff tab and reversible from the revision picker. */
function WorkspaceFindDialog({ files, onOpen, onReplace, close }: {
  files: WorkspaceFile[]; onOpen: (path: string) => void; onReplace: (result: WorkspaceReplaceResult) => void; close: () => void
}) {
  const [query, setQuery] = useState('')
  const [replacement, setReplacement] = useState('')
  const [regex, setRegex] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [applyError, setApplyError] = useState('')
  const textFiles = useMemo(() => files.filter((f) => !isBinaryWorkspaceFile(f)), [files])
  const lookup = useMemo(() => {
    if (!query.trim()) return { res: null as ReturnType<typeof searchWorkspaceFiles> | null, error: '' }
    try {
      return { res: searchWorkspaceFiles(textFiles, query, { regex, caseSensitive, maxResults: 100, maxTextChars: 160 }), error: '' }
    } catch (x: any) {
      return { res: null, error: String(x?.message ?? x) }
    }
  }, [textFiles, query, regex, caseSensitive])
  const res = lookup.res
  const apply = () => {
    setApplyError('')
    if (!query.trim()) return
    try {
      const out = replaceWorkspaceFiles(textFiles, query, replacement, { regex, caseSensitive })
      if (!out.fileCount) { setApplyError('No text changed.'); return }
      onReplace(out)
    } catch (x: any) {
      setApplyError(String(x?.message ?? x))
    }
  }
  return (
    <Dialog title="Find and replace in workspace" icon={Search} sub="Searches the latest revision; Replace all makes a new revision you can step back from." close={close} width="xl" scroll>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <Field label="Find">
            <SearchInput autoFocus value={query} set={(v) => { setQuery(v); setApplyError('') }} label="Find in workspace files" placeholder="Text, or a pattern in regex mode" size="sm" clear />
          </Field>
        </div>
        <Checkbox checked={regex} set={(v) => { setRegex(v); setApplyError('') }} label="Regex" />
        <Checkbox checked={caseSensitive} set={(v) => { setCaseSensitive(v); setApplyError('') }} label="Match case" />
      </div>
      {lookup.error && <p role="alert" className="text-sm text-er">{lookup.error}</p>}
      {res && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-mu">
          <span>
            {res.totalMatches
              ? `${res.matchCount} of ${res.totalMatches} match${res.totalMatches === 1 ? '' : 'es'} in ${res.filesMatched} file${res.filesMatched === 1 ? '' : 's'}`
              : `No matches in ${res.filesSearched} file${res.filesSearched === 1 ? '' : 's'}`}
            {res.truncated ? ' · list truncated' : ''}
          </span>
          {res.hint && <span>{res.hint}</span>}
        </div>
      )}
      {res && res.matches.length > 0 && (
        <ul className="max-h-64 space-y-0.5 overflow-y-auto rounded-lg border border-bor bg-bg p-1">
          {res.matches.map((m) => (
            <li key={`${m.path}:${m.line}`}>
              <button type="button" onClick={() => onOpen(m.path)} className="flex w-full min-w-0 items-baseline gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-hov focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ac/40">
                <span className="shrink-0 font-mono text-ac">{m.path}:{m.line}</span>
                <span className="min-w-0 truncate font-mono text-mu">{m.text.trim() || ' '}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-3 border-t border-bor pt-3">
        <div className="min-w-48 flex-1">
          <Field label="Replace with">
            <Input value={replacement} set={(v) => { setReplacement(v); setApplyError('') }} size="sm" placeholder={regex ? 'Regex mode supports $1 and $& captures' : 'Text to put in its place'}
              onKeyDown={(e) => { if (e.key === 'Enter' && res?.totalMatches) apply() }} />
          </Field>
        </div>
        <Btn v="solid" icon={Pencil} disabled={!res || !res.totalMatches} onClick={apply}>Replace all</Btn>
      </div>
      {applyError && <p role="alert" className="text-sm text-er">{applyError}</p>}
    </Dialog>
  )
}

/* Optional Gist sharing dialog. The token is the user's own (BYOK-style), kept
 * in the synced settings store, and only sent to GitHub when they press Share. */
function GistModal({ workspace, revision, close }: { workspace: Workspace; revision: WorkspaceRevision; close: () => void }) {
  const token = useS((s) => s.gistToken ?? '')
  const setToken = (v: string) => useS.getState().patch({ gistToken: v })
  const [desc, setDesc] = useState(workspace.name)
  const [pub, setPub] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState('')
  const share = async () => {
    setBusy(true); setError(''); setResult(null)
    try {
      // A gist is text only: a generated PDF is left to the workspace download.
      const files = revision.files.filter((f) => !isBinaryWorkspaceFile(f))
      if (!files.length) throw Error('This revision holds only binary files, which a gist cannot carry. Use the workspace download instead.')
      const url = await exportGist(token, desc, pub, files)
      setResult(url)
    } catch (x: any) { setError(String(x?.message ?? x)) }
    finally { setBusy(false) }
  }
  return (
    <Dialog title="Share via GitHub Gist" icon={Share2} close={close} width="md" label="Share workspace via Gist"
      footer={<><Btn v="soft" onClick={close}>Close</Btn><Btn v="solid" icon={Share2} disabled={busy || !token.trim()} onClick={share}>{busy ? 'Sharing…' : 'Share'}</Btn></>}>
        <p className="text-sm text-mu">Shares the {revision.files.length} file{revision.files.length === 1 ? '' : 's'} of “{revision.name}” as a gist. Requires a classic token with the <b>gist</b> scope.</p>
        <Field label="GitHub token (gist scope)">
          <Input type="password" value={token} set={setToken} placeholder="ghp_…" />
        </Field>
        <Field label="Gist description">
          <Input value={desc} set={setDesc} placeholder={workspace.name} />
        </Field>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium">Public gist</span>
          <Toggle on={pub} set={setPub} label="Public gist" />
        </div>
        {error && <p className="text-sm text-er">{error}</p>}
        {result && <p className="text-sm">Shared: <a href={result} target="_blank" rel="noopener noreferrer nofollow" className="text-ac underline">{result}</a></p>}
    </Dialog>
  )
}

/* Back-compat: old `Canvas` import still renders the workspace card. */
export function Canvas({ msg, live }: { msg: Msg; live?: ToolCall[] }) {
  return <WorkspaceCard msg={msg} live={live} workspace={{ id: '', name: '', revisions: [] }} selectedRevisionId={null} onOpen={() => {}} onSelectRevision={() => {}} />
}