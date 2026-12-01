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

## Review round 3

### Ownership and handover

Each Web Lock grant increments a dedicated owner generation in a strict IndexedDB
readwrite transaction before restoring the host. The generation survives Start over
and travels from the worker to the window. Chat and Activity share one row. Their
writes, checkpoint commits, and other owner-only mutations check the generation in
the same transaction before making any changes. A writable chat read checks its
grant in the read transaction, and the window applies the snapshot only while the
captured grant is current. Read-only Stop can still queue a signed instruction
against the checkpoint revision. [Owner storage](src/engine/storage.ts#L421) ·
[Lock grant](src/engine/host/host.ts#L345) · [Chat read](src/engine/engine.ts#L199)

The worker sends state, command results, and errors in order with increasing
sequence numbers. It waits for active calls to publish their results before it
requests a flush through the latest sequence. The tab applies the preceding
messages and their continuations, drains the chat write queue, and acknowledges
that flush. If worker output advances during the flush, the worker keeps the lock
and reevaluates the takeover request. A hidden tab can yield during an outstanding
passkey prompt. A verdict arriving during handover waits for the ownership decision
and the signing path rechecks the session epoch. [Worker flush](src/engine/worker/serve.ts#L143) ·
[Window acknowledgement](src/engine/worker/proxy.ts#L106) ·
[Passkey scheduling](src/engine/host/host.ts#L1391)

### sst-ans.66

- **Delayed chat read across two grants (high).** Open at
  `src/engine/engine.ts:292` on the starting checkout. The pending read suppressed
  ownership updates, so a subsequent New chat saved a snapshot from the first
  grant over a message saved by the intervening owner. The window now records each
  ownership change as it happens. The test delays the first read through a full
  handover and back, clicks New chat, and checks the saved row. It failed before
  the change because the intervening owner's message was missing.
  [Regression](test/tab-takeover.test.ts#L376)
- **Denial checkpoint committed before the window received the result (medium).**
  Open at `src/engine/host/host.ts:488` on the starting checkout. The hidden-owner
  path could flush while the decision call was still returning. The regression
  holds the real worker call after it has committed the signed denial, requests
  takeover, and checks the restored card. It failed before the change with a
  pending card and no pending engine request. [Regression](test/tab-takeover.test.ts#L441)
- **Empty-search text missed the progress flush (medium).** Open at
  `src/engine/core.ts:57` on the starting checkout. The tool awaited the progress
  save before its caller could apply the follow-up text. Session turns now let
  the core consume a tool result as soon as the projection is queued and await
  persistence at the turn boundary. The regression pauses the completed progress
  save for “Find shoes under $1” and checks both the saved progress and reply.
  It failed before the change because the reply was missing.
  [Turn boundary](src/engine/session.ts#L40) · [Regression](test/tab-takeover.test.ts#L512)
- **Reload test also had initial focus (low).** The coverage gap was open at
  `test/approval.test.ts:51`. The reload case now starts without document focus,
  and the fresh-navigation case still covers initial focus. Both pass on the
  existing App. Removing the reload-specific request failed only the reload case.
  [Regression](test/approval.test.ts#L50)
- The additional IndexedDB regression checks that an old grant cannot read as
  owner, overwrite chat and Activity, or commit a checkpoint using the current
  checkpoint revision. Removing the transaction's owner check failed the stale
  save assertion. [Storage regression](test/host-persist.test.ts#L322)
- The bundle test exposed a transport compatibility regression in the first
  full run. The sequence check threw on two empty-string startup messages. The
  proxy now ignores non-object messages before examining the protocol envelope.
  [Worker receive](src/engine/worker/proxy.ts#L99)

### sst-ans.67

The Stop retry and failure notice were already fixed on this checkout. The new
owner-generation check covers session deletion and checkpoint writes. The signed
Stop queue retains its checkpoint-revision check so a read-only tab can still
request Stop. [Stop retry regressions](test/stop-write-retry.test.ts) ·
[Stop queue](src/engine/storage.ts#L608)

### Cross-lane edits

- `src/engine/host/host.ts` claims and carries the owner generation, passes it to
  the existing storage calls, and coordinates the checkpoint, verification, and
  window flush boundary.
- `src/engine/worker/{protocol,proxy,serve}.ts` carry the owner generation and
  flush sequence. `src/engine/session.ts` moves the chat wait to the existing
  turn boundary for tool calls made by the core.
- `test/host-persist.test.ts` reuses its staged IndexedDB fixture for the storage
  regression. The existing storage doubles forward the generation, the restore
  timing fixture supplies its captured generation, and the optimistic-checkpoint
  test fixes the fixture owner generation to isolate its existing assertions.
- `test/approval.test.ts` exercises the reload path with focus absent.

### Round 3 verification

Commands ran from `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.
Playwright remains for the lead.

- `pnpm run lint` exited 0. Biome checked 62 files and reported zero errors and
  seven existing warnings, six in `src/styles.css` and one in `test/trace.test.ts`.
  The error-level check passed on all 11 changed TypeScript files.
- `pnpm run typecheck` exited 0 with zero diagnostics.
- `git diff --check` passed.
- The first completed full run passed all 283 assertions and exited 1 after two
  unhandled bundled-worker startup messages. After the proxy fix,
  `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 0.
  All 283 tests in 16 files passed in 836.80 seconds. V8 reported 92.31% statements
  (2836/3072), 87.18% branches (2020/2317), 96.54% functions (754/781), and
  95.77% lines (2564/2677). All configured thresholds passed.

## Review round 4

### sst-ans.66

- **Live reply after the chat acknowledgment.** Open at
  `src/engine/engine.ts:299` on the starting checkout. The first acknowledgment
  froze all chat saves, and completion of a window-side model sample did not
  change the worker's sequence. The window could display the answer while leaving
  it out of IndexedDB. The first acknowledgment now freezes new edits and turns
  while letting an existing turn save its reply. Before confirming the transfer,
  the window checks that the chat queue still matches the acknowledged queue and
  that a live turn cannot produce another reply. A busy window refuses the
  transfer. The requester can renew its request after the turn finishes. The
  regression resolves a hidden owner's sampler just after the acknowledgment and
  checks that both tabs display the reply. Before the fix, the new owner restored
  only the prompt. [Window](src/engine/engine.ts#L149) ·
  [Regression](test/tab-takeover.test.ts#L679)
- **Visible verification sheet reopens after the chat acknowledgment.** Open at
  `src/engine/host/host.ts:505`. The worker decided whether to release while the
  sheet update was still queued behind the acknowledgment. The worker now asks
  the window to confirm after acknowledging the chat. The window checks its own
  current presence. It postpones new sheets after confirmation until the worker
  announces the outcome. The worker still checks its sequence before release.
  The worker regression queues the reopening behind the acknowledgment and checks
  that the owner keeps the lock until the sheet closes. It failed before the fix
  because the lock was released. The App regression checks that a sheet cannot
  reopen during final confirmation and reappears when confirmation ends. It also
  failed before the fix. [Protocol](src/engine/worker/serve.ts#L220) ·
  [Window](src/engine/worker/proxy.ts#L127) ·
  [Worker regression](test/tab-takeover.test.ts#L203) ·
  [App regression](test/tab-handover-ui.test.ts#L10)
- **Failed checkpoint read in a queued owner.** Open at
  `src/engine/host/host.ts:1507`. Refresh consumed the read failure and halted the
  host without publishing a new view or releasing the Web Lock. The failed grant
  now publishes a local reload notice, clears the in-memory owner generation and
  releases the lock. A queued peer can restore the session. The regression closes
  the old owner, fails the first queued tab's checkpoint read and verifies that the
  next tab restores the same key and mandate. Before the fix, the failed tab kept
  its previous view without a notice. [Host](src/engine/host/host.ts#L346) ·
  [Regression](test/tab-takeover.test.ts#L238)

### sst-ans.67

- **Generation conflicts escape the retry limit.** Open at
  `src/engine/host/host.ts:671`. The conflict branch discarded the signed draft
  and immediately continued, bypassing the shared retry count. Both storage
  conflicts and I/O failures now consume the same three retries for read-only
  Stop. A conflict rereads control and signs for the new revision. Other write
  failures reuse the draft. The regression advances the revision with real owner
  checkpoints and checks four attempts, fresh signatures, delays of 25, 50 and
  100 ms, and the final “Stop could not be saved. Please try again.” notice.
  It observed six attempts before the fix. [Host](src/engine/host/host.ts#L662) ·
  [Regression](test/stop-write-retry.test.ts#L186)
- **Preservation regression bypasses IndexedDB.** The coverage gap was open at
  `test/stop-write-retry.test.ts:121`. The test replaced `queueStop` with an
  immediate rejection. It now uses the real IndexedDB adapter and aborts each
  transaction after the control row is staged. It checks the retry boundaries,
  signed instruction reuse, unchanged checkpoint, and the chats, Activity and
  signed records after the owner reloads. The strengthened test passed against
  the existing adapter and failed when the transaction abort handler was temporarily
  changed to resolve the staged result. The adapter already rejected correctly.
  [Regression](test/stop-write-retry.test.ts#L104)

### Cross-lane edits

- `src/engine/host/host.ts` handles handover confirmation, the queued-grant failure
  and Stop retry. `src/engine/worker/{protocol,proxy,serve}.ts` carry the confirmation.
- `src/engine/session.ts` tracks the live turn through its last chat projection.
  `src/ui/App.tsx` gates sheets during confirmation and shows the failed restore notice.
- `test/host-persist.test.ts` uses the staged IndexedDB double moved into
  `test/helpers/staged-indexed-db.ts`. Its checkpoint tests share the double with
  the Stop abort regression.

### Round 4 verification

Commands ran from `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 64 files and reported zero errors and
  seven existing warnings, six in `src/styles.css` and one in `test/trace.test.ts`.
  The error-level check passed on all 14 changed TypeScript files.
- `pnpm run typecheck` exited 0 with zero diagnostics.
- The focused run passed all 30 tests in three files in 43.33 seconds.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 0.
  All 288 tests in 17 files passed in 835.95 seconds. V8 reported 92.28% statements
  (2896/3138), 87.05% branches (2057/2363), 96.56% functions (758/785) and
  95.86% lines (2619/2732). All configured thresholds passed.
- `git diff --check` passed.

Playwright remains for the lead.

## Review round 5

### sst-ans.66

- **Composer draft lost during handover.** Open at `src/engine/engine.ts:710` and
  `src/ui/chat.tsx:556` on the starting checkout. The chat flush froze new turns,
  but the composer cleared as soon as it submitted. It now clears the submitted
  draft only after the session appends the prompt. The composer test submits after
  the flush acknowledgment, checks that the draft stays and the chat is empty,
  then cancels the handover and submits again. Before the fix the first attempt
  emptied the draft. [Composer](src/ui/chat.tsx#L555) ·
  [Session](src/engine/session.ts#L59) · [Regression](test/tab-handover-ui.test.ts#L75)
- **Stalled live sample holds a hidden owner's lock.** Open at
  `src/engine/engine.ts:170` on the starting checkout. Confirmation rejected any
  active live turn even after its writes had drained. A hidden tab can now confirm
  while sampling. Losing ownership cancels the local turn, and the existing flush
  fence prevents a late reply from being applied after release. The worker test
  holds the sample unresolved, verifies that the requester restores the saved
  prompt, and checks that the outgoing turn aborts and drops the late reply. Before
  the fix the requester stayed read-only. The sampling API exposes no cancellation
  signal, so the host capability can still finish sampling independently.
  [Confirmation](src/engine/engine.ts#L169) · [Regression](test/tab-takeover.test.ts#L729)
- **Refocus before release is lost.** Open at `src/engine/host/host.ts:478` on the
  starting checkout. The host discarded the focus request while it still held the
  lock. Tab coordination now retains the request, starts its existing broadcast
  when the tab reenters the queue, and cancels it on blur or lock acquisition.
  The worker test sends focus before confirmation reaches the old owner and blurs
  the requester after it takes the lock. Before the fix the focused tab stayed
  read-only. [Host](src/engine/host/host.ts#L475) ·
  [Tab channel](src/engine/storage.ts#L97) · [Regression](test/tab-takeover.test.ts#L779)

### sst-ans.67

- **A failed reader refresh latches a halt.** Open at `src/engine/host/host.ts:1521`
  and `:1544` on the starting checkout. A passive control read called the same
  halt path as an owner storage failure. The waiting tab now keeps its last
  observed state and can recheck on the next peer event or restore on a lock grant.
  The test fails one control read while the owner stops, resumes the owner, and
  transfers the lock. It checks the original key, mandate and signed records, then
  confirms that the new owner can save a Stop. Before the fix the new owner was
  halted and could not restore. [Refresh](src/engine/host/host.ts#L1519) ·
  [Regression](test/stop-write-retry.test.ts#L298)

### Cross-lane edits

- `src/engine/host/host.ts` forwards focus intent and keeps passive read failures
  recoverable. `src/engine/engine.ts` changes confirmation and reports whether a
  prompt entered chat. `src/engine/session.ts` and `src/ui/chat.tsx` use that result
  to clear the composer after acceptance.

### Round 5 verification

Commands ran from `apps/agent-chat` with `PATH=/opt/node24/bin:$PATH`.

- `pnpm run lint` exited 0. Biome checked 64 files with zero errors and seven
  existing warnings, six in `src/styles.css` and one in `test/trace.test.ts`.
  Biome at error level passed on all eight changed TypeScript files.
- `pnpm run typecheck` exited 0 with zero diagnostics.
- The focused Vitest run passed all 34 tests in three files in 44.55 seconds.
- `NODE_OPTIONS=--max-old-space-size=3072 pnpm test --maxWorkers=1` exited 0.
  All 292 tests in 17 files passed in 824.92 seconds. V8 reported 92.44% statements
  (2912/3150), 87.19% branches (2064/2367), 96.69% functions (760/786) and
  95.91% lines (2632/2744). All configured thresholds passed.
- `git diff --check` passed.
