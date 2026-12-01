<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37) -->
# Brief 60-37 · Errand trust, tabs and reload hardening

The baseline results below come from the lane reports. The common base was
`12c08bf5`, shared with `origin/main`. The integration checkout includes #733.

## Beads

| Bead | Status on the base, cause and change | Regression and baseline result |
| --- | --- | --- |
| sst-ans.82 · Approval before face check | Open. The host checked decoded fields and called the identity provider before the engine verified the signature. It now uses the engine's approval preflight before contacting the provider or admitting evidence. A failure for the current ask follows the engine's refusal path. [Host](src/engine/host/host.ts#L1126) · [Face report](BRIEF-60-37-REPORT-face.md) | Forged signatures and altered payloads made one provider call and admitted a statement on the base. The regression requires zero calls and no admitted statements and checks that genuine approval still advances. [Test](test/face-check-order.test.ts) |
| sst-ans.94 · Stop on reload | The two-way mismatch check was already present. Later probes exposed a lost Stop on a damaged restore and when both saved flags contradicted the authenticated shopper ledger. Reload now reconciles all three sources and carries a Stop through discard with a fresh key and signed Stop. [Host](src/engine/host/host.ts#L1702) · [Trust report](BRIEF-60-37-REPORT-trust.md) | Both original mismatch directions passed on the base. Missing-row, damaged-runtime and dual-flag regressions caught subsequent gaps. The boundary test checks that a later authenticated Resume takes precedence. [Reload tests](test/host-reload-trust.test.ts) · [Boundary tests](test/host-incremental-load.test.ts) |
| sst-ans.60 · Verified spend and rules | Partially open. Restore accepted editable totals and revocations. It now rebuilds spend, reservations and mandate state from verified ledger evidence and signed mandates. Each runtime tip signs the same commitment, which binds the runtime IDs, retained bounds and tips in one checkpoint. [Restore](src/engine/host/persist.ts#L708) · [Checkpoint](src/engine/host/host.ts#L1899) · [Trust report](BRIEF-60-37-REPORT-trust.md) | Edited totals and storage-only revocations failed on the base. The complete older-database case already passed. Review regressions caught rehashed boundaries and suffixes and a mixture of individually signed tips from different commits. [Reload tests](test/host-reload-trust.test.ts) · [Ledger tests](test/host-incremental-load.test.ts) |
| sst-ans.61 · Saved history | Open. Restored display rows and trace passes were trusted directly, and merchant keys were saved. Errand now verifies consent and receipts against signed decisions and recorded terms. Unverified rows show “Shown from saved history. Not re-checked on this device.” The records export includes only allowed device-signed statements. Trace export sanitizes archived claims. Fictional merchants and the page publisher keep their private keys in memory. [Activity](src/engine/engine.ts#L391) · [Trace](src/engine/host/trace.ts#L11) · [Trust report](BRIEF-60-37-REPORT-trust.md) | Unverified Activity, order references and stored keys failed on the base. Reviews added regressions for borrowed decisions, altered terms and malformed cards, and exercised both exports and a parked payment after key rotation. [Tests](test/host-reload-trust.test.ts) |
| sst-ans.66 · Tab takeover | Open. The lock queue had no way to ask its new owner to yield after reload or focus. Takeover requests use the existing channel and normal Web Locks queue. The sequence-numbered flush and confirmation wait for checkpoint and chat writes, and a visible owner checks verification and pending work. A waiting tab stays read-only. The IndexedDB owner generation fences reads as writer and owner-only mutations. [Host](src/engine/host/host.ts#L475) · [Worker](src/engine/worker/serve.ts#L148) · [Tabs report](BRIEF-60-37-REPORT-tabs.md) | The initial simulated-tab regressions failed before the change. Review coverage includes stale grants, pending work, interrupted handover, hidden live sampling, composer drafts and focus during release. [Tab tests](test/tab-takeover.test.ts) · [Storage tests](test/host-persist.test.ts#L245) |
| sst-ans.67 · Read-only Stop | Open. A read-only Stop surfaced an IndexedDB error after one write, and reset had incomplete ownership checks. Stop now has three retries at 25, 50 and 100 ms. A conflict refreshes control before signing again. An I/O retry reuses the signed instruction. Start over requires ownership of both modes before clearing either. [Host](src/engine/host/host.ts#L693) · [Tabs report](BRIEF-60-37-REPORT-tabs.md) | Retry and reset regressions failed before the fix. The transaction-abort regression checks four attempts, the failure message, identical saved checkpoint and restoration of chats, Activity and signed records. [Tests](test/stop-write-retry.test.ts) |
| sst-ans.88 · Incremental load | Open. IndexedDB loaded the full chain on every reopen. Startup now verifies each signed boundary and its suffix, and reads older rows on demand. Payment transfers are journaled in the same commit and verified before the next settlement. The retention helpers compact runtime state. The full audit rows remain available for explicit history reads. [Storage](src/engine/storage.ts#L394) · [Boundary](src/engine/host/persist.ts#L769) · [Trust report](BRIEF-60-37-REPORT-trust.md) | The 5,000-row regression read 5,037 rows on the base. It now bounds row reads and key walks below 100, checks zero payment replay on startup, and checks archive verification and damaged journals. [Tests](test/host-incremental-load.test.ts) |
| sst-ans.62 · Phone hold | Open. The helper charged the 1.2-second hold and engine reply to the same five-second wait. It now releases Space after the completed hold removes the control, then uses the existing Playwright expect timeout for the engine reply. [Helper](e2e/browser.ts#L27) · [Misc report](BRIEF-60-37-REPORT-misc.md) | The phone case failed 4 of 60 times before and passed 40 of 40 afterward in the misc lane. The hold-completion Vitest passed before the helper change and failed when a mutation kept the button mounted. Engine latency can still exhaust a five-second wait under load. [Test](test/hold-rerender.test.ts) |
| sst-ans.149 · Worker CSP | Open. The smoke collected window violations, and the harness followed symlinks. Worker CSP violations now travel to the window as diagnostic messages. The production harness checks directories and allowlisted files with `lstat`. [Worker](src/engine/worker/serve.ts#L110) · [Harness](e2e/production-server.ts#L21) · [Misc report](BRIEF-60-37-REPORT-misc.md) | Both worker diagnostic cases failed on the base. The production smoke includes the shipped-worker check and a test-only worker that expects exactly one forwarded violation. [Unit tests](test/worker-csp.test.ts) · [Smoke](e2e/production.smoke.ts#L108) |
| sst-ans.158 · Legacy Roadrunner claim IDs | The publisher fallback was already in #733. The integration fixture starts from a current-format checkpoint, admits a random subjectless claim at both ends of the exchange, then checkpoints and reseals all runtime tips against the shared commitment using the same device key. [Test](test/host-legacy-page-claims.test.ts#L59) · [Misc report](BRIEF-60-37-REPORT-misc.md) | The scenario passed on the original base and failed after the signed-tip check because the fixture replaced heads under stale seals. The repaired test still requires the same principal key on both reloads, delivery under the legacy ID, the quoted upsell stopped by the gate, and settlement of the authorized purchase. |
| sst-ans.71 · Trust boundary | The base described the worker and gates separately. The README and “How this works” now state that the app uses a message-only worker interface, the gates depend on model output staying data, and detecting whole-session rollback requires a counter outside browser storage. [README](README.md#L78) · [Page](src/ui/screens.tsx#L620) · [Misc report](BRIEF-60-37-REPORT-misc.md) | Copy review found the missing boundary statements on the base. |

## Review rounds and residual risks

- **Face, rounds 1–3.** Round 1 restored refusal recording and handled a clock
  correction between preflight and submit. Round 2 bound the fallback to the
  current ask. Round 3 kept that ordering and left a record-only hook for
  nonmatching approvals to follow-up. [Face report](BRIEF-60-37-REPORT-face.md)
- **Trust, rounds 1–3.** Round 1 sealed boundaries and tightened Stop and receipt
  restore. Round 2 authenticated the full set of tips, bounded archive reads,
  and journaled provider transfers. Round 3 reconciled the ledger's Stop, kept
  idle reload from re-signing, and checked the journal before reserving payment.
  [Trust report](BRIEF-60-37-REPORT-trust.md)
- **Tabs, rounds 1–5.** Round 1 renewed and rechecked takeover requests and
  bounded chat flush. Round 2 guarded failed incoming reads and late saves.
  Round 3 added the IndexedDB owner generation and sequenced handover. Round 4
  added final window confirmation, released failed lock grants and bounded
  revision-conflict retries. Round 5 preserved drafts, let hidden tabs yield
  during stalled sampling and made passive refresh failures recoverable.
  [Tabs report](BRIEF-60-37-REPORT-tabs.md)
- A complete rollback to an older authenticated session is undetectable
  without a counter outside browser storage. A genuinely unsigned legacy
  checkpoint is discarded on upgrade, with any Stop recovered under a fresh
  key. Legacy claim IDs work inside a signed checkpoint. A real unsigned
  pre-upgrade profile loses its saved state and therefore cannot satisfy the
  two-reload preservation requirement as written for that profile.
- Filed follow-ups include sst-ans.250, sst-ans.251 and sst-ans.252. The engine preflight
  is present through sst-ans.250. The record-only refusal follow-up is
  sst-ans.252. [Face report](BRIEF-60-37-REPORT-face.md)

## Merge conflicts

| File | Resolution |
| --- | --- |
| [e2e/browser.ts](e2e/browser.ts) | Kept the revised hold behavior and added the background-tab helper. |
| [e2e/production.smoke.ts](e2e/production.smoke.ts) | Kept worker CSP diagnostics and used the background-tab helper for cross-tab Stop. The trace assertions already include the upstream fix in `0a3e5940`. |
| [src/engine/engine.ts](src/engine/engine.ts) | Restored and saved verified Activity consent within the tab's chat context. Chat saves carry the owner generation, and trace export applies the saved-history filter and checks the captured context. |
| [src/engine/host/host.ts](src/engine/host/host.ts) | Combined the owner and revision refresh checks with incremental checkpoint loading. The host seals the full set of tips before the owner-fenced commit. |
| [src/engine/storage.ts](src/engine/storage.ts) | Kept retained-suffix reads and the raw snapshot for Stop recovery on invalid reads. The same fenced transaction writes the signed checkpoint, appended ledger rows, payment journal and control. Clearing deletes the journal inside the owner fence. |
| [src/engine/worker/protocol.ts](src/engine/worker/protocol.ts) | Kept CSP diagnostics as a separate message alongside sequenced state, result and error messages. |
| [src/engine/worker/proxy.ts](src/engine/worker/proxy.ts) | Kept the non-object guard and sequence tracking while forwarding CSP diagnostics to the console. |

The existing trust test fixtures also needed to acquire an owner generation
before seeding chat rows. The Stop-retry test now compares the stored chat and
Activity row exactly and expects the verified purchase caption on reload.

## Integration verification

The checkout's `.git` is read-only. The requested merge exited 128 when Git
tried to lock `ORIG_HEAD`. Running the same command with a temporary Git
directory at `/tmp/solid-sdk-6037-merge.c45O4jb3` exited 1 and reported the
seven conflicts above. The resolutions are in the shared working tree and
the temporary index has Git's original merge stages. No add or commit ran.

Commands ran from `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0 after formatting the legacy fixture. Biome checked
  73 files with zero errors and seven existing warnings. The initial run
  exited 1 on fixture formatting.
- `pnpm run typecheck` exited 0 with zero diagnostics after updating the
  trust test fixtures. The initial run exited 2 with eight missing-argument
  diagnostics on the new fenced chat write API.
- The additional Biome error-level check passed for all 24 changed TypeScript
  and TSX files. `git diff --check` passed.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm exec vitest run test/host-legacy-page-claims.test.ts test/worker-csp.test.ts --maxWorkers=1`
  exited 0. All three tests in two files passed in 14.36 s.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1`
  ran once and exited 1 in 1,114.21 s. It passed 336 tests in 22 files and
  failed one test in `stop-write-retry.test.ts`. The reloaded approval card
  displayed “Bought Trail socks at Stride & Co” from the verified order. The
  test had expected the original approval prompt. The corrected test checks
  exact restored chat with the verified caption, unchanged Activity and
  signed records, and the same raw chat row before and after the failed Stop.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm exec vitest run test/stop-write-retry.test.ts --maxWorkers=1`
  exited 0. All seven tests passed in 12.01 s after the correction. Lint,
  typecheck and the Biome error-level check passed again.
- `PW_CHROMIUM=/opt/pw-browsers/chromium npx playwright test --trace off --workers=1`
  exited 1 during server startup, before any browser tests. Running the
  configured Vite command directly confirmed
  `listen EPERM: operation not permitted 127.0.0.1:5191`. The requested
  Chromium path resolves to an executable.
- `PW_CHROMIUM=/opt/pw-browsers/chromium npx playwright test --config playwright.production.config.ts --trace off --workers=1`
  exited 1 during server startup, before any browser tests. The production
  server reported `listen EPERM: operation not permitted 127.0.0.1:5192`
  and Playwright's readiness probe reported `connect EPERM` on that port.
  The existing `agent-trace/0.2` assertion was never reached.

## Final review

- **Stop on reload.** A missing or malformed retained provider row invalidated
  the storage read before the host reached the shopper cursor. Before discarding
  a failed restore, the host now checks the raw Stop flags and can independently
  verify the shopper's signed ledger tip and retained rows. A recovered Stop is
  signed again under the fresh session key. Full restore still verifies the
  shared commitment across all runtimes. Both regression cases reopened as
  running on the original code with both editable flags set to running. They
  now require a stopped session, a rejected tool call and a verifiable Stop
  under the fresh key. [Host restore](src/engine/host/host.ts#L1702) ·
  [Shopper ledger recovery](src/engine/host/persist.ts#L407)
- **Chat and Activity restore.** Receipt projection could write after the read
  completed even when restoring the saved history failed. The window now
  stays read-only on a collection or verification failure until a restore
  succeeds. It skips malformed individual entries, shows the saved-history
  notice and preserves valid entries through receipt projection. The four
  regression cases reproduced the restore exceptions or the overwrite on the
  original code. They check the notice, valid rows and saved data, and the
  return to writable state after a successful restore.
  [Window restore](src/engine/engine.ts#L317) ·
  [Entry validation](src/engine/saved-chat.ts)
- **Saved trace step titles.** Checkpoint restore drops titles whose keys are
  outside the saved step range and filters malformed keys and values. Valid
  saved titles receive the saved-history label in the export. The idle-reload
  regression exported the out-of-range title on the original code. It now
  requires a schema-valid export with the in-range title labelled and the
  forged title absent. [Snapshot validation](src/engine/host/persist.ts#L185)

All seven regressions are in [host-reload-trust.test.ts](test/host-reload-trust.test.ts).

### Verification

Commands ran in `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` passed with seven existing warnings. The Biome error-level
  check on all eight changed TypeScript and TSX files and `git diff --check`
  passed.
- `pnpm run typecheck` passed.
- `npx vitest run test/host-reload-trust.test.ts --maxWorkers=1 --coverage.enabled=false`
  passed all 30 tests in 95.74 seconds.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` ran once
  and passed all 344 tests across 23 files in 1,161.72 seconds. Coverage passed
  with 95.61% of lines and 87.51% of branches covered.

## Final review 2

- **Malformed chat key.** IndexedDB treated any mismatched `kid` as a missing
  chat record. The read now rejects a present row with a malformed device key
  ID, which keeps the tab read-only and prevents receipt projection from
  replacing the saved chat. Both the numeric and malformed string cases
  overwrote the row on `1bb7a2fc`. The regressions check the original chat and
  Activity on disk, then restore the correct key and verify that writes are
  enabled after the saved data loads. [Storage](src/engine/storage.ts#L613) ·
  [Tests](test/host-reload-trust.test.ts#L689)
- **Malformed active chat.** Restore used to abort when filtering removed the
  selected chat. It now opens the first readable chat in saved order and shows
  the saved-history notice. When every chat is unreadable, the tab displays
  any readable Activity and keeps the stored record read-only. Both cases
  hid the intact data on `1bb7a2fc`. The regressions check that another chat
  can be opened and saved, and that the Activity-only view preserves the raw
  record. [Restore](src/engine/engine.ts#L317) ·
  [Tests](test/host-reload-trust.test.ts#L765)
- **Saved trace titles.** The step range check admitted titles for steps with
  no retained events. Restore now keeps string titles only for steps present
  in the retained events. The schema-valid export on `1bb7a2fc` included the
  title key for step `0` without an event. The regression also checks that a
  title backed by a retained event keeps its saved-history label and that
  future and nonnumeric keys are dropped. [Restore](src/engine/host/persist.ts#L185) ·
  [Test](test/host-reload-trust.test.ts#L1096)
- **Receipt projection.** Dropping a malformed purchase Activity row could
  trigger a second copy of its receipt and limit chip because projection
  only checked for the order in Activity. Projection now compares the
  receipt's displayed fields against receipts in the restored chats before
  adding a chat message. The regression produced a duplicate in the active
  chat on `1bb7a2fc`. It checks that Activity is rebuilt and both chats are
  preserved in memory and on disk. [Projection](src/engine/engine.ts#L1062) ·
  [Test](test/host-reload-trust.test.ts#L850)
- **Authenticated Stop.** Both missing and invalid provider-row cases passed
  on `1bb7a2fc` with the raw Stop flags set to running. The host already
  verifies the shopper ledger independently before discarding a failed
  checkpoint. [Host](src/engine/host/host.ts#L1703) ·
  [Tests](test/host-reload-trust.test.ts#L383)

### Verification

Commands ran in `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` passed with seven existing warnings. The Biome error-level
  check on the four changed TypeScript files and `git diff --check` passed.
- `pnpm run typecheck` passed.
- `npx vitest run test/host-reload-trust.test.ts --maxWorkers=1 --coverage.enabled=false`
  passed all 35 tests in 104.27 seconds.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` ran once
  and passed all 349 tests across 23 files in 1,088.51 seconds. Coverage passed
  with 95.65% of lines and 87.61% of branches covered.
