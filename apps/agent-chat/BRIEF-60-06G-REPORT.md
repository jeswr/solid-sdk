<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
# 60-06g Errand UI cutover

Errand now opens the reference engine host through `Engine`. The two cores propose through
the same tools. The host supplies the questions, purchase receipts, spending meters,
disclosure list, blocked reasons and mortgage decision. The UI requests a passkey
ceremony for each signed response and for resume. Stop signs immediately with the device
key. The first run asks the principal to sign the starting mandate and representation.
Setting or raising a limit from a purchase also signs a denial of the original request
in that ceremony, then the host proposes the purchase against the new mandate. A
chosen variant is part of the signed checkout terms and is displayed on its approval.

## Files

- `src/engine/{engine,session,core,types,storage,presentation}.ts` and
  `src/engine/host/{host,world,mandate,persist,tools}.ts` contain the app cutover.
  The old `parties.ts` and `world.ts` were removed. The host owns the fictional parties
  and the legacy IndexedDB row is deleted without interpreting its contents.
- `src/ui/{App,approval,chat,screens}.tsx` and `src/ui/passkey.ts` use host-backed
  state, the existing verification checks, and the compact-JWS records download.
- `test/{engine,approval,passkey,storage,cutover-boundary,host-persist,host-shopping,host-stop}.test.ts`
  cover the new paths. `e2e/demo.spec.ts` and `README.md` follow the host flow.
- In `packages/agent-reference`, `src/{gates/common,gates/inbound,mechanisms/statements,runtime/agent}.ts`
  and `test/{payment-mandate-reload,principal-stop}.test.ts` implement and test
  the representation and trust approval beads.

## Beads

| Bead | Work and verification |
| --- | --- |
| sst-ans.83 | Every newly signed Errand representation names the mandate ID and version. Paired runtime startup and reload check the binding and window. Peers compare the signed binding and window to their verified mandate. The tests refuse superseded and overlong representations. |
| sst-ans.85 | Verified stopped snapshots retain their original stop statement. A discarded stopped snapshot gets a fresh key and a signed stop. Host persistence tests exercise both and compare the exported stop records. |
| sst-ans.86 | Host persistence tests exercise unknown-runtime rows (P1), v3 inline rows (P4), v2 with separate rows (P5), non-verified results carrying the correct challenge, malformed results and boxed challenges (P8) and cancellation through the WebAuthn adapter (P11). The passkey test verifies the WebAuthn prefix for every changed byte of a draft (P10). |
| sst-ans.89 | A verified pre-stop trust approval is refused with `stopped-by-principal` in the returned result and the ledger. Since the merge of PR #705, a pre-stop payment approval is refused with the same reason. App and engine tests check these outcomes. |
| sst-ans.93 | R4 changes the saved display list and checks both the restored question and the actual release. The host derives offered fields from the intent under the approval digest. |
| sst-ans.95 | Host tests substitute a correctly signed representation with a different digest, return a signature over an altered representation draft, and flip the saved stop bit in either direction. The reference startup test supplies a valid signature on a superseded representation. |
| sst-ans.97 | The blocked card uses the implementation-statement gate's check caption when the gate event has no rule object. The live tool proposal test checks the displayed reason and caption. |

## Verification

Before implementation, the import-boundary test failed on the legacy consent imports
and parties module. R4 showed an empty disclosure after a saved display-list edit.
The pre-stop trust test returned `approval-denied`. The replacements pass through
the reference gate.

- Reference compile used `npx --no-install tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
- `pnpm --filter @jeswr/app-agent-chat typecheck`,
  `pnpm --filter @jeswr/app-agent-chat lint --diagnostic-level=error` and
  `pnpm --filter @jeswr/app-agent-chat build:artifact` passed.
- `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=2 --coverage.reportsDirectory=/tmp/errand-verified-coverage`
  passed all 190 tests in 11 files. Coverage cleared all configured thresholds at
  95.39% lines, 91.48% statements, 85.33% branches and 96.59% functions.
  Line coverage was 97.70% for the core, 96.59% for Engine, 100% for Session,
  97.26% for storage and 94.01% for the host. The prior 60-06f report recorded
  95.47% overall line coverage. Parity with the prior per-file results was not established.
- Reference Vitest passed 60 tests in `payment-mandate-reload`, `principal-stop`,
  `runtime-graph-ingress`, `challenge-approval`, `approval-release`,
  `settlement/receipt-admission` and `settlement/replay`. A second run passed
  24 tests in `runtime-packets`, `sender-rate`, `inbound-closing` and `single-use`.
- `pnpm run check:rdf-discipline`, `pnpm run check:app-duplication` and
  `git diff --check` passed.
- `node scripts/check-no-trace-change.mjs` reported six committed-content differences
  on both the unmodified base and the cutover. A separate comparison of 667 regenerated
  trace, outline and manifest files in two temporary copies found them byte-for-byte
  identical. The worktree's tracked traces, outlines and scenario manifest are clean.
- Playwright was updated for both configured widths. Browser execution requires the
  local listener excluded by this lane.

## Proposed follow-up beads

- Connect the Activity detail checks to the reference gate events in 60-06h.
  This cutover preserves the screen and records download, with brief host-backed
  entries for asks, purchases, blocks and mortgage decisions.
- Resolve weekly or allowance periods through the mandate vocabulary decision.

## Coverage restoration (60-06g-b)

The inventory retains the design removals for weekly and allowance limits, rule
ancestry, and writing without Web Locks.

### Replaced tests

The inventory uses base file names and line numbers. Parameterized cases are grouped
under their original test name. Existing protocol coverage is identified separately
from a new app test.

| Base test | Replacement or coverage note |
| --- | --- |
| `engine.test.ts:65` refuses a signed message with reason %s (%j) | Reference `runtime-graph-ingress.test.ts` “refuses the legacy signed envelope with %s (%j)”. |
| `engine.test.ts:82` admits timestamps with offsets and checks freshness against their instants | Reference `runtime-graph-ingress.test.ts` “uses the instants of the exact legacy offsets, including fractional expiry”. |
| `engine.test.ts:94` refuses the same message id across deliveries, including changed signed content | Reference `runtime-graph-ingress.test.ts` “deduplicates the legacy delivery and refuses changed signed price content”. |
| `engine.test.ts:111` admits a receipt for the matching order after refusing it for a different order | Existing reference `settlement/receipt-admission.test.ts` and `settlement/replay.test.ts`. |
| `engine.test.ts:130` tracks the same message id independently for two pinned senders | Reference `runtime-graph-ingress.test.ts` “verifies two pinned senders independently and detects reuse of a protocol message IRI”. Reference messages identify themselves with globally scoped IRIs. Both pinned senders can deliver their own scoped message ID once. Runtime admission refuses reuse of the same full IRI. |
| `engine.test.ts:149` reports pass only for the checks that ran | Existing reference `runtime-graph-ingress.test.ts` and App `host-shopping.test.ts` trace assertions. |
| `engine.test.ts:170` signs fresh ids, the intended audience and a window from the engine clock | Reference `runtime-graph-ingress.test.ts` “signs fresh message IDs, the exact audience and a 15-minute clock window”. |
| `engine.test.ts:229` (a)-(d): refuses the injected upsell, sets a limit, buys within it, asks over it | App `engine.test.ts` “runs the four shopping flows through Session.” |
| `engine.test.ts:276` (e): shares less with the lender, asks for a face check, gets a signed decision in principle | App `engine.test.ts` “runs the mortgage flow through Session and signs the narrower proposal separately.” |
| `engine.test.ts:306` stop cancels a pending approval and refuses further work | App `engine.test.ts` “accepts Stop without a passkey…” and `host-stop.test.ts` “voids a waiting approval…” |
| `engine.test.ts:320` an unconfirmed store gets approve-once only | App `engine.test.ts` “refuses unoffered responses…” and `host-shopping.test.ts` Fleet trust tests. |
| `engine.test.ts:412` restores %s usage before gating another purchase | App `host-persist.test.ts` “restores Session chats, receipts and limit meters before the next purchase.” Weekly and allowance paths were removed. |
| `engine.test.ts:431` refuses a stale tab's purchase and reloads the winning spend | App `host-persist.test.ts` “rejects a stale optimistic generation and reloads the winning spend”. |
| `engine.test.ts:450` preserves Stop and a reset when tabs have no Web Locks | App `storage.test.ts` “stays read-only when the browser offers no Web Locks.” The engine host requires a writing lock. |
| `engine.test.ts:474` retries a stale tab's Stop and cancels a run without Web Locks | App `storage.test.ts` “stays read-only when the browser offers no Web Locks.” The engine host requires a writing lock. |
| `engine.test.ts:505` lets a read-only page stop the owner and reflects reset in both modes | App `host-persist.test.ts` “retains the writer across Start over and clears the read-only Session” and “applies a non-writing tab’s signed stop…”. |
| `engine.test.ts:599` reloads the latest snapshot before enabling a queued tab after the owner closes | App `host-persist.test.ts` “releases a read-only Session…” and “applies a non-writing tab’s signed stop…” |
| `engine.test.ts:640` keeps Stop and removes spending rules on disk after a failed save | App `host-persist.test.ts` “retains the last checkpoint and durably halts…” |
| `engine.test.ts:657` saves a spend reservation before asking the store to place the order | App `host-persist.test.ts` “recovers a committed receipt in its chat and Activity exactly once after interruption”. |
| `engine.test.ts:675` rolls back the durable reservation when Stop cancels an unconfirmed order | App `host-persist.test.ts` “rolls back an unconfirmed order on Stop during %s (receipt creation)”. |
| `engine.test.ts:698` rolls back an unconfirmed order after another tab saves its reservation | App `host-persist.test.ts` “rolls back an unconfirmed order on Stop during %s (Stop from a read-only tab during receipt creation)”. |
| `engine.test.ts:738` does not send an order if the reservation write fails | App `host-persist.test.ts` “retains the last checkpoint and durably halts…” |
| `engine.test.ts:759` records a completed simulated face check as simulated in the saved activity | App `host-persist.test.ts` “stores the simulated face-check Activity label across reload”. |
| `engine.test.ts:788` exports verifiable consumed approvals and signed rule history without chats | App `engine.test.ts` “runs the four shopping flows through Session.” The same test verifies each exported JWS. |
| `engine.test.ts:817` drops a pending request and records the interruption in its chat | App `host-persist.test.ts` “reports a reload during work…” and “restores a pending payment approval…” Pending asks now recover. |
| `engine.test.ts:844` drops an unused $field entry before reloading | App `host-persist.test.ts` “discards the entire checkpoint after … tampering.” |
| `engine.test.ts:918` warns about bad records and clears an unsupported snapshot | App `host-persist.test.ts` “discards the entire checkpoint after … tampering.” |
| `engine.test.ts:938` stops after the first save fails and can reset during a later approval | App `host-persist.test.ts` “retains the last checkpoint and durably halts…” App `engine.test.ts` “clears chats, rule state, signed records and device identity on Start over.” |
| `engine.test.ts:958` warns and prevents resume when it cannot clear a failed save | App `host-persist.test.ts` “retains the last checkpoint and durably halts…” |
| `engine.test.ts:972` reports a failed disk reset while clearing the in-memory session | App `host-persist.test.ts` “clears the in-memory session and reports a failed disk reset”. |
| `engine.test.ts:985` keeps Stop across reload and clears state and key on Start over | App `engine.test.ts` “clears chats, rule state, signed records and device identity on Start over.” |
| `engine.test.ts:1054` a revoke during the raise's %s signature prevents replacement activation | App `host-persist.test.ts` “refuses a superseded raise while its %s signature is in flight”. Monotonic mandate versions replaced legacy rule ancestry. |
| `engine.test.ts:1087` revoking the original after two raises immediately removes the active descendant | Mandate versions replace legacy rule ancestry. App `engine.test.ts` “applies a per-purchase limit and signs a turn-off while stopped.” |
| `engine.test.ts:1103` follows transitive ancestry even when signed rules list only their direct predecessor | Mandate versions replace legacy rule ancestry. App `engine.test.ts` “applies a per-purchase limit and signs a turn-off while stopped.” |
| `engine.test.ts:1149` rechecks a revoked ancestor after receipt signing and before committing the effect | App `host-persist.test.ts` “aborts an old-version purchase when turn-off is signed %s (during receipt signing)”. Monotonic mandate versions replaced legacy rule ancestry. |
| `engine.test.ts:1176` revocation immediately disables a rule behind an approval and persists across Stop | App `host-persist.test.ts` “aborts an old-version purchase when turn-off is signed %s (during payment authorisation)”. |
| `engine.test.ts:1204` can revoke while already stopped without a new action run | App `engine.test.ts` “applies a per-purchase limit and signs a turn-off while stopped.” |
| `engine.test.ts:1214` rechecks a rule revoked after authorization but before the purchase starts | App `host-persist.test.ts` “aborts an old-version purchase when turn-off is signed %s (before checkout starts)”. |
| `engine.test.ts:1242` compares signed approval timestamps as instants, including at expiry | App `host-persist.test.ts` “compares the exact legacy signed approval times as instants at expiry”. |
| `engine.test.ts:1274` closes retained callbacks on sampling %s before draining or fallback | App `engine.test.ts` “rejects invalid live arguments and closes tool dispatch after sampling.” |
| `engine.test.ts:1295` drains accepted tools after sampling settles while rejecting new dispatch | App `engine.test.ts` “drains accepted live tools after the model returns and blocks retained callbacks.” |
| `engine.test.ts:1330` normalizes defaults before deduplication and rejects invalid or unknown arguments | App `engine.test.ts` “serializes live proposals and deduplicates retries within a request.” App `engine.test.ts` “rejects invalid live arguments and closes tool dispatch after sampling.” |
| `engine.test.ts:1360` validates every live tool before accepting an operation | App `engine.test.ts` “rejects invalid live arguments and closes tool dispatch after sampling.” |
| `engine.test.ts:1402` automatically settles approval expiry and releases queued actions | App `engine.test.ts` “settles an expired question…” and `passkey.test.ts` “writes no approval if the sheet closes…” |
| `engine.test.ts:1430` settles a stale sheet on %s even before its timer fires | App `engine.test.ts` “settles an expired question…” and `passkey.test.ts` “writes no approval if the sheet closes…” |
| `engine.test.ts:1455` discards the %s signature when signing reaches the approval deadline | App `host-persist.test.ts` “discards a %s signature completed exactly at the approval deadline”. |
| `engine.test.ts:1503` rejects a validly signed receipt with a different %s | Existing reference `settlement/receipt-admission.test.ts` and `settlement/replay.test.ts`. |
| `engine.test.ts:1534` rejects a replayed signed receipt for a second purchase | Existing reference `settlement/receipt-admission.test.ts` and `settlement/replay.test.ts`. |
| `engine.test.ts:1557` commits Activity and its receipt with the ledger before cancellable rule refresh | App `host-persist.test.ts` “recovers a committed receipt in its chat and Activity exactly once after interruption”. |
| `engine.test.ts:1617` binds answers to the displayed request and digest and accepts one answer only | App `passkey.test.ts` “uses a verified passkey result once and refuses it for any other payload.” |
| `engine.test.ts:1651` serializes concurrent purchases against the same budget | App `engine.test.ts` “serializes live proposals and deduplicates retries within a request.” App `engine.test.ts` “runs the four shopping flows through Session.” |
| `engine.test.ts:1664` consumes a purchase approval before a failed store exchange can reuse it | App `host-persist.test.ts` “consumes the exact signed approval after failed %s (payment submission)”. |
| `engine.test.ts:1676` consumes sharing approval even when the application pauses: %s | App `host-persist.test.ts` “consumes the exact signed approval after failed %s (lender acceptance, evidence delivery, decision reply)”. |
| `engine.test.ts:1686` preserves %s usage and lifetime across two raises | App `engine.test.ts` “runs the four shopping flows through Session.” Weekly and allowance paths were removed. |
| `engine.test.ts:1712` fresh applications require fresh face checks after %i ms | Existing reference `challenge-approval.test.ts` and App `host-mortgage.test.ts` face check tests. |
| `engine.test.ts:1724` an expired signed face check does not authorize release | Existing reference `challenge-approval.test.ts` and App `host-mortgage.test.ts` face check tests. |
| `engine.test.ts:1749` pauses the mortgage application when the signed bank reply is refused (%s) | App `host-persist.test.ts` “pauses the mortgage after the exact legacy %s bank reply”. The exact legacy expiry and future-issued face-check cases also run in “refuses the exact legacy %s face-check timestamp”. |
| `engine.test.ts:1804` rejects a signed attestation with the wrong %s | Existing reference `challenge-approval.test.ts` and App `host-mortgage.test.ts` face check tests. |
| `engine.test.ts:1833` Stop during receipt creation permanently cancels the purchase across resume | App `host-persist.test.ts` “rolls back an unconfirmed order on Stop during %s (receipt creation)”. |
| `engine.test.ts:1851` Stop during a lender reply prevents the decision workflow continuing | App `host-persist.test.ts` “stops the mortgage flow %s and stays stopped after reload (during lender reply verification)”. |
| `engine.test.ts:1871` serializes live tools and does not restart purchases after a sampling failure | App `engine.test.ts` “serializes live proposals and deduplicates retries within a request.” |
| `engine.test.ts:1889` deduplicates retries of the same live tool call within one request | App `engine.test.ts` “serializes live proposals and deduplicates retries within a request.” |
| `engine.test.ts:1906` allows one purchase from an unestablished store without establishing trust | App `host-shopping.test.ts` “continues the held Fleet checkout after a signed trust answer.” |
| `engine.test.ts:1922` one approval cannot authorize concurrent copies of a purchase | App `passkey.test.ts` “uses a verified passkey result once and refuses it for any other payload.” |
| `engine.test.ts:1940` sharing consent is spent even if the evidence exchange fails | App `host-persist.test.ts` “consumes the exact signed approval after failed %s (evidence release)”. |
| `engine.test.ts:1952` rejects a face check issued in the future | Existing reference `challenge-approval.test.ts` and App `host-mortgage.test.ts` face check tests. |
| `engine.test.ts:1974` Stop invalidates queued tasks as well as an in-flight receipt | App `engine.test.ts` “invalidates a live callback and queued task when Stop interrupts sampling.” |
| `engine.test.ts:1996` Stop before bank release prevents submission and uses up sharing consent | App `host-persist.test.ts` “stops the mortgage flow %s and stays stopped after reload (before bank release)”. |
| `engine.test.ts:2012` Stop during receipt verification prevents a ledger write | App `host-persist.test.ts` “rolls back an unconfirmed order on Stop during %s (receipt verification)”. |
| `engine.test.ts:2039` falls back safely when sampling fails before any tool executes | App `engine.test.ts` “falls back to scripted tools only when sampling failed before dispatch.” |
| `engine.test.ts:2050` live search, explanation and application use the gated engine | App `engine.test.ts` “presents the host’s spending rules when a live tool explains them” and “drains accepted live tools…”. |
| `engine.test.ts:2079` a late live tool cannot act after Stop and resume | App `engine.test.ts` “invalidates a live callback and queued task when Stop interrupts sampling.” |
| `engine.test.ts:2102` revoking a signed limit preserves spend and restores approval requirements | App `engine.test.ts` “applies a per-purchase limit and signs a turn-off while stopped.” App `engine.test.ts` “runs the four shopping flows through Session.” |
| `engine.test.ts:2125` search handles empty, filtered and single-result requests and unknown product IDs | App `engine.test.ts` “filters the catalogue and rejects an unknown product before proposing a purchase.” |
| `engine.test.ts:2144` denied sharing does not begin the evidence exchanges | App `host-mortgage.test.ts` “records a signed face-check denial…” and “denies the first exact action…” |
| `engine.test.ts:2156` an approval signed just before Stop cannot authorize a later task | App `engine.test.ts` “accepts Stop without a passkey…” and `host-stop.test.ts` “voids a waiting approval…” |
| `engine.test.ts:2175` a face check signed just before Stop cannot authorize a later release | Existing reference `challenge-approval.test.ts` and App `host-mortgage.test.ts` face check tests. |
| `storage.test.ts:35` discards the whole snapshot for %j | App `host-persist.test.ts` “discards the legacy chat snapshot…” and “discards the entire checkpoint after … tampering.” |
| `storage.test.ts:49` drops a tampered spending rule and invalid activity proof, keeping good signed records | App `host-persist.test.ts` “discards the entire checkpoint after … tampering.” The host also verifies exported signatures against the device JWK. |
| `storage.test.ts:84` discards a key that cannot sign for the pinned public key | App `host-persist.test.ts` “rejects a saved private key that cannot sign for the pinned public key before releasing a payment.” Detection is on first use because verified reload avoids an ES256 signature. |
| `storage.test.ts:105` commits a single structured-cloned value per mode and awaits transaction completion | App `host-persist.test.ts` “publishes neither a result nor a subscriber update before the checkpoint,” “retains the last checkpoint…” and “keeps separate standard and demo keys…” |
| `storage.test.ts:212` uses the generation fallback when the browser offers no Web Locks | App `storage.test.ts` “stays read-only when the browser offers no Web Locks.” The engine host requires a writing lock. |
| `passkey.test.ts:955` rejects a superseded check, a copied result, and a successful check replayed on a later request | App `passkey.test.ts` “uses a verified passkey result once and refuses it for any other payload.” |
| `passkey.test.ts:990` refuses verification that resolves after expiry | App `engine.test.ts` “settles an expired question…” and `passkey.test.ts` “writes no approval if the sheet closes…” |
| `passkey.test.ts:1011` challenges and signs the exact %s, refusing a post-check edit | App `passkey.test.ts` “uses the verified edited limit bytes…” and App `engine.test.ts` “runs the mortgage flow through Session and signs the narrower proposal separately.” |


### Defects found

- A browser interruption after settlement could leave the debit with no chat receipt or
  purchase Activity. The same engine checkpoint now holds the receipt and its projection
  metadata. The app links both projections by order reference and recovers them on reload.
- Failed exchanges could restore an unanswered approval. The rollback checkpoint now
  consumes the verified answer without transmitting the failed release or reserving spend.
- A purchase could run under the old mandate while a signed change waited on the host queue.
  The host checks for a newer signed version before releasing or checkpointing an in-flight
  purchase.
- The host checked the deadline before signing but could return a signature completed at
  expiry. It now rechecks the pending question and session after signing.
- A failed disk clear could leave the old chat visible in memory. Start over now clears
  the in-memory session and reports the disk failure.
- Reference ingress accepted calendar dates that JavaScript normalized and could truncate
  fractional expiry during compact envelope verification. It now checks the written
  calendar time and compares the signed timestamps with the receiving clock.
- The mortgage flow lost the simulated face-check Activity label and hid a refused bank
  reply behind a generic reason. It now persists the label and reports the ingress reason.

### Verification

- App tests grew from 190 to 217. All 217 passed in 11 files with the requested
  memory limit and one worker. Coverage cleared every threshold at 95.45% lines,
  91.63% statements, 85.56% branches, and 96.31% functions. The brief records
  79.24% branch coverage before restoration. The focused reset test also checks
  that Start over preserves the live-core connection.
- The three focused reference files grew from 34 to 47 tests. All 47 passed
  with one worker.
- Agent-reference compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  The trace checker reported the same six content differences against committed
  traces in a clean HEAD copy and in the changed worktree. Tracked traces, outlines,
  and `scenario-runs.json` have no diff.
- App typecheck, Biome, RDF discipline, app duplication, and `git diff --check`
  passed. Playwright and loopback socket tests were outside the sandbox verification.

## Playwright fixes (60-06g-c)

- **Read-only tab takeover.** Start over published the new principal key to the waiting
  tab before the owner created the next chat. The chat projection only reloaded when that
  key changed, so acquiring the writer lock under the same key left the waiting tab on its
  empty view. It now reloads the latest saved chat before enabling writes. The Vitest
  regression covers handover after Start over and checks that opening a chat during the
  reload cannot overwrite the owner's chat.
- **Accounts preview.** The preview opened on Chat, where the first-run setup sheet
  intercepted the Accounts click. The preview now opens on Accounts. Switching to Chat
  still requires setup before the user can send a message.
- **Mortgage with both statements.** The exact visible amount is now asserted as
  `up to $272,000` in the Decision in principle card, both before and after reload.
  `src/engine/host/world.ts` supplies a $320,000 price and $48,000 deposit. The lender
  assesses the $272,000 application against Paywell's $90,000 annualised income and
  the 4.5 loan-to-income cap in `packages/agent-reference/profiles/mortgage.json`.
  The supplied deposit meets the equity check. The card renders the amount and the
  decision label in separate elements.
  The face-check helper also asserts the exact question from Harbour Bank, whose
  balance-statement handler requires a face check. North Bank issues the decision.
- **Mortgage with income only after editing during a hold.** The same exact amount
  is asserted after the fresh hold. The lender accepts the narrower proposal and
  applies the same income test without a disclosed balance. The Income assertion remains.
- **Platform WebAuthn and the second receipt.** Pointer exit could cancel the keyboard
  hold on Just this once before the app requested another passkey assertion. The timer now
  follows the input that started it. Vitest reproduced the cancelled keyboard hold and
  verified that an independently authorised $85 jacket purchase after the $12 socks
  purchase produces a second receipt through the host with the $43 standing limit in place.

The tab takeover, Accounts preview and keyboard approval regressions failed before
the fixes. The final run of
`NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1`
passed all 220 tests in 11 files. Coverage cleared every threshold with 91.71% statements,
85.76% branches, 96.32% functions and 95.47% lines. App typecheck, Biome on the changed
files and `git diff --check` passed. Chromium is unavailable in the sandbox. The phone
and desktop Playwright rerun remains for the lead.

## Chat durability (60-06g-d)

- The engine serializes chat writes and publishes replies, approvals, receipts and
  Activity after the corresponding save completes. It saves linked chat and Activity
  entries together. The principal's own message still appears immediately.
- A failed chat write shows the existing storage notice and keeps the in-memory chat.
  The next successful write can save the full chat, including the retained content.
- The new controllable-storage tests reproduced the early reply and approval updates
  and the missing failure notice before the fix. They cover a second engine reading
  the reply as soon as the writer publishes it, a later save waiting its turn, and
  the approval and receipt staying hidden with their Activity until saved.
- The requested single-worker Vitest run passed all 223 tests in 11 files. Coverage
  cleared every threshold with 91.73% statements, 85.8% branches, 96.56% functions
  and 95.5% lines. App typecheck, Biome and `git diff --check` passed.
- The unchanged phone and desktop Playwright takeover test could not start in this
  sandbox because loopback access to the Vite server was denied (`EPERM`).

## Review round 1 fixes (60-06g-e)

- Inbound verification returns `malformed` for invalid envelope timestamps and uses the
  same clock ticks for the time window and lifetime. The signed and unsigned JSON-LD
  regressions reproduced the acceptance of timestamps without an offset. A verified
  owner approval also now refuses an invalid verification clock, which the pre-fix
  test showed could admit it. Approval attestations compare issuance and expiry against
  one clock reading and require both comparisons to succeed.
- Peer representation now checks the resolved mandate ID along with its version and
  validity window. The test reproduced acceptance when the resolver returned a
  same-version mandate for a different ID.
- The host carries either saved Stop state through discard, signs a fresh Stop, and
  persists it. The engine-only Stop case resumed before the fix. Both control mismatch
  tests now require Stop to survive the next reload with the same signed record.
- The boundary test checks namespace imports, re-exports, and literal dynamic imports,
  and bars UI imports of agent-reference and its subpaths. A temporary source fixture
  demonstrated that the original check missed the violations and the new check reports
  them. A host-level replay test presents the same verified passkey result for identical
  draft bytes. It fails if the used-challenge guard is removed.
- The injected-upsell browser test asserts the exact gate heading for the product card's
  default size 9, grey. The gate builds the payment question, and the approval sheet
  renders it as its heading. A local demo session confirmed the exact heading string.
- Agent-reference compiled via `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  Graph ingress, payment mandate reload, challenge approval, and principal Stop passed
  all 60 focused tests in four files with one worker. Git confirmed zero changes to
  committed traces, outlines, and `scenario-runs.json`.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1`
  passed all 224 tests in 11 files. Coverage cleared every threshold with 91.71%
  statements, 85.84% branches, 96.56% functions, and 95.51% lines.
- Both TypeScript checks, Biome at error level, and `git diff --check` passed.
- Payment-approval Stop reason parity arrived with the merge of PR #705. The lead's
  Playwright run passed 22 of 22 tests.
