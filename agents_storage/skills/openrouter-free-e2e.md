# OpenRouter free models for end-to-end testing

Use this skill when you must exercise a model-backed app (especially byok-chat)
against a real provider without spending money. The key can only reach models
that cost $0, and it has a very small hard limit.

This is for a coding agent. Do not paste the key into a report, a screenshot, a
commit, a chat message, or a test fixture.

## Key and safety

- Key file: set `FREE_MODEL_KEY_FILE` to a private `.env` file with one line, `KEY=sk-or-...`.
- Read it into a shell variable only. Never `cat` the file, never `echo "$KEY"`,
  never put it in a command line that another user can see in `ps`.
- Free models may use prompts for training. Never send private chat content,
  other providers' keys, customer data or secrets. Use synthetic prompts.
- Check the key before a run and stop on a 402. The key observed on 2026-12-09
  had a $0.01 limit with $0.01 remaining, plus a daily workspace budget. That is
  enough for free models, and not enough for a paid model by mistake.

```bash
ENV_FILE="${FREE_MODEL_KEY_FILE:?set FREE_MODEL_KEY_FILE to the .env holding KEY=...}"
KEY=$(sed -n 's/^KEY=//p' "$ENV_FILE" | tr -d '\r\n ')
curl -s -H "Authorization: Bearer $KEY" https://openrouter.ai/api/v1/key \
  | python3 -c "import sys,json;d=json.load(sys.stdin)['data'];print('limit',d.get('limit'),'remaining',d.get('limit_remaining'),'usage',d.get('usage_daily'))"
```

If the response is not JSON with `data`, the key is invalid or revoked. Stop.

## Find the free models that exist now

Never hard-code the free list. It changes. Read it from the API:

```bash
curl -s -H "Authorization: Bearer $KEY" https://openrouter.ai/api/v1/models \
  | python3 -c "
import sys,json
rows=json.load(sys.stdin)['data']
free=[m for m in rows if m['pricing']['prompt']=='0' and m['pricing']['completion']=='0']
for m in sorted(free,key=lambda x:x['id']):
    print(m['id'], m.get('context_length'))
print('free',len(free),'of',len(rows))
"
```

Rules:

- A model is free only when **both** `pricing.prompt` and
  `pricing.completion` are the string `"0"`. A model with a $0 prompt and a
  paid completion is not free.
- Exclude `meta/muse-ember-1.1:free` by name. The user does not want it used.
- `openrouter/free` is an auto-router. It is allowed but hides which model
  answered; prefer an explicit `:free` id for reproducible tests.
- Prefer a model with a context window large enough for the request, and prefer
  a non-reasoning model for quick checks. Reasoning models can spend a small
  `max_tokens` budget entirely on hidden reasoning and return `content: null`.

## Working pool (measured 2026-12-09, one-word reply)

| model | observed | notes |
| --- | --- | --- |
| `liquid/lfm-3-1.7b:free` | ~0.6 s, 97 tokens | fastest; small model, weak at long instructions |
| `nvidia/nemotron-3.5-super-vl:free` | ~1.0 s, 92 tokens | reliable short replies; returns reasoning text |
| `recursive/flint-v1.1:free` | ~2.2 s, 24 tokens | best default for a smoke test |
| `~recursive/flint-latest:free` | ~4.5 s, 306 tokens | emitted a real `calc(19*23)` tool call and answered 437; use it for a tool check |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | not probed | large; slower |
| `scaledown/toolcall:free` | 400 without tools | only answers with a tool choice; needs a non-empty `tools` array |
| `particle-ai/particle-1:free` | 429 upstream | "temporarily rate-limited upstream"; do not treat as a key failure |
| `nvidia/nemotron-3.5-lightning:free` | `content: null` at `max_tokens: 32` | spent all tokens on reasoning; raise the cap or skip |
| `meta/muse-ember-1.1:free` | excluded by request | never use |

The pool above is a starting point, not a guarantee. Re-run the discovery step
every session and fall back in order.

## Failure handling

| symptom | meaning | action |
| --- | --- | --- |
| HTTP 402 or "insufficient credits" | the key's budget is gone | stop the run; do not retry; report it |
| HTTP 401 | bad or revoked key | stop; check the env file, do not loop |
| HTTP 429 with `metadata.provider_name` and "rate-limited upstream" | that free model's upstream is saturated | wait 5-15 s once, then fall back to the next free model |
| HTTP 404 or "model not found" | stale model id | re-run discovery; fix the id |
| HTTP 400 about `tools` | the model requires tools, or the schema is invalid | give `scaledown/toolcall` a tools array, or use another model |
| HTTP 5xx | upstream fault | one retry, then fall back |
| 200 with `content: null` and reasoning tokens equal to the cap | reasoning ate the budget | raise `max_tokens` (300+) or use a non-reasoning model |
| 200 with an SSE `error` frame | provider error mid-stream | parse the frame, report its message, retry on another model |
| empty choices / no body | provider glitch | one retry, then fall back |

Fallback ladder: `recursive/flint-v1.1:free` → `nvidia/nemotron-3.5-super-vl:free`
→ `liquid/lfm-3-1.7b:free`. Do not retry the same model more than once per
request. Do not rotate keys or models to get past a 402.

## Token and cost discipline

- One tiny prompt per scenario. "Reply with exactly: pong" is enough for
  transport, streaming and usage accounting.
- Set `max_tokens` between 64 and 300. Do not leave it unbounded.
- Do not probe a model with a full chat history. Use a 1-2 message conversation.
- Do not run a long deep-research flow against free models: it needs a search
  provider and can spend thousands of tokens.
- Cap a run at roughly 2,000 total tokens. Count the `usage.total_tokens` in
  each response and stop when the budget is used.
- `usage.cost` for a free model is `0`. If it is non-zero, you picked a paid
  model by mistake. Stop and fix the id.

## byok-chat wiring (UI)

1. Settings → Endpoints → Add endpoint → OpenAI-compatible.
2. Base URL: `https://openrouter.ai/api/v1`.
3. API key: paste the key. It stays in browser storage.
4. Fetch models, or add the model id manually, for example
   `recursive/flint-v1.1:free`.
5. Set the price fields to 0 if the picker asks. A free model should report
   `cost: 0` in usage.
6. Send "Reply with exactly: pong" and check: streamed text appears, the reply
   footer shows tokens, Stats shows the model and $0.
7. Remove the test endpoint and the test chats when finished. Do not leave the
   key in a shared profile.

Keep model and search keys in the browser. Never move them into the Node server
or the Worker.

## Smoke recipe (copy-paste, no app)

```bash
ENV_FILE="${FREE_MODEL_KEY_FILE:?set FREE_MODEL_KEY_FILE to the .env holding KEY=...}"
KEY=$(sed -n 's/^KEY=//p' "$ENV_FILE" | tr -d '\r\n ')
MODEL="recursive/flint-v1.1:free"
curl -s -m 60 https://openrouter.ai/api/v1/chat/completions \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d "{\"model\":\"$MODEL\",\"messages\":[{\"role\":\"user\",\"content\":\"Reply with exactly: pong\"}],\"max_tokens\":64,\"stream\":false}" \
  | python3 -c "import sys,json;d=json.load(sys.stdin);print(d.get('error') or {'text':d['choices'][0]['message'].get('content'),'usage':d.get('usage')})"
```

Streaming check: add `"stream": true` and confirm `data:` lines arrive and end
with `data: [DONE]`.

## Using the app's own engine

`scripts/provider-smoke.mjs` and `tests/researchFlow.test.mjs` show the Node
pattern: `node --import ./tests/register-loader.mjs <script>` loads the
TypeScript modules. Build an `Ep` object with `name`, `url`, `key`, `model` and
`on: true`, then call the same request function the app calls. This tests the
real request shaping, tool loop, retries and usage accounting, not a hand-rolled
`fetch`. Do not commit the key or a script that reads it from a fixed absolute
path outside the repo; read the path from an environment variable instead.

A full run of `scripts/freeModelE2E.mjs` on 2026-12-09 gave 6 pass, 0 fail,
0 skip: key check, discovery (10 free models after excluding muse), stream
(2.9 s, 65 tokens, cost 0), a real tool call (4.5 s, 306 tokens, 437), a
readable error for a bad model id, and a cut-off reply with `finish: length`.

Minimum end-to-end matrix for byok-chat:

- endpoint discovery and manual model entry;
- one streamed reply with visible text;
- Stop mid-stream, then send again;
- one tool call (try a tool-capable free model; if none does it, report SKIP);
- one failure path (invalid model id) with a readable error;
- Stats: the attempt appears with 0 cost and the right model name;
- helper split: title/helper calls either appear as helper or are honestly
  listed as not recorded.

## Cleanup

- Kill any dev server you started.
- Remove temporary scripts, screenshots and browser profiles.
- Never commit `.env`, captures, or a script that prints the key.
- Report every 429, 402 or empty reply you saw, with the model id, so the user
  knows whether the key or the free pool is the limit.

## Known issues seen with this key

- `particle-ai/particle-1:free` returned HTTP 429
  `admission_queue_timeout` from the Particle AI provider, not from the key.
- `scaledown/toolcall:free` returned HTTP 400 until a non-empty `tools` array
  was supplied.
- `nvidia/nemotron-3.5-lightning:free` returned `content: null` with
  `max_tokens: 32` because all tokens went to reasoning.
- The key itself answered `/api/v1/key` and `/api/v1/models` normally. No 401 or
  402 was seen on 2026-12-09.
