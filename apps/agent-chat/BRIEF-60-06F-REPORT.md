<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# 60-06f · Errand engine host persistence

## Changes

- `src/engine/storage.ts` adds a version 2 checkpoint beside the legacy gate's version 1 path. An IndexedDB transaction updates the runtime snapshots, ledger deltas, keys, payment settlement history, trace, and generation together. IndexedDB clones the merged checkpoint as one record. The same transaction updates a separate generation watermark and principal pin. The interruption marker and stop inbox live in the control row.
- `src/engine/host/{host,index,persist,world}.ts` adds `EngineHost.open`, checkpoint admission, runtime recovery, Web Lock handover, and standard/demo reset. Non-extractable keys stay in the host's private fields and IndexedDB. The host drains the in-page bus and completes trace projection before publishing. A generation conflict discards the live world, and a queued signed stop goes through the engine before the writer releases another result.
- `packages/agent-reference/src/{runtime/agent,store/ledger,trace/recorder}.ts` enforces the saved head for host-managed ledgers through the structural `reloaded` member, checkpoints startup, and lets Errand drain completed trace events. The file ledger retains its separate verified crash-tail recovery protocol. The email and ingress fixtures now pair state and ledger checkpoints while preserving their original assertions.
- `test/host-persist.test.ts`, the engine's `test/loadable-stores.test.ts`, and `e2e/host-persist.spec.ts` cover the new behavior. The PR #697 storage tests are unchanged.

## Verification

The first host test run failed all 17 tests because the persistence entry points were missing. The first engine run failed the two regressions for a new empty ledger paired with saved state and a missing startup checkpoint. The final tests also exercise signed approval replay, spend and halt after reload, publication ordering, a mid-transaction abort, tampering, lock handover and a stop during a write, separate demo keys, interruption notices, and trace retention.

- `pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1 --coverage.reportsDirectory=/tmp/w-eng-f-final-coverage` passed all 223 tests across seven files, including the 22 persistence tests and the unchanged PR #697 suite. Coverage cleared all thresholds with 95.44% lines, 86.18% branches, 96% functions, and 92.04% statements.
- The reference engine compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`. The tracked trace corpus, outlines, and scenario-run manifest are unchanged.
- The targeted reference Vitest runs passed 77 tests across loadable stores, ingress, email, and sender rate, then 27 across mandate reload, principal stop, task budgets, trace linking, and scenario publication. The browser-platform Vitest configuration passed 11 tests.
- App and engine typecheck and lint passed. The app lint reported six existing CSS warnings. The engine's RDF pipeline reported zero failures and 216 existing allowances. The root RDF and app-duplication guards and `git diff --check` passed.
- A Vite browser library build with the host entry point and writes disabled succeeded. Vite reported two mixed static/dynamic import notices.

## Trust boundary and follow-up

- `sst-ans.73` is implemented. The engine regressions cover a fresh ledger paired with a saved head, an in-process restart after startup, and a structurally marked restored ledger. The host rejects a missing ledger and saves a checkpoint at startup.
- `sst-ans.71` has in-page controls. The model can propose actions through named tools with validated arguments and supply text for display. The import test keeps the model core outside the host and runtime implementation. The persistent host holds the principal signing key in a private field and exposes fixed consent actions. In standard mode, the page's passkey adapter must authorize the exact draft bytes before the host signs a spending change, approval, or resume. Stop needs no passkey. The tests cover inert model text, rejection of a failed passkey check, and the absence of exported private material or assertion bytes. The default mandate at installation requires approval for every payment.
- Proposed bead linked to `sst-ans.71`. At the UI cutover, put the host and runtime behind a dedicated worker with a narrow message protocol. The window owns the WebAuthn ceremony, which uses the digest of the worker's exact draft. The worker owns ordinary signing and verifies the result through that protocol. The headless host and legacy UI have no shared worker protocol in this lane. Private fields and a worker both leave same-origin IndexedDB visible to other same-origin script. If the threat includes arbitrary same-origin JavaScript, isolate the signer and storage on a separately trusted origin.
- The separate watermark detects rollback of the checkpoint row, including an older consistent state, ledger, and head. A browser-origin-wide backup can also restore the watermark and pin. IndexedDB and Web Locks provide no external monotonic anchor. A rollback-resistant counter for that threat would require a trusted service or equivalent external anchor.
- The host's real-browser test is ready for the lead. Playwright was left unrun because the sandbox disallows the loopback server. The production UI continues through the legacy gate until 60-06g.
- Tracker status was left unchanged. No `bd` executable or beads store was available, and the primary checkout is outside this lane's writable paths. No commits, pushes, or PRs were made.
