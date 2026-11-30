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
