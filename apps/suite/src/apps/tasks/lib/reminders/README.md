<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6.2-Astra -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->

# Local reminder collection

`collectDueReminders(tasks, now, store, windowMs?)` returns `{ due, errors }`. Deliver every
event in `due`, even when `errors` contains failed items. Failed claims and invalid reminders
are isolated per reminder; unclaimed triggers can retry on the next tick. Invalid clocks or
windows reject the call. The default scan covers `(now - 24 hours, now]` on every tick,
including after reload. A custom window can narrow the scan, and is capped at 24 hours.

`FiredReminderStore.claim(key): Promise<boolean>` atomically records a fire key and returns
true only for the first caller. The IndexedDB implementation reads and writes in one
readwrite transaction, resolving after commit, so independent tabs/connections deduplicate.
Known fired keys are cached in the tab; retention is pruned once per tick instead of per claim.
The memory implementation uses a Map scoped to its instance. Keys use the task URL, trigger
instant or offset, due instant and fire time. Changes to scheduling inputs allow a new claim;
unrelated edits and RDF node identity changes retain the same claim. IndexedDB claims expire after
30 days. When IndexedDB is unavailable, a localStorage record survives reloads; memory is the
last fallback when browser storage is blocked. The localStorage fallback writes each new claim to its own key and still reads the
older grouped record. Claims, pruning and sign-out share a Web Lock where available. Browsers
without Web Locks announce each short write in a separate writer slot. Competing writers
retry and abandoned slots expire.

Legacy claims from before due instants were added to keys remain effective after an upgrade.
For the same task URL, move identity or named reminder, they suppress triggers at or before
the claim's recorded delivery time. Later triggers remain eligible. IndexedDB collects legacy
records during its once-per-tick retention scan; direct claims also load them when needed.

## Choices and wording

`choices.ts` holds the reminders offered in the detail pane and composer. A task with a time is
offered times before it. An all-day task is due from midnight, so it is offered 09:00 on the day
(`PT9H`) and 09:00 the day before (`-PT15H`); `fitReminders` converts between the two sets when a
task gains or loses its time. `reminderLabel` names an all-day reminder by the moment it fires.
Nothing runs once every Tasks page is closed: `reminderPromise` in `state/reminders.ts` says so
where a reminder is set.

## Runner and app wiring

`runner.ts` (framework-free) maps the cache snapshot to `ReminderTask`s: only visible views
(hidden pending-delete and removed tasks are already absent), open, dated, with reminders;
all-day markers are kept and unreadable reminder data is reported. Task edit timestamps do not
filter reminders: an unfired trigger in the catch-up window remains eligible after any edit.
Each task also carries an `identity` (creation time + title). Moves between projects keep both,
but not the URL or the anonymous trigger ids. The collector claims an identity key after the URL key, so a reminder
that fired before a move does not fire again. Tasks without `dct:created` have no identity.

`runReminderTick` returns `{ delivered, errors, undelivered }`. The browser scheduler checks
durable receipts and records the URL and move identity after successful delivery. An account's
Web Lock covers that check, delivery and acknowledgement. A reload releases the lock, so the
next scan can deliver an interrupted reminder from the current task data. Without Web Locks,
temporary claims cover the current and following minute and renew during a live delivery. An interrupted attempt can retry
at the next five-minute tick. Injected claim-only stores keep the original in-tab retry list.

A notification and its storage receipt cannot commit together. If a page dies after showing a
notification but before saving its receipt, another delivery uses the same tray ID and OS tag.

`startReminderScheduler` ticks once every project load has settled, when the next reminder is
due (`nextReminder`), every 5 minutes and on `visibilitychange` to visible. Ticks run serially. `canDeliver` false skips a tick before it
claims. The active check also runs before every claim so stopping during a tick leaves subsequent
reminders unclaimed. `fallbackFiredStore` merges durable fallback claims into the primary before
accepting new claims, consults both across reloads, mirrors successful primary claims into the
fallback, and reports the first storage failure only. Legacy fallback records retain their original
delivery times in that store instead of being re-created in the primary with a later timestamp.
IndexedDB decides the atomic winner before
the fallback is updated.

`state/reminders.ts` mounts it from the Tasks chrome with `useReminderScheduler`. It shares
one fired store per tab (IndexedDB, then localStorage, then memory), so a strict-mode remount
cannot deliver twice. Claims are stored as `<digest of WebID>:<digest of WebID and key>`, so
no task URL or title is kept and sign-out (`clearTasksCachesFor`) removes that account's claims;
a bare digest from before the prefix still suppresses its reminder until retention drops it.
A hidden tab claims only when notification permission is `granted`;
otherwise a visible tab, or the visibility tick, picks the reminder up. Delivery shows a system
notification only when permission is already `granted`: through the controlling service
worker's registration when one exists, otherwise via `new Notification`. The worker message
carries the task link in `navigate` and `data.href`. The constructor's click and the toast's
Open action open the same task. Signed-in shell sessions also receive an unread task-due item
in their own tray; signing out deletes that account's reminder tray items, which name its
tasks (`clearReminderTray`). Leaving Tasks for another app keeps the toast and OS notification;
switching accounts or signing out retires them (`state/reminder-surfaces.ts`, called by the
accounts provider on every session change). A delivery in flight when Tasks unmounts stops
without a receipt, so the next Tasks page delivers it.
A new page checks the worker for notifications left by previous accounts. Saving a reminder
in the detail pane or composer offers "Allow notifications" once per session.
The offer appears only while permission is `default` and a service worker or the
constructor can notify. Dev fixture builds (`NEXT_PUBLIC_DEV_FIXTURES=1`) expose
`window.tasksReminderTestHook.{setNow, tick}` for Playwright. `tick` resolves to the delivered
count, or -1 when it skipped (tasks still loading, or a hidden tab without permission).
