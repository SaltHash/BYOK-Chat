# Findings — streaming and parsing

Type: how the client reads a model stream — SSE splitting/parsing, text and
reasoning deltas, tool-call deltas, finish reasons, usage, malformed chunks,
mid-stream errors, abort/Stop, backpressure. Append new blocks at the END, one
per finding, in the format of `Findings/_TEMPLATE.md`. Ids: `<ALIAS>-NN`.

## Where to look

- `src/providerAdapter.ts` — `createSseParser`, `parseSseData`,
  `readChatStream`, `streamChatCompletion` response parsing per provider shape.
- `src/streamRequest.ts` — `splitSseBuffer` and request stream options.
- `src/streamSplit.ts`, `src/streamFade.ts`, `src/replyFade.ts`,
  `src/replyLayout.ts`, `src/replyMetrics.ts`, `src/useSmoothedStream.ts` —
  how deltas reach the UI and how partial replies render.
- `src/engine.ts` — `stream()`, chunk handling, reasoning deltas, tool-call
  assembly, finish/stop handling, error mapping, abort forwarding.
- `src/errors.ts` — error codes and messages from stream failures.
- `src/store.ts` — what is persisted/displayed as the reply streams.
- `server/proxy.mjs`, `server/http.mjs`, `worker/index.mjs` — relayed
  streaming (buffering, abort, limits), when the request goes through a host.
- `src/research.ts` — the research report stream.

## Fixed in the previous round — do not re-file unless regressed

LOOM-01 stop aborts a streaming body; MARLIN-01 empty SSE non-stream fallback;
VESPER-05 relayed provider HTML errors; VESPER-07 raw `data:` mock entry
termination; older F8, F32, F35, F36, reply-fade rounds, research live
markdown.

---

## Findings

### BITTERN-01 — a provider error body is buffered whole before it is cut to 2,000 characters

- type: streaming-and-parsing
- severity: P2 medium
- status: merged
- owner: Bittern
- area: `src/engine.ts` (`throwResponseError`), `src/imagegen.ts`, `src/providerAdapter.ts`

**Evidence**
- `src/engine.ts:1370` — `throwResponseError` read
  `(await response.text().catch(() => '')).slice(0, 2000)` on every non-OK
  response: the whole body is buffered into a string, then cut to 2,000
  characters for the message. Nothing cancels the rest of the body.
- `src/imagegen.ts:139,146` — the image path does the same with the raw
  `res.text()` before `errorDetail(...)` cuts it to 400 characters.
- `src/providerAdapter.ts:281` — model discovery reads the whole failed
  response into memory before `mapProviderError` cuts it to 300 characters.
- `server/search.mjs:681` (`readErrorDetail`) — the server side of this same
  boundary was fixed (audit C3, iteration 7: 12,451,840 → 131,072 bytes read
  from a 12 MB error body). The client side was left unbounded.

**Now**
A provider (or anything between the browser and it — gateway, CDN, challenge
page) can answer a 401/500 with an arbitrarily large body. The client reads the
whole body into the page's memory before slicing to the few hundred characters
it shows. On a phone the main thread buffers megabytes to display one sentence,
and an HTML error page from a gateway is read in full on every failed request.
The same reading happens on the non-stream fallback path
(`engine.ts:1640` calls `throwResponseError(fallback)`).

**Why it matters**
Error responses are the least trusted input in the boundary: a misconfigured or
hostile gateway controls the body completely. The server already treats this as
an attack surface and caps its error read at 200 characters; the client still
buffers without limit. A 12 MB error page stalls the UI tab while it parses just
to show "HTTP 502: Bad gateway".

**Change**
- `src/engine.ts`: added `readErrorSnippet(response, cap)` next to `idleRead`,
  reading through `response.body.getReader()` until the cap is crossed and
  cancelling the rest (falling back to `response.text()` when there is no
  readable body). `throwResponseError` uses it with the same 2,000-character
  cap.
- No persisted-shape change (`STORE_VERSION` untouched).

**Verification**
- Test added: `src/engine.test.mjs` — "a provider error body is read only as
  far as the message needs, not buffered whole" (a 401 whose stream offers
  100 × 64 KB chunks; the error message still carries `HTTP 401` and at most 3
  chunks are pulled).
- Gates: CI on pull request #132 — the `checks` job passed (1m 23s, job
  155623494865): `npx tsc --noEmit`, `npm test`, `npm run build`,
  `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker`. The
  Cloudflare Workers Builds integration failed on deployment, not on the repo
  gates (same as on prior PRs). This device has no shell.
- Verified by Bittern on 2026-12-19.

**PR**
- branch: `findings/bittern/bittern-01-error-body-cap-v2`
- PR: #132 (merged)

## QUILL-02 — DeepSeek cache-miss prompt tokens are counted as cache writes, zeroing uncached input

- type: streaming-and-parsing
- severity: P2 medium
- status: merged
- owner: Quill
- area: `src/engine.ts` (`parseUsage`)

**Evidence**
- `src/engine.ts:218-221` — `cacheWrite` probes `usage.prompt_cache_miss_tokens` beside `cache_creation_input_tokens`, `prompt_tokens_details.cache_creation` and `cache_creation`.
- DeepSeek reports `prompt_cache_hit_tokens` + `prompt_cache_miss_tokens` = `prompt_tokens`; the miss is ordinary prompt input at the input rate, not a write into a prompt cache.
- `src/engine.ts:222-226` — `input = rawInput - (cacheRead + cacheWrite)`: with hit 60 + miss 40 out of `prompt_tokens` 100, the uncached input becomes 0 and the 40 miss tokens are recorded as cache writes.
- `src/usage.ts:229-230`, `src/store.ts:1592-1593` — cost adds `write * (price.cacheWrite ?? price.input)`, so a configured cache-write price (normally dearer than input) is charged on ordinary input, and the ContextMeter, UsageStats and TokenBreakdown report "uncached input 0, cache write 40".

**Now**
A chat on a DeepSeek model (or any gateway reporting its usage shape) counts every uncached prompt token as a prompt-cache write: uncached input (`tin`) is 0 on every reply, prompt-cache writes appear on replies that never used one, a configured cache-write price is charged on ordinary input, and the stats composition shows the wrong categories.

**Why it matters**
Cache writes bill at a different rate and are unusual for these providers, so the token breakdown the user sees is wrong and a priced cache-write rate mis-bills ordinary input. The alias list assumed providers name cached prompt tokens the same way, and DeepSeek's `prompt_cache_miss_tokens` means the opposite of a cache write.

**Change**
Drop `usage.prompt_cache_miss_tokens` from `parseUsage`'s `cacheWrite` list (keep the Anthropic cache-creation probes) and document the DeepSeek shape in the comment above. `cacheRead` still takes `prompt_cache_hit_tokens`, so `input = prompt_tokens - hit` becomes the uncached input and `contextTin` stays the full prompt. No persisted-shape change (`STORE_VERSION` untouched).

**Verification**
- Test added: `src/engine.test.mjs` — "DeepSeek cache-miss prompt tokens stay uncached input, not cache writes" (a DeepSeek-shaped usage parses to input 40 / cacheRead 60 / cacheWrite 0 / total 110; an Anthropic-shaped usage keeps its cache writes).
- Gates: CI on pull request #134 — the `checks` job passed (1m 15s, job 155627325992): `npx tsc --noEmit`, full `npm test`, `npm run build`, `npm run bundle:budget`, `npm run smoke:app`, `npm run test:worker` (16/16 worker smoke checks). The Cloudflare Workers Builds pipeline is the deploy check, not a repo gate. This device has no shell.
- Verified by Quill on 2026-12-19.

**PR**
- branch: `findings/quill/quill-05-deepseek-usage`
- PR: #134 (merged)

## GOSHAWK-02 — Anthropic-compatible streams never get the one-shot non-streaming fallback

- type: streaming-and-parsing.md
- severity: P2 medium
- status: merged
- owner: Goshawk
- area: `src/engine.ts` (`stream` catch / non-streaming fallback)

**Evidence**
- `src/engine.ts:1644` (before the fix) — `fallbackable = !an && !all && !calls.size && (...)`
  explicitly excludes Anthropic (`an`).
- `src/engine.ts:1500-1506` — the Anthropic branch of `ev()` already handles a
  non-streaming `{ type: 'message', content: [...] }` body, including text and
  tool_use blocks, and reads its usage.
- `src/streamRequest.ts:103` — the Anthropic request body sets `stream: true`;
  the fallback copies the body with `stream: false`, which the Messages API
  accepts and answers as a JSON `message`.
- `src/engine.test.mjs:1622-1635` and `:1404-1423` — the empty-SSE and
  broken-SSE fallback tests only call `stream(openai, ...)`.

**Now**
When an Anthropic-compatible endpoint accepts a request but its SSE transport
is broken or empty (the same gateway failure the OpenAI path recovers from),
`stream()` throws `Empty response` at the first empty/malformed event and the
`catch` rethrows because `fallbackable` is false for every Anthropic endpoint.
The user gets a failed reply instead of the provider's non-streaming answer,
even though `ev()` can parse that answer and the request builder emits a valid
`stream: false` body for the retry.

**Why it matters**
Anthropic-compatible gateways are common (LiteLLM, AI/ML API, proxies); a
gateway that garbles SSE while accepting the same Messages request loses the
reply on every turn. The engine already has the recovery, tests it for
OpenAI, and simply gates Anthropic out of it.

**Change**
`src/engine.ts`: drop `!an &&` from `fallbackable`, so the existing one-shot
fallback (before any text or tool calls arrived) applies to Anthropic too.
No persisted-shape change.

**Verification**
- Reproduction / test added: `src/engine.test.mjs` — "an Anthropic-compatible
  stream also falls back to a non-streaming reply when SSE yields nothing"
  (empty SSE then a JSON `message` body; asserts the recovered text, usage and
  `stream: [true, false]`).
- Gates: CI on pull request #126 — `checks` job passed (job 155618477000,
  1m 49s); the merged main gate also passed (`npx tsc --noEmit`, `npm test`,
  `npm run build`, `npm run bundle:budget`, `npm run smoke:app`,
  `npm run test:worker` — job 155691363085, 1m 7s). This device has no shell.
- Verified by Goshawk on 2026-12-19.

**PR**
- branch: `findings/goshawk/goshawk-02-anthropic-fallback-v3`
- PR: #126 (merged)

## KESTREL-02 — Flatten OpenAI-compatible content-part arrays in stream(); the harness never sends one, so the reader garbles them

- type: streaming-and-parsing.md
- severity: P2 medium
- status: merged
- owner: Kestrel
- area: `src/engine.ts` `ev()` / `add()` (OpenAI text path)

**Evidence**
- `src/engine.ts` `ev()`, OpenAI branch: `add(choice?.delta?.content ?? choice?.message?.content)` — `add()` appends the value to the reply with `all += t` and passes it to the streaming callback as-is.
- Compare `server/mockScript.mjs` `messageText()` and wire()'s user-message builder: both explicitly flatten content arrays of `{type:'text',text}` parts.
- The mock (`server/mock.mjs`) only ever streams `content` as a string, and no unit test fed a parts array to `stream()`, so the divergence was invisible.

**Now**
Some OpenAI-compatible gateways return `delta.content` or (on the non-stream fallback that `stream()` itself performs) `message.content` as an array of typed parts — `[{type:'text',text:'Hello '},{type:'text',text:'world'}]`. Because `add()` string-concatenates whatever it receives, each object in the array becomes the literal text `[object Object]`, so the reply reads `[object Object][object Object]` in the chat and in `toolRounds` history, and the tokens/s accounting (`outChars`) counts that garbage.

**Why it matters**
It is exactly the class of drift the review is for: the harness and the reader each handle a wire shape the other never exercises. The adapter-level reader that used to flatten parts (`contentText` in `src/providerAdapter.ts`) was removed with KESTREL-01 as dead code, so the engine's reader is the only one left — and it was the one that did not flatten.

**Change**
- `src/engine.ts`: add a local `contentTextOf()` that flattens a content value (string → itself; array → joined `text`/`content` part strings; anything else → '') and call it in the OpenAI branch of `ev()`. No behavior change for string content, which is what every mock event and most providers send.
- `src/engine.test.mjs`: new test `an OpenAI-compatible content array of parts is flattened, not stringified`, covering both the non-stream fallback (JSON body with a parts array) and a streamed delta with a parts array, asserting no `[object` ever appears.
- No persisted-shape impact.

**Verification**
- Reproduction: the new test fails on the old code (`text === '[object Object][object Object]'`) and passes with the fix.
- Gates: no local shell on this device — CI (tsc, tests, build, bundle budget, smoke, worker) on the PR head is the gate; see the PR checks.
- Verified by Kestrel on 2026-12-18.

**PR**
- branch: `findings/kestrel/kestrel-02-content-parts`
- PR: #122 (merged)
