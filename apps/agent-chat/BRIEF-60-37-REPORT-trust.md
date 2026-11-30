<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37) -->
# Brief 60-37 · Reload and ledger trust

## sst-ans.94 — Stop on either side wins

Already fixed on the lane base. Round-3 probe P6r targeted the discard path when a stopped
engine checkpoint sat beside a running control row. The current host detects either
difference, captures the engine Stop before discarding the checkpoint, and writes a signed
Stop under a fresh principal key. See `src/engine/host/host.ts:1450`.

The two cases in `test/host-reload-trust.test.ts:39` passed before production changes.
Each verifies that the host rejects work, changes the principal key, and exports one
cryptographically valid Stop under that new key.

## sst-ans.60 — Verified spend and mandate state

Partially open on the lane base. `src/engine/host/persist.ts:251` at the base verified
the ledger chain and then passed the saved runtime state through unchanged. The host read
the meter directly from its editable `paymentTotals` at base `src/engine/host/host.ts:357`.
The base `src/engine/host/world.ts:1010` then checked the editable revocation list against
the latest grant, so a storage-only revocation could discard a valid session.

`src/engine/host/persist.ts:390` now sums verified ledger reservations for both the
meter and the runtime gate. It rebuilds revocation state from engine ledger records and
the mandate version from the verified grant and signed mandate. The host omits rules and
meters for a revoked mandate. `src/engine/host/world.ts:1134` checks saved receipts against
the provider signature, verified receipt ledger row and signed order reference. A receipt
with a different order reference remains visible as saved history and cannot add spend.

The edited-total and storage-only-revocation cases in
`test/host-reload-trust.test.ts:66` and `:82` failed on the base. The complete older
database case at `:109` already passed and remains pinned. The existing recorded-revocation
cases at `test/host-persist.test.ts:1638` cover removing a genuine current revocation from
the state. That inconsistency still discards the snapshot and leaves the revoked rules
inactive. A rollback of the entire database still takes effect because its state and
ledger agree.

## sst-ans.61 — Saved history label and exports

Open on the lane base. The base `src/engine/engine.ts:185` restored Activity without
checking for consent. The base `src/engine/host/host.ts:1461` restored receipts as-is, and
the base `src/engine/engine.ts:585` put archived gate events in the trace export.
The base `src/engine/host/world.ts:449` also reused the merchants' saved private keys.

Restored Activity without matching verified consent, unverified receipts, and saved gate
passes now show “Shown from saved history. Not re-checked on this device.” Trace export
keeps event positions and uses a plain history caption in place of unverified evidence.
Records export accepts only device-signed JSON statements and excludes stored display
rows and merchant or payment-provider proofs. The three merchant runtimes keep their
private signing keys in memory. An in-flight payment retains the original merchant's
public verification material, checked against the shopper's ledger, to validate the
already-signed agreement after a worker restart. See `src/engine/engine.ts:175`,
`src/engine/host/trace.ts:6`, `src/engine/host/world.ts:491` and
`src/engine/host/host.ts:1598`.

The fake order reference, history label, and merchant-key tests failed on the base.
`test/host-reload-trust.test.ts:132` exercises the worker path, Activity, the chat
receipt, a saved gate pass and both exports. The original signature filter already
excluded invalid records. The fresh-worker payment case at `:236` failed during key
rotation until the pending checkout carried its public proof. The original store-page
publisher and provider are separate actors from the three merchant runtimes. A parked
first-time Fleet trust request still names the key it originally asked the user to trust.
The public-proof path covers a parked payment approval.

## sst-ans.88 — Incremental ledger reads

Open on the lane base. Base `src/engine/storage.ts:272` used `getAllKeys` and
`getAll` for every runtime's ledger on load. A 5,000-row test profile read 5,037 rows
during reopen.

When a runtime reaches 1,024 ledger rows since its previous boundary, the host appends
an engine-sealed ledger checkpoint and commits it alongside the existing state and
control rows. The startup loader reads the boundary and its suffix and verifies them
with the existing `MemoryLedger.from` chain verifier. The boundary carries the verified
prior spending, revocation and startup evidence needed to reopen. Older rows remain
available through the full-history storage read. See
`src/engine/host/persist.ts:455` and `src/engine/storage.ts:363`.

`test/host-incremental-load.test.ts:13` failed before the change. It now requires
fewer than 100 row reads on reopen, checks that every archived row remains, verifies the
full chain on an explicit read, and refuses an edited boundary. Existing profiles without
a saved boundary use a full verified load until a boundary is written. IndexedDB counts
ledger keys to catch missing or extra rows, while content checks before the boundary
require the full history. Activity and the trace use their existing bounded projections.
This test measures ledger row reads.

The exported `runtime/retention` helpers compact runtime state. Ledger deletion lives
in the reference engine's file-store code, so the app keeps the stored IndexedDB rows.
A complete database rollback remains undetectable without a counter outside browser
storage.

## Cross-lane edits

- `src/engine/storage.ts` adds the checkpoint suffix read to IndexedDB persistence.
- `src/engine/worker/serve.ts` routes the existing trace and Activity calls through the
  restored-history rules.
- `src/ui/screens.tsx` labels saved Activity and the recent-purchases list.

## Review round 1

Round 1 was written by Claude Opus 5.5 (Brief 60-37) after a Codex run of the brief was
blocked by its provider's content filter. Tests came first for every high and medium
finding. Each new test below failed on HEAD (abc74dc0) before the change and passes after it.

### Both reviews: the ledger boundary had no authenticated anchor (GPT high, Claude medium)

Fixed. When `RuntimeCursor.prepareCheckpoint` appends a boundary, it now has the device
principal sign `{type, runtime, seq, hash}` for the boundary row (`src/engine/host/persist.ts:667`).
The JWS uses the typ `errand-ledger-checkpoint+jws`, which no other record uses, and is saved
as the runtime's `ledgerSeal`. The boundary hash covers `lastPrunedSeq`/`lastPrunedHash`, the
previous row and the full evidence summary. On load, `runtimeCursor` checks the hash chain.
Before the cursor reads any evidence, `verifySeal` (`persist.ts:271`) checks the ES256
signature against the principal public key passed to `createWorld`. It also checks the
protected `typ` and `kid` (the key thumbprint) and that the payload matches the boundary at
`ledgerFrom`. A missing, foreign or mismatched seal follows the existing discard path. The
key is the same non-extractable key that signs the mandate, Stop and approvals. A substituted
key would also have to re-sign the mandate the engine verifies, which replaces the whole
session (the rollback limit stated under item 11, not a new gap). No probe is signed at
load. The checkpoint writer signs only when it writes a new boundary.

Tests (`test/host-incremental-load.test.ts`), from the Claude reviewer's PoC:
"refuses a resealed boundary that resets the shopper's spend" (`:177`) and "... drops a
recorded revocation" (`:194`) replace the last shopper row with a consistently hashed
boundary. That boundary has empty totals and revocations and moves `ledgerAuditHead`,
`ledgerFrom` and `ledgerThrough` to it. HEAD reopened with no notice. Now the session is
discarded: new key, no rules or meters. "refuses a signed boundary whose spend totals /
recorded receipt terms were edited and rehashed" (`:211`) starts from a genuine signed
boundary. It edits the evidence, then rehashes the boundary and every later row. HEAD
accepted both edits.

Residual risk: a profile with no boundary still loads through the unkeyed full chain, as
before this lane. A rewrite of the whole chain from genesis is not detected. Requiring a
seal on every load would discard every existing saved session. Refusing unsealed profiles
only after a first seal needs a marker outside browser storage, which is the same limit as
rollback.

### Both reviews: receipts older than the boundary became saved history (GPT medium, Claude medium)

Fixed by carrying the receipt evidence in the signed boundary. For the shopper,
`ledgerEvidence` now also accumulates three things. The first is the provider's valid receipt
verifications (protected-object digests). The second is the `payment-receipt-recorded` rows
(order, ledger reference, agreement terms digest). The third is the recorded agreement terms
(service, invoice, payee, amount). `RuntimeCursor.receiptEvidence()` merges the signed boundary
evidence with the retained suffix. `restoreReceipts` (`src/engine/host/world.ts:1166`) uses
that instead of scanning only the loaded rows. Activity rows depend on the same host receipts
(`src/engine/engine.ts:222`). "Download my records" exports only device-signed records, so it
needs no archive read. Test: "keeps receipts verified after their ledger rows fall behind the
boundary" (`host-incremental-load.test.ts:248`). It checks that the receipt row is older than
`ledgerFrom`, that the receipt is not labelled, that the meter is 1,200 of 2,000 and that the
next purchase asks for approval. HEAD labelled the receipt.

### GPT high: a saved Stop was lost when `#install` threw

Fixed. When `createWorld` throws before `#active` is set, `#isStopped()` was false and the
discard path opened a running session. The catch now also reads the saved shopper state's
`principalControl.stopped` straight from the raw snapshot (`savedEngineStop`, `persist.ts:347`;
`host.ts:1464`). An unverified stop only ever adds a stop, so a Stop on either side still
wins. Test: "keeps a saved engine Stop when another runtime's history cannot be restored"
(`test/host-reload-trust.test.ts:278`). The engine is stopped, the control row says running
and the provider's first ledger row is damaged. The session reopens stopped under a new key,
with exactly one valid signed Stop. HEAD opened a running session.

### GPT medium: receipt items and store name were not covered by the proof

Fixed by binding them. A restored receipt is now rebuilt from verified facts. The provider's
signed receipt fixes the order, payee and total. The recorded agreement (matched through the
receipt row's terms digest) fixes the item name (`terms.service`), invoice, payee and amount.
The store name and delivery line come from the fixed store record for the bound `storeId`.
If the saved receipt differs in any shown field, it is labelled saved history
(`world.ts:1166`, `src/engine/host/receipt-match.ts`). The chat receipt comparison in
`engine.ts` uses the same field comparison. Tests: "labels a saved receipt whose item names /
store name differ from the recorded agreement" (`host-reload-trust.test.ts:306`). Both keep
the genuine total and proof. HEAD showed both without the label.

### GPT medium: an Activity row could borrow a signed denial

Fixed. `signedDecision` (`engine.ts:66`) reads the device-signed `OwnerApproval` for the
row's action digest. A row is verified only when its outcome is what the record decided
(approve gives `go`, deny gives `stop`). An order row also needs an approval and a verified
receipt. The authority text shown comes from the record, not from storage. Test: "labels an
Activity row whose outcome differs from the signed decision it carries"
(`host-reload-trust.test.ts:333`). It uses a genuine signed denial. A row that claims `go` is
labelled. A `stop` row with that denial stays verified and shows the derived authority. HEAD
showed the `go` row unlabelled.

### GPT medium: the trace export kept unverified saved claims

Fixed by changing the export filter to an allowlist. `traceForExport` (`src/engine/host/trace.ts:11`)
now replaces every event saved before this load with a saved-history record. The one
exception is the principal's own chat words (`principal-instruction` from the principal).
Those keep their text, with a saved-history caption in place of the stored one. Saved step
titles are replaced the same way (`stepsForExport`). The existing persistence test that
expects the earlier "Hello Errand" chat line in a later export still holds. Test: "exports
saved principal Stop or Resume claims only as saved history" (`host-reload-trust.test.ts:387`).
It adds a saved agent-side "resumed" event and a principal chat line with an edited caption,
then checks the export schema, that neither claim appears, and that the principal's words do.
HEAD exported the resume claim.

### GPT medium: a parked Fleet trust request broke after a reload

Fixed, but differently from what the reviewer may expect. I confirmed the `unknown-key`
failure. Carrying the old public keys gets past it, but the approval then fails at
`check recipient fail source-unknown`. A trust approval pins exactly the key it was shown,
and "a pin never widens to another key". A fresh worker's Fleet signs with a new session key,
so a pin of the old key can never complete the purchase. Saving the store's private key
would undo item 4, and moving the pin to the new key would widen the principal's decision.
So the host now drops trust questions about a store key that did not survive the reload
(`#trustHolds`, `host.ts:1828`; `staleSessionKey`, `world.ts:1350`). It shows "A task was
interrupted when the page reloaded." and lets the purchase be asked again. That asks the
principal to trust the store's current key, and the purchase then proceeds. Test:
"withdraws a parked trust question about a store key that did not survive the reload"
(`host-reload-trust.test.ts:440`). HEAD showed a question that could only fail.

At the payment-approval stage, the parked messages still need the store's earlier public
keys. These are no longer pinned from ledger evidence. They are carried as `storeKeys`, which
the device principal seals once at the first parked checkpoint (typ `errand-store-keys+jws`,
bound to the store and checkout). `createWorld` verifies them, including both key thumbprints,
before trusting them (`verifyStoreKeys`, `persist.ts:312`; `world.ts:513`). I also checked a
Fleet purchase approved for trust, reloaded, and then approved for payment: it settles.

### GPT medium: the Stride website signing key was persisted

Fixed. `hasSessionKeys` (`world.ts`) covers the three stores and `PAGE_PUBLISHER`. Their
private keys stay in the worker's session cache and are not written to storage. The existing
key test now also covers the publisher (`host-reload-trust.test.ts:258`) and failed on HEAD.
Store-page reads after reloads remain covered by the reload purchase tests.

### Claude low: `merchantProof` was pinned from forgeable boundary evidence

Fixed. The boundary is now signed. The carried store keys are now the principal-sealed
`storeKeys` described above, so `verifiedKey` and `verificationMaterial` were removed. HEAD
also never checked that a carried `publicJwk` matched its `kid`. The thumbprint is now
checked. Covered by the resealed-boundary tests and the parked-payment test (`:237`).

### Claude low: `paymentReservations` were not rebuilt from the ledger

Fixed as far as the engine record allows. `restoreLedgerState` rebuilds reservations from the
recorded `payment-reserved` rows (from the boundary evidence plus the suffix). Amount and
period come from the ledger. A saved reservation with no recorded row is dropped. The engine's
`payment-reserved` record does not carry the action digest
(`packages/agent-reference/src/runtime/agent.ts:1172`), so the digest is kept from storage,
and only beside a recorded release. Test: "rebuilds payment reservations from the recorded
ledger rows" (`host-reload-trust.test.ts:464`). HEAD kept the edited amount and the
saved-only entry.

### GPT low: the read-count test did not bound key enumeration

Fixed. The checkpoint read no longer counts the whole ledger range. For each runtime it reads
only the retained rows and the key right after `ledgerThrough`. A row there, or a missing
retained row, follows the discard path (`src/engine/storage.ts:374`). The test helper now
counts every key that a range read or count walks. The 5,000-row test bounds both values
reads and walked keys below 100 (`host-incremental-load.test.ts:147`). HEAD walked 5,038
keys.

### Cross-lane edits (round 1)

- `src/engine/storage.ts`: the checkpoint suffix read only (no change to the tab lock).
- `src/engine/engine.ts`: Activity and chat receipt restore checks.
- New `src/engine/host/receipt-match.ts` (shared receipt field comparison).

## Verification

All commands ran in `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 62 files and reported 7 existing warnings,
  six in `src/styles.css` and one in `test/trace.test.ts`. The separate Biome
  error-level check passed for all 13 changed source and test files.
- `pnpm run typecheck` exited 0 with no diagnostics.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 1 after
  915.64 seconds. Vitest reported 15 passing files, one failing file, 264 passing tests
  and one failing test. The host-entry test rejected an engine ledger subpath import
  introduced by this lane. The repair reads the activation from the already-verified
  boundary and uses only the engine's host entry point.
- After the repair, `NODE_OPTIONS=--max-old-space-size=3072 pnpm exec vitest run
  test/host-boundary.test.ts test/host-reload-trust.test.ts test/host-incremental-load.test.ts
  --maxWorkers=1` exited 0. All 11 tests in three files passed in 32.83 seconds.
  The full suite ran once. Lint and typecheck were rerun after the repair and passed.

### Verification (round 1)

All commands ran in `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 63 files: no errors, and the same 7 existing
  warnings (six in `src/styles.css`, one in `test/trace.test.ts`).
- `pnpm run typecheck` exited 0 with no diagnostics.
- Before the changes, the 6 new or changed tests in `test/host-incremental-load.test.ts` and
  the 8 in `test/host-reload-trust.test.ts` failed on HEAD. After the changes, both files
  pass: 21 tests.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 0 in 965 s:
  16 files and 277 tests passed. It ran once.
- The changes are left uncommitted in the working tree.

## Review round 2

### sst-ans.60 — Authenticate every committed ledger tip

Still open at `7b135b5a`. `src/engine/host/persist.ts:378` accepted the suffix against
`ledgerAuditHead` from the same saved state. The boundary signature covered only the
boundary and its prefix. The test at `test/host-incremental-load.test.ts:300` changed a
real reservation after a genuine boundary and updated the hash links and saved head.
The original code reopened the session. The test at `:336` did the same with a real
`mandate-revoked` record. Its positive control also moved that record behind a new boundary
and confirmed the same device identity retained the revocation with no active rules or meters.
The earlier rule-retirement test remains in place.

`src/engine/host/host.ts:1659` derives one commitment over the set of runtime tips and
retained bounds in the transaction. `src/engine/host/persist.ts:863` signs a head record for
each runtime using the device principal's ES256 signing path. Each record covers its runtime
ID, final sequence and row hash, plus the common commitment. An unchanged ledger set can
reuse its signatures. At `persist.ts:408`, verification precedes chain and evidence restore.
The test at `test/host-incremental-load.test.ts:317` mixed two valid commits and failed with
individually signed tips. It passes with the common commitment. The representation test at
`test/host-persist.test.ts:1218` distinguishes the initial ledger signatures from the four
mandate and representation signatures and still requires zero signatures or passkey
checks on an unchanged reopen.

Pre-round-2 sessions with unsigned tips follow the discard path, including the existing Stop
recovery. A full rollback to an older authenticated session is still possible with browser
storage alone. The signed version-2 inline-row migration test still exercises moving a
verified checkpoint into separate rows.

### sst-ans.94 — Keep the raw Stop during ledger recovery

Still open for a missing retained row. `src/engine/storage.ts:356` used the absent restored
value as the snapshot, so the host's Stop fallback at `host.ts:1464` could not see the saved
shopper state. `storage.ts:361` now returns `invalid: true` with the raw snapshot and control
information. The host honours either Stop before discarding the session. The missing-row case
at `test/host-reload-trust.test.ts:288` failed on the base. The damaged-link control passed
before this fix. Both now require the fresh principal's signed Stop and refusal to run work.

### sst-ans.61 — Verify Activity consent and handle damaged chat receipts

Still open. At `src/engine/engine.ts:221` a signed approval and a verified receipt were checked
independently, with summary and price supplied by saved display rows. At `src/ui/chat.tsx:442`
a saved approval kept its confirmation icon and text. At `engine.ts:240` and
`src/engine/host/receipt-match.ts:17`, receipt comparison assumed a saved total and item list
were present.

`engine.ts:283` binds the saved row's action digest to the device-signed decision and the
approval's payment agreement to the order's verified receipt and ledger terms. Verified
purchase captions and prices come from those terms and receipts. The app shows saved-history
labels for unverified chat approvals and receipts. A malformed receipt gets a history caption
without formatting the missing amount. Device record export allows the four principal statement
types and excludes internal ledger signatures and merchant records. Trace export retains its
saved-history handling from round 1.

The borrowed-approval, unsigned chat approval and missing-total cases in
`test/host-reload-trust.test.ts:327`, `:379` and `:425` all failed before the changes. The
first uses two genuine purchases and checks both the rejection of the unrelated order and
the rebuilt caption and amount of the approved purchase. The missing-total case verifies the
meter survives startup and checks the rendered label.

### sst-ans.88 — Bound receipt evidence and leave history available

Still open for purchase-heavy sessions. `src/engine/host/persist.ts:449` carried each prior
reservation, receipt verification and agreement forward. `src/engine/host/world.ts:747` replayed
every fictional transfer during startup. `persist.ts:732` now carries totals, revocations,
active reservations, terms for a parked purchase, and proof for at most three recent receipts.
The full audit chain stays in IndexedDB. `persist.ts:647` authenticates an explicit archive
read against the already-verified tip. Activity asks for older proofs when a page or detail is
opened. The records export only needs principal signatures, so it makes no receipt-archive read.

Fictional transfers are journaled atomically with the provider ledger and checkpoint
(`src/engine/storage.ts:465`). The provider carries only the journal tip through each boundary.
`world.ts:767` replays the separate journal on the first subsequent settlement and checks the
chain, including sequence and digest, against that tip. Startup does not replay it. A new
purchase does not read older audit rows in IndexedDB. Storage implementations without a
separate journal reader can still recover transfers from the authenticated provider audit chain.

The extended 5,000-row test at `test/host-incremental-load.test.ts:152` makes eight real purchases
and forces genuine boundaries. Before the fix reload replayed eight transfers. The test now
checks zero at startup, fewer than 100 audit row reads and walked keys, three carried receipts
and their evidence, no settled reservations in the boundary, and the verified spend meter.
On demand it verifies an archived receipt, rejects it with a missing archived row, and rechecks
an older Activity purchase over the worker connection. An intermediate version read 9,631 audit
rows on the first subsequent payment. The final regression requires zero audit reads during that
payment and confirms the ninth transfer and updated meter.

These bounds cover audit reads, carried receipt proof and payment replay on startup. The app
still materializes saved chats and the reference runtime's operational state, including its
protocol replay data.

### Cross-lane edits (round 2)

- `src/engine/host/host.ts` carries the consumed consent digest and JWS into a settled
  purchase so new Activity rows can be verified after reload.
- `src/engine/storage.ts` keeps the raw checkpoint on an invalid ledger read and commits the
  fictional transfer journal alongside ledger rows.
- `src/engine/worker/proxy.ts` and `src/engine/worker/serve.ts` expose bounded consent checks and
  the on-demand receipt archive to Activity.
- `test/host-persist.test.ts` updates the existing signature-count assertion for the new ledger
  record type. The new regressions are in the two lane test files.

### Verification (round 2)

All commands ran in `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 63 files and reported the seven existing warnings,
  six in `src/styles.css` and one in `test/trace.test.ts`. The separate error-level check
  passed on all 14 changed TypeScript and TSX files.
- `pnpm run typecheck` exited 0 with no diagnostics.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` ran once and exited 0.
  All 284 tests in 16 files passed in 990.54 seconds. Coverage was 92.21% statements,
  87.24% branches, 96.65% functions and 95.73% lines.
- `git diff --check` passed. The changes are uncommitted in `apps/agent-chat`.

## Review round 3

### sst-ans.94 — Reconcile Stop with the authenticated shopper ledger

Still open at `e6460677`. The two saved flags alone controlled the mismatch check
(`src/engine/host/host.ts:1513` at the base). Editing both to running preserved a valid
ledger tip and reopened a genuinely stopped session as running.

The writer reconciles the control row and the engine state with the shopper's last applied
Stop or Resume after authenticating the shopper ledger. A disagreement uses the existing
discard path and preserves a Stop from any of the three sources. New boundaries carry the
last applied state under their existing seal. An older signed boundary that lacks that
summary and has no applied instruction in its suffix needs a full authenticated archive
read to recover the state. New boundaries keep that check bounded. See
`src/engine/host/host.ts:1530`, `src/engine/host/world.ts:505` and
`src/engine/host/persist.ts:688`.

`test/host-reload-trust.test.ts:74` failed on the base. It preserves the signed ledger,
edits both saved flags, and requires discard, a fresh signed Stop and refusal to run work.
`test/host-incremental-load.test.ts:282` exercises Stop behind a boundary and checks
that a later applied Resume takes precedence. It also bounds the read count when the
saved flags disagree with the sealed Stop.

### sst-ans.60 and sst-ans.88 — Cold reload and unsigned upgrade

Still open for cold idle reload. Ephemeral key rotation in
`src/engine/host/world.ts:935` at the base advanced the store ledgers. The unconditional
recovery checkpoint at `src/engine/host/host.ts:1566` then changed the shared commitment
and re-signed every runtime's tip.

A verified idle v3 reload keeps the refreshed store keys in memory. The first user
action that checkpoints the session commits any new store ledger rows. Startup still
checkpoints interrupted work and applied Stop requests. See `src/engine/host/host.ts:1594`.
`test/host-persist.test.ts:1218` opens the same IndexedDB rows through a distinct storage
instance. It failed before the fix with 13 principal ledger-tip signatures and zero
passkey requests. It now requires zero signatures, zero passkey requests, and an unchanged
saved checkpoint. The parked-payment test at `test/host-reload-trust.test.ts:266` checks
that the saved store mandate rotates when the user approves the resumed payment. The
incremental-load fixture now writes its seeded rows through an engine step.

The unsigned upgrade already discarded the snapshot and preserved Stop. The generic
notice at base `src/engine/host/host.ts:1520` omitted the reason and the old inline migration
fixture already carried device-signed tips. `src/engine/host/world.ts:482` now distinguishes
a snapshot with no signed tips and the host displays the reason. The genuinely unsigned
inline fixture at `test/host-persist.test.ts:1905` failed before the notice change. It
requires a new key, one fresh signed Stop and no restored mandate. The signed inline fixture
still covers migration of verified rows at `test/host-persist.test.ts:1936`.

The rehashed-boundary cases at `test/host-incremental-load.test.ts:530` now replace only
the boundary seal with a valid device signature for the differently hashed evidence.
The real rows, chain and tip signatures stay intact. Both cases failed under a mutation
that removed only boundary-seal verification and passed with that check restored.

### sst-ans.61 — Verified receipts and saved display cards

Still open. At base `src/engine/host/host.ts:2470`, the receipt display used the parked
product and variant. The host now uses the order reference from the admitted payment and
the same provider-proof and agreement checks used on reload
(`src/engine/host/world.ts:1160`, `src/engine/host/host.ts:2522`).
`test/host-reload-trust.test.ts:288` failed before the change. It swaps the saved $12 socks
and their variant for a $20 shoe from the same store, then checks the signed socks terms
in the immediate and reloaded receipts.

At base `src/engine/engine.ts:318`, a signed approval could leave an orderless Activity
row classified as a verified purchase. Restored purchase rows now require a matching
verified receipt and approval. Recent purchases requires an order reference. Saved rule
cards lack a binding to the signed mandate transition, so they display the saved-history
label and have no confirmation icon or Undo button. Current limits still come from the
verified mandate. See `src/engine/engine.ts:252` and `:318`,
`src/ui/screens.tsx:581` and `src/ui/chat.tsx:503`. Both tests at
`test/host-reload-trust.test.ts:433` and `:483` failed on the base.

### sst-ans.88 — Check the payment journal before reserving

Still open. Base `src/engine/host/world.ts:767` first replayed the journal inside the
provider's settlement effect. A missing row failed after the shopper had reserved the
payment, and the host returned a generic blocked purchase.

The host now verifies the journal before the first reservation or the submission of a
parked payment approval. It reports a saved-payment-history error and keeps any parked
request open when verification fails before submission. Idle startup retains its bounded
load and journal replay still happens on demand. See `src/engine/host/world.ts:815`
and `src/engine/host/host.ts:809` and `:2492`. The two cases at
`test/host-incremental-load.test.ts:329` delete a journal row after a genuine provider
boundary. The standing-mandate case failed initially because the session showed no error.
The parked-approval case failed with the preflight alone because the rollback handler
consumed the approval and returned a generic result. Both now require the specific error,
the original reservation count and the unchanged spend meter.

### Cross-lane edits

- `src/engine/host/host.ts` adds two payment preflight calls and uses verified terms for
  the receipt returned by settlement.
- `src/engine/{engine,types}.ts` and `src/ui/{chat,screens}.tsx` update saved Activity,
  Recent purchases and saved chat rule cards.
- `test/host-persist.test.ts` corrects the cold-reload and inline-upgrade fixtures.

### Verification (round 3)

All commands ran in `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 63 files with zero errors and seven existing
  warnings, six in `src/styles.css` and one in `test/trace.test.ts`. The error-level
  Biome check passed on all 10 changed TypeScript and TSX files.
- `pnpm run typecheck` exited 0 with no diagnostics.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` ran once and exited 0.
  All 292 tests in 16 files passed in 1,066.88 seconds. Coverage was 92.16% statements,
  87.27% branches, 96.59% functions and 95.76% lines.
- `git diff --check` passed. Changes are uncommitted in `apps/agent-chat`.
