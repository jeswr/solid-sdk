<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
# 60-06h Errand session trace

Errand's Activity details and chat cards now project check lines from the same trace events.
A held payment shows P1–P6. A released payment shows the payment checks in emitted order,
including P7/P8 and the inbound receipt check where they ran. Other actions use the generic
outbound checks. The UI shows the verdict, core reason code and exact gate caption, including
`not-applicable` checks. The reference engine supplies captions as the display text for these
events. Older blocked and mortgage cards whose saved records predate the trace links can
show “Gate checks are unavailable.”

Activity downloads compact `agent-trace/0.1` JSON and reports the count of any earlier events
omitted by retention. The app host uses the reference runtime's existing `instruct` entry point
to record scripted-session input in `chat.text` as part of the existing tool checkpoint.
A text-only reply gets its own instruction checkpoint. Standard-mode tests exercise a verified
WebAuthn assertion and check that neither its bytes nor the credential ID reach the export.
Live-model sessions withhold the trace export. Under the explorer's configured origin and
`/app/` path, a trace of at most 4,000,000 bytes can be handed over through the fixed session
storage key. Activity keeps the download available when a trace is too large for hand-over.

The shell and disabled composer are visible while the app waits to load the host. Retry reloads
the page so the browser can fetch a failed module again. The pages build serves the host in a
separate chunk. The standalone HTML inlines JavaScript and CSS, uses local font fallbacks and
starts the host after the shell. The artifact's JavaScript is part of the initial HTML payload.

Changes are limited to `apps/agent-chat`. The app engine, host adapter and chat persistence
supply the export and check projection. The UI, Vite configuration and README cover the
browser paths. Vitest tests cover the trace, bundles, retention and passkeys. A new Playwright
case covers the startup shell, retry, download and hand-over.

## Historical blockers from 60-06h

- After a $20 sneaker purchase and a $12 socks reorder under a $100 Stride limit, an $85
  jacket asks for approval. The held payment emits P1–P6. P5 passes with `limit-exceeded`
  and P6 reports `ask-principal` with `approval-required`. It returns before the generic
  outbound checks. The original probe failed its six-generic-check and
  `limits-approval / ask-principal` assertions. The lead directed the UI to show the
  native payment events.
  [Outbound payment branch](../../packages/agent-reference/src/gates/outbound.ts)
  [Payment checks](../../packages/agent-reference/src/gates/payment.ts)
- The 418-event trace after the socks reorder was 16,868,041 bytes of compact JSON in the
  original probe. The explorer rejected it at its 12,000,000-byte limit. The host's
  10,000-event limit kept every event. The lead directed payload compaction within the existing
  schema and a 4 MB hand-over budget.

## Payload measurements

The unmodified 897-event five-flow probe exported 20,282,735 compact UTF-8 bytes.
The event-kind totals include each event's fields and JSON punctuation. The field totals
count the serialized values and exclude enclosing keys and separators.

| Event kind | Bytes |
| --- | ---: |
| Check | 13,819,459 |
| Message in | 1,827,038 |
| Message out | 1,806,034 |
| Propose | 1,187,819 |
| Decision | 858,480 |
| Ask principal | 376,362 |
| Principal reply | 375,296 |
| Store | 27,666 |

| Field | Bytes |
| --- | ---: |
| `settlement` | 16,538,418 |
| ↳ `facts` | 16,483,540 |
| ↳ `objects` | 22,914 |
| ↳ `sameDocument` | 17,030 |
| ↳ `suite` | 2,882 |
| `packet` | 3,162,531 |
| ↳ `layers` | 1,447,286 |
| ↳ `rdf` | 855,672 |
| ↳ `jsonld` | 819,928 |
| ↳ `attachments` | 13,750 |
| ↳ `context` | 3,042 |
| `actionScope` | 132,080 |
| `refs` | 76,057 |
| `caption` | 68,011 |
| `rule` | 45,277 |
| `actionDigest` | 35,446 |

The export keeps the first byte-identical settlement payload per action or packet. Unlabelled
copies of a payment document can be tied back to an action when the same recorded document has
one payment action digest. The JSON Schema accepts packet metadata by itself or with the full
RDF group, so the export drops only identical copies of the complete JSON-LD, RDF, context and
attachment metadata group for the same packet ID. An RDF invocation can also appear as the
signed content layer's optional raw payload, commonly about 196 KB per payment. The export
keeps the first byte-identical copy of that raw view for the same packet ID and retains the
layer summary and digest. The export preserves all retained events and their check fields.

## Flow timing and export size

Host timings come from the original headless Vitest probe. The export column shows the
compacted traces exercised through the app's Session, including the checkout variant and
scripted visitor messages.

| Flow | Slowest host step | Time | Compact trace bytes |
| --- | --- | ---: | ---: |
| Blocked upsell | Choose sneakers and block upsell | 1,758 ms | 498,289 |
| Set limit and pay | Set limit and retry payment | 2,846 ms | 1,400,219 |
| Reorder socks | Buy socks under the limit | 2,186 ms | 2,291,622 |
| Over-limit jacket | Check the payment | 1,603 ms | 2,700,159 |
| Mortgage, with income only | Admit the simulated face check | 1,510 ms | 3,521,122 |

The timings cover host calls in Vitest. Browser rendering, IndexedDB and platform passkey
verification were outside that measurement. Every export checkpoint passed the reference
schema and the explorer's actual `parseLocalTrace` through `AX.takeTraceSession`, executed in a
Node VM with the storage key removed on open. The test reads the integrated explorer source
when available and falls back to the local 60-08 commit `ff5c6baf9` on this branch.

## Bundle measurements

| Output | Minified bytes | Test budget |
| --- | ---: | ---: |
| Pages entry JavaScript | 277,177 | Separate from host |
| Pages host JavaScript | 2,322,589 | 2,555,000 |
| Standalone HTML artifact | 2,629,394 | 2,893,000 |

The budgets round up the measured size plus 10%. The bundle test builds both modes into a
temporary directory and scans the outputs for Vite browser externals, `async_hooks`, the
reference test-key label and test doubles.

## Verification

Before the change, the transfer and live-mode tests failed because the export controls and
`sessionTrace()` did not exist. The initial compaction was rejected by the JSON Schema when
it removed only part of a packet's RDF group. Complete-group compaction passed both
validators, but one run still exceeded the budget at 4,059,216 bytes. Omitting identical
RDF invocation payloads on later views of the same packet brought the session below the
budget. An early implementation put typed input in a separate checkpoint, which moved the
existing receipt recovery test's interruption point. Recording it in the tool checkpoint
restored that test.

- Reference compilation used
  `npx --no-install tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
- App typecheck, Biome on changed TypeScript, both Vite CLI builds, the RDF discipline and app
  duplication guards, and `git diff --check` passed.
- The workspace-wide Turbo gate includes the prohibited reference-package build. Verification
  used targeted commands and the tracked reference traces, outlines and manifest have an empty diff.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1 --coverage.reportsDirectory=/tmp/errand-60-06h-b-verified-coverage`
  passed 228 tests in 13 files. Coverage cleared every threshold at 91.85% statements,
  86.46% branches, 96.53% functions and 95.70% lines. The isolated output directory keeps
  the final coverage report independent of earlier runs.
- Playwright requires the lead's browser environment. The new case was added and left unrun.

## Proposed tracker beads

- Emit the generic outbound checks for held payments in the reference engine. Keep the
  payment-specific checks, verdicts, reasons and captions and test the held branch.
- Move the reference engine host to a Web Worker and measure browser responsiveness in the
  five demo flows. The slowest host step in every headless Vitest flow took over one second.

## Proposed hosted pages content policy

Serve this as an HTTP header for the pages build. Use same-origin fonts or system fallbacks
so the pages can drop the external font links. This policy was left for deployment review.

```http
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'self'
```

## Review fixes (60-06h-c)

- **L1.** The host returns the stop decision's archive sequence with the blocked result.
  The regression runs two real add-on stops with the same reason in one buy call. Before
  the fix the card linked to the later stop at sequence 37. It now links to its own stop
  at sequence 34 and shows that gate run's failed mandate check.
- **L2.** Released and held payments retain the payment-specific view and also show every
  non-passing check. A stopped payment shows its full gate run. The stopped-payment
  fixture initially lost the two generic checks after P1–P8, including the failed
  limits-and-approval check. The five-flow assertion for non-applicable checks on the
  released payment also failed before the fix.
- **L3.** A receipt needs a passing inbound receipt check, its admitting decision and an
  earlier released payment whose order ID and invoice match the engine-recorded facts.
  The test buys two products and changes the second receipt's counterparty-written
  `ref` in the trace used by Activity. The old projection showed the first payment's
  checks. The test now checks the second payment's gate run and the unavailable fallback
  for an unverified order link.
- **L4.** The host checkpoints live use before starting the model and restores the
  marker with the trace. Export waits for writer ownership and chat refresh. A real
  live send set the flag and survived a successful save and reload before the fix.
  The failed-chat-save reload and the delayed chat refresh during writer handover
  both exposed a scripted export before the fix.
- **L5.** The README and export notice describe how to locate the kept settlement
  copy using the action or packet link, the preceding inbound message in the same
  gate run, or a unique payment action with matching facts. The new notice assertion
  failed before the documentation change.
- **L6.** Activity directs read-only tabs to the active tab for trace export. The
  read-only Activity regression initially rendered the preparing status while the
  engine could return an empty trace. It now checks the active-tab message and the
  absence of an export.
- **L7.** Inlining escapes the exclamation mark in `<!--` inside scripts. The artifact
  bundle test injects that sequence followed by `<script` and verifies the emitted
  escaping for both the opener and the closing tag. The opener assertion failed
  before the fix.
- **L8.** The five-flow test uses the WebAuthn verification path, observes the actual
  registered credential and signed assertion bytes before export, and checks their
  absence and the absence of a private JWK `"d"` member in the exported JSON. The pages
  bundle test walks the entry chunk and its static imports using Rollup's module
  graph. It confirms that the reference modules occur in the build and that none
  occur in the startup graph. The module graph assertion passed on the original bundle.

### Verification

- `NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1`
  passed all 237 tests in 13 files. Coverage cleared all thresholds at 91.84% statements,
  86.53% branches, 96.72% functions and 95.71% lines.
- The app typecheck, Biome at error level on the changed files, RDF discipline and
  app duplication guards, and `git diff --check` passed.
- The git diff for the tracked traces, outlines and `scenario-runs.json` is empty.
  Playwright remains for the lead.
