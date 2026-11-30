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
