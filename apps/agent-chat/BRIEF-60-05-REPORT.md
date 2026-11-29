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

## Review round 1

- `src/engine/{engine,session,storage,types}.ts` use an exclusive Web Lock per mode and
  compare generations inside each IndexedDB write transaction. A stale action reloads the
  winning state and stops. Stop and Start over notify open tabs through BroadcastChannel.
  Start over removes both snapshots and signing keys. Each database retains its generation
  so a stale tab cannot recreate a deleted key or rule.
- A failed save stops Errand, drops spending rules and replaces the old snapshot with a
  stopped record. If the recovery write also fails, the app keeps Stop on in memory,
  disables Resume and tells the visitor the saved session may return after reload.
  Purchases reserve spend durably before contacting the store and release the reservation
  when the simulated order is cancelled or cannot be confirmed. A crash after the
  reservation leaves the amount counted against the limit.
- The UI disables actions in read-only tabs and explains why. It also names both modes in
  the Start over confirmation. Demo activity records “Simulated face check” and rewrites
  any saved activity that uses the old wording.
- The new unit cases reproduced five failures before the fix. A stale tab placed an order,
  a failed save left Errand running with its spending rules, the store saw a purchase
  before the ledger recorded it, the saved mortgage activity lacked the simulated check
  label, and reset left the other mode's snapshot intact. Those cases now pass. The suite
  also covers the Web Lock and BroadcastChannel behavior, a failed cleanup, purchase rollback,
  and a stale tab attempting to undo Stop or reset.
- Playwright now opens two same-mode pages, reloads mid-mortgage and after the decision,
  and reads the downloaded JSON. The download test verifies signed records and checks that
  a string visible in the chat is absent from the file and the decoded records.

| Command | Result |
| --- | --- |
| `pnpm run test` in `apps/agent-chat` | 184 passed. Coverage is 97.44% lines, 89.27% branches, 97.00% functions and 94.97% statements. All thresholds passed. |
| `pnpm run typecheck` in `apps/agent-chat` | Passed. |
| `pnpm run lint` in `apps/agent-chat` | Passed with six existing CSS warnings. |
| `pnpm run lint:root` | Passed with existing warnings. |
| `pnpm exec playwright test --list` | Listed 18 phone and desktop tests. |
| `CI=1 pnpm run test:e2e` | Vite could not start. Running Vite directly confirmed `listen EPERM` on `127.0.0.1:5191`. The browser tests remain unverified in this sandbox. |
| `git diff --check` | Passed. |

The worktree is uncommitted. The full workspace gate was omitted because it would build
`agent-reference`.

### Proposed tracker beads

- Review finding 3. Validate saved purchase evidence against the ledger and derive
  revocations from verified signed records.
- Review finding 5. Label or omit restored display-only inbound evidence whose party
  signatures cannot be re-verified.

## Review round 2

- Stop works in read-only and writable tabs, including browsers without Web Locks.
  A generation conflict retries against the latest saved session with Stop on. After
  saving, the tab broadcasts Stop to cancel active work in the other tabs in that mode.
  The controls can send Stop again from a tab that still shows an earlier stopped state.
- Read-only tabs queue for their mode’s Web Lock. When the owner closes, the next tab
  reloads the latest snapshot before enabling edits. The notice explains the handover.
- Cancelled and unconfirmed orders release their saved spend reservation even if another
  tab wrote first. A unique reservation ID lets the retry preserve other ledger entries.
- Four unit cases reproduced the review findings before the fix and pass afterward.
  The two-page Playwright case now presses Stop in the read-only page during the owner’s
  approval prompt and checks that the follower takes over after the owner closes.

| Command | Result |
| --- | --- |
| `pnpm run test` in `apps/agent-chat` | 187 passed. Line coverage is 97.06%. All configured thresholds passed. |
| `pnpm run typecheck` in `apps/agent-chat` | Passed. |
| `pnpm run lint` in `apps/agent-chat` | Passed with six existing CSS warnings. |
| `pnpm run lint:root` | Passed with existing warnings. |
| `pnpm exec playwright test --list` | Listed 18 tests across phone and desktop. |
| `CI=1 pnpm run test:e2e` | The Vite server could not start. A direct run returned `listen EPERM` on `127.0.0.1:5191`. Browser results remain unverified. |
| `git diff --check` | Passed. |

Changes are uncommitted. The full workspace gate would build `agent-reference` and
regenerate its traces, so it was omitted.
