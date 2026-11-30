<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37) -->
# Brief 60-37 · Tabs lane

## sst-ans.66 · Tab takeover

Open on the checkout. The original `src/engine/storage.ts:64` tried an immediate Web Lock
and then queued a request. A waiting tab could acquire the lock when the active tab
reloaded, and the reloaded tab had no way to ask the new owner to yield.

Reload and window focus now send a takeover request on the existing mode-scoped tab
channel. A hidden owner yields after the engine checkpoint and queued window chat saves.
A visible owner checks for an open verification sheet or pending engine call before
yielding. The owner rechecks before release and handles the case where the focus request
arrives before its visibility change. Both tabs use the normal Web Locks queue. A tab
waiting for the lock shows that it is read-only and can still send Stop.
[`storage.ts`](src/engine/storage.ts#L48) · [`host.ts`](src/engine/host/host.ts#L447) ·
[`App.tsx`](src/ui/App.tsx#L74)

`test/tab-takeover.test.ts` simulates two tabs over the real worker protocol with a
BroadcastChannel and Web Locks double. It covers active-tab reload, idle hidden and
visible owners, an open verification sheet, a pending engine call, visibility arriving
after the takeover request, and a chat write that is still in progress. The five initial
cases failed before the change. The visibility-ordering and chat-write assertions also
failed on the initial handover implementation. The App test checks that reload and focus
reach the engine. [`tab-takeover.test.ts`](test/tab-takeover.test.ts#L108) ·
[`approval.test.ts`](test/approval.test.ts#L46)

With several waiting tabs, Web Locks grants the lock in queue order. A tab that asks
and is still waiting continues to show the read-only notice.

## sst-ans.67 · Stop write retry and deletion

Open on the checkout. The original `src/engine/host/host.ts:557` retried generation
conflicts but surfaced an IndexedDB I/O failure after one attempt. Stop itself left
the saved session intact. The separate reset entry point at
`src/engine/host/host.ts:446` checked ownership only when called with `restart: true`.
It also cleared the other mode without acquiring its lock.

A read-only Stop retries the same signed write after 25, 50 and 100 ms. A generation
conflict still reloads control before signing for the new generation. If the I/O
retries fail, the app displays “Stop could not be saved. Please try again.” Both forms
of Start over require the writer. Start over acquires the other mode's lock before
clearing either session and reports if that mode is active elsewhere.
[`host.ts`](src/engine/host/host.ts#L514) · [`host.ts`](src/engine/host/host.ts#L620) ·
[`storage.ts`](src/engine/storage.ts#L105)

`test/stop-write-retry.test.ts` covers exhausting the retries, a successful retry,
and refusal of both reset forms in a read-only host. All three cases failed before
the change. The persistent-fault case asserts four write attempts with one signed
instruction, compares the saved checkpoint, and verifies that the reopened owner
has the same chat, Activity and signed records. The other-mode lock regression in
`test/tab-takeover.test.ts` also failed before the host fix.
[`stop-write-retry.test.ts`](test/stop-write-retry.test.ts#L45) ·
[`tab-takeover.test.ts`](test/tab-takeover.test.ts#L261)

## Cross-lane edits

- `src/engine/host/host.ts` uses the existing serialization queue for lock handover.
  It also changes Stop and reset ownership. The legacy-row deletion now explicitly
  checks writer ownership.
- `src/engine/worker/{protocol,proxy,serve}.ts` carry tab presence and coordinate
  completion of window chat writes before handover.
- `src/engine/engine.ts` syncs writer changes, drains the chat writes, and retains
  the visible chat when Start over cannot acquire the other mode's lock.
- `test/approval.test.ts` updates the App doubles and verifies reload and focus.
- In round 1, `src/engine/host/host.ts` reevaluates tab handover and preserves the
  window's read-only state for Stop. The worker protocol files identify each chat
  flush and report when it ends. The host changes touch tab, queue and Stop paths.
- `e2e/browser.ts`, `e2e/demo.spec.ts` and `e2e/production.smoke.ts` explicitly open
  a background page for the existing read-only Stop scenarios. Playwright can
  emulate focus for all pages, so the fixture supplies background focus behavior
  to the second page. Both tests keep their read-only, Stop and persistence assertions.

## Verification

Commands ran from `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 62 files and reported zero errors and
  seven existing warnings, six in `src/styles.css` and one in `test/trace.test.ts`.
  The separate error-level check passed on all 11 changed TypeScript files.
- `pnpm run typecheck` exited 0 with zero diagnostics.
- The focused Vitest run passed all 15 tests in three files.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 0.
  All 266 tests in 16 files passed in 849.17 seconds. V8 reported 92.2% statements
  (2675/2901), 86.73% branches (1923/2217), 96.63% functions (718/743) and 95.79%
  lines (2416/2522), meeting every configured threshold.

Browser verification remains for the lead. `git diff --check` passed.

## Review round 1

### sst-ans.66

- **Outgoing stale write (GPT high and Claude low).** Still open at
  `engine.ts:223` and `storage.ts:385`. The window used its last worker view to
  decide whether to save a chat. A New chat click after the flush reply could
  replace the whole chat and Activity row under the same principal key. The
  window now drains earlier writes, then blocks persistent chat edits before
  acknowledging the flush. The worker publishes the read-only view before
  ending a successful flush. Flush IDs keep late replies from completing a later
  handover. The regression delayed the outgoing write until after the new owner
  saved. It reproduced the overwritten row before the fix, and now checks that
  only the new owner wrote. [Window](src/engine/engine.ts#L138) ·
  [Worker](src/engine/worker/serve.ts#L126) · [Test](test/tab-takeover.test.ts#L288)
- **Requests parked during restore, a verification sheet or a call (both reviews,
  medium).** Still open at `host.ts:458` and `host.ts:477`. The host reconsidered
  a waiting request only when its window became hidden. The host now rechecks
  when tab presence changes, the serialized queue drains, verification finishes,
  or the worker's pending-call count reaches zero. The reload test now sends the
  request during the visible peer's restore. The sheet and visible-call tests
  use one request from the waiting tab and check that the owner stays writable
  until it can yield. All three cases failed before the fix. The hidden-owner
  checkpoint case still verifies that release waits for the checkpoint.
  [Host](src/engine/host/host.ts#L480) · [Worker](src/engine/worker/serve.ts#L188) ·
  [Reload test](test/tab-takeover.test.ts#L119) · [Sheet and call tests](test/tab-takeover.test.ts#L177)
- **Stale requests and multiple waiters (Claude medium and low).** Still open at
  `host.ts:477` and `storage.ts:101`. A waiting tab sent one anonymous request,
  which an owner could act on after the requester closed. The Web Locks queue
  could also grant an earlier background waiter first. The channel now includes
  a requester ID. An eligible waiting tab renews its request every 250 ms, and
  the owner treats it as expired after two seconds without renewal. Blur, close
  and lock acquisition cancel the request. The owner checks that the request is
  current before and after draining its chat. The closed-requester and
  three-tab regressions both failed before the fix.
  [Channel](src/engine/storage.ts#L93) · [Tests](test/tab-takeover.test.ts#L329)
- **Rejected or unanswered chat flush (Claude low).** Still open at
  `host.ts:487` and `host.ts:499`. A rejected flush was silent, and an unanswered
  flush held the host queue indefinitely. A flush now has a five-second deadline.
  A failure keeps the lock with the owner and publishes “The outgoing tab could
  not save its chat.” A window chat save uses the same deadline and aborts its
  IndexedDB transaction on expiry. Both cases failed before the fix. The tests
  now check the owner sees the notice and can complete Stop.
  [Host](src/engine/host/host.ts#L489) · [Storage](src/engine/storage.ts#L349) ·
  [Tests](test/tab-takeover.test.ts#L368)
- **Already-focused new tab (Claude low).** Still open at `App.tsx:40`. A new
  document could be focused before the listener was installed. The first presence
  update checks focus and visibility when the app is ready. The new-tab case in
  the App test failed before the change, and the reload case still passes.
  [App](src/ui/App.tsx#L73) · [Test](test/approval.test.ts#L47)

### sst-ans.67

- **Stop during writer restore (GPT medium).** Still open at `host.ts:346` and
  `host.ts:619`. The lock callback set the writer flag before the checkpoint was
  restored, which disabled retries while the window still showed read-only. The
  retry decision now uses the host's effective read-only state and the window's
  state at the Stop click. The regression blocks the restore, fails the first
  write, and requires the retry to save while the window still shows read-only.
  Before the fix, Stop returned after the first failure.
  [Host](src/engine/host/host.ts#L612) · [Test](test/stop-write-retry.test.ts#L138)
- **Working state after a refused Start over (GPT low).** Still open at
  `engine.ts:535` and `session.ts:48`. An aborted turn skipped its usual cleanup.
  Start over now clears `working` as it aborts the turn. A regression with a
  running turn and the other mode's lock held failed before the fix and now
  checks that the original session stays usable and reports the lock conflict.
  [Engine](src/engine/engine.ts#L554) · [Test](test/tab-takeover.test.ts#L400)
- **Backoff coverage (GPT low).** The production delays were already 25, 50 and
  100 ms at `host.ts:165`. The old regression checked attempts and signature reuse
  without checking elapsed time. The strengthened test passed with the existing
  production delays and failed when all three delays were temporarily changed to
  zero. It controls the clock and checks both sides of each retry boundary.
  [Test](test/stop-write-retry.test.ts#L88)

The writable-tab Stop error path still has a separate edge case. If Stop aborts a
turn and then its write fails, the window can retain `working` because it never
observes a stopped state. The review's Start over fix clears `working` for resets.
[Stop](src/engine/engine.ts#L534) · [Turn cleanup](src/engine/session.ts#L47)

### Round 1 verification

The pre-fix focused run had 11 failures and 13 passes. The focused run after the
fixes passed all 24 tests in three files. Playwright remains for the lead, including
the background-page fixture used by the two existing read-only Stop scenarios.

The final commands ran from `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 62 files with zero errors and seven
  existing warnings. The error-level check passed on all 13 changed TypeScript files.
- `pnpm run typecheck` exited 0 with zero diagnostics.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 0.
  All 275 tests in 16 files passed in 947.58 seconds. V8 reported 92.48% statements
  (2768/2993), 86.96% branches (1962/2256), 96.81% functions (730/754) and 96.04%
  lines (2504/2607). All configured thresholds passed.
- `git diff --check` passed.

## Review round 2

### sst-ans.66

- **Incoming chat read failure (high).** Still open at
  `src/engine/engine.ts:203`. A rejected chat read was treated as an absent row,
  so acquiring the lock enabled writes from the stale window. The window now
  stays read-only on a failed read, suspends chat and Activity projections, and
  asks the user to reload. Stop remains available. The regression opens a
  follower before the owner saves a purchase question, fails the follower's
  first read as owner, and attempts New chat. Before the fix the stored chat
  and Activity differed from the owner's saved row. Removing the read-only
  check also reproduced the overwrite.
  [Chat load](src/engine/engine.ts#L203) · [Read-only state](src/engine/engine.ts#L315) ·
  [Notice](src/ui/App.tsx#L197) · [Test](test/tab-takeover.test.ts#L334)
- **Hidden owner drops search results (medium).** Still open at
  `src/engine/engine.ts:149` and `src/engine/engine.ts:877`. Finishing progress
  awaited the chat write queue before the tool could enqueue its results.
  The worker's flush could finish in that gap. Each tool now enqueues its
  result projection in the same continuation that queues completed progress.
  The regression pauses the “Find shoes” progress save, observes the worker's
  flush request, then lets the write finish. The next owner must restore the
  completed progress and Roadrunner product cards. The cards were absent
  before the fix and disappeared again when their projection moved out of
  the progress helper.
  [Progress and results](src/engine/engine.ts#L866) · [Test](test/tab-takeover.test.ts#L376)
- **Visible owner with a pending call (low).** The coverage gap was open at
  `test/tab-takeover.test.ts:213`. Holding the checkpoint commit also held
  the serialization queue, which masked removal of the worker's pending-call
  check. The new worker test holds a Stop write outside that queue, checks
  that the lock stays with the owner while the write is pending, and checks
  that the follower takes over and loads the Stop afterward. The existing
  worker code passed the test. Removing the pending-call check caused the
  owner to release the lock before the write finished.
  [Stop write](src/engine/host/host.ts#L654) · [Worker guard](src/engine/worker/serve.ts#L152) ·
  [Test](test/tab-takeover.test.ts#L296)

### sst-ans.67

- **Failed owner Stop leaves the window busy (medium).** Still open at
  `src/engine/engine.ts:536`. Aborting a turn skips Session's usual working
  cleanup, and `App.tsx:71` uses that flag when reporting whether the visible
  owner can yield. Stop now clears `working` when it aborts the turn. The
  regression holds a live turn, fails the owner's Stop write, and checks that
  the ended turn leaves `working` clear, the session running, and the error
  visible. It failed before the fix and with the cleanup removed.
  [Stop](src/engine/engine.ts#L548) · [Tab presence](src/ui/App.tsx#L67) ·
  [Test](test/stop-write-retry.test.ts#L64)

### Cross-lane edits

The only reload-host file edit moved the existing in-memory notice constant
from `host.ts` to `storage.ts` so the window can preserve the intentional
in-memory startup path. The window continues to hold the lock after a chat
read failure until reload or a peer takeover. Reload retries the read.

### Round 2 verification

Commands ran from `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 62 files with zero errors and seven
  existing warnings, six in `src/styles.css` and one in `test/trace.test.ts`.
  The error-level check passed on all six changed TypeScript files.
- `pnpm run typecheck` exited 0 with zero diagnostics.
- The focused run passed all 22 tests in two files.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 0.
  All 279 tests in 16 files passed in 935.61 seconds. V8 reported 92.5% statements
  (2775/3000), 87.06% branches (1973/2266), 96.83% functions (735/759) and
  96.05% lines (2511/2614). All configured thresholds passed.
- `git diff --check` passed.

Playwright remains for the lead.
