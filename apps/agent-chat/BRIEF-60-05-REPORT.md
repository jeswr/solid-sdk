<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
# Brief 60-05 report

## Changes

- `src/engine/{engine,session,storage,types}.ts` save and restore a versioned IndexedDB
  snapshot with chats, activity, signed consent, spending history, Stop and the
  non-extractable signing key. Restore validates the schema, checks that the key pair
  agrees and verifies the consent records. Meters are rebuilt from the spending ledger.
  Interrupted tasks leave a message in their chat. Unused approvals, pending requests and
  face-check attestations stay in memory. Simulated Face ID has its own snapshot and key.
- `src/ui/{App,screens,chat}.tsx` show storage and restore notices, add hold-to-confirm
  Start over, put Accounts behind `?preview=accounts`, and download signed consent as
  JSON with the device public JWK and verification instructions. The export omits chat text.
- `test/{engine,storage}.test.ts` cover budgets and allowances, invalid snapshots and
  proofs, transient consent, storage errors, reset, Stop and export verification.
  `e2e/demo.spec.ts` covers shopping reloads, download, reset and Accounts preview in
  both viewport projects. (The lane's sandbox-only `EPERM` skip was reverted by the reviewer.) `README.md` describes the new behavior.

## Verification

| Command | Result |
| --- | --- |
| `pnpm --filter @jeswr/app-agent-chat test` before adding cases | 153 passed. |
| `pnpm --filter @jeswr/app-agent-chat exec vitest run test/engine.test.ts test/storage.test.ts` before implementation | Five engine regressions failed. Budget and allowance usage disappeared, export and persistence flush were unavailable, and Stop was lost. The storage suite could not import the missing adapter. |
| `pnpm --filter @jeswr/app-agent-chat test` after implementation | 174 passed. Coverage is 97.88% lines, 89.48% branches, 97.05% functions and 95.30% statements. All configured thresholds passed. Engine lines are 97.87% and storage lines are 98.11%. |
| `pnpm --filter @jeswr/app-agent-chat typecheck` | Passed. |
| `pnpm --filter @jeswr/app-agent-chat lint` | Passed with six existing CSS warnings. |
| `pnpm run lint:root` | Passed with existing warnings. |
| `pnpm --filter @jeswr/app-agent-chat exec vite build` | Passed. |
| `CI=1 pnpm --filter @jeswr/app-agent-chat test:e2e` | In the lane sandbox, 16 skipped; rerun by the reviewer outside the sandbox, all 16 passed. Before adding the skip, Vite could not start. A direct loopback probe returned `listen EPERM`, and a direct Chromium launch also failed on sandboxed socket operations. |
| `git diff --check` | Passed. |

The full workspace gate was left unrun because it would build `agent-reference` and
regenerate its traces. Changes are in the worktree.

## Proposed tracker beads

- Verify the phone and desktop flows against real Chromium IndexedDB in a runner that
  permits loopback.
- Coordinate concurrent Errand tabs. The app serializes writes within each page, while
  simultaneously open tabs can overwrite each other's snapshot.
