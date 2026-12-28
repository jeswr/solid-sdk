---
name: y-solid
description: Use when maintaining @jeswr/y-solid, its Solid store, the v2 YSolidProvider (storage-client log mode, y-protocol-v1 live mode), scope compatibility, or container listing behavior.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# Yjs update log persistence

Keep the append-only binary update log and write-before-delete compaction ordering.
`SolidUpdateStore.listUpdateUrls()` parses RDF with `@jeswr/fetch-rdf` after its capped
streaming read, then uses `@jeswr/ldp-container`'s `parseContainerMembers`. It skips
sub-containers and sorts URLs locally. With `{ revalidate: true }` it sends `If-None-Match`, but only
once two listings at least two seconds apart had the same ETag: some servers make a container's
ETag from its time of change in whole seconds. Loading and `sync()` always list in full. Preserve listing/update byte caps, all-3xx/opaque
redirect refusal, and canonical checked values for resource requests. Store failures throw
`SolidStoreError` (`operation`, `reason`, `status`, `url`) and skipped undecodable updates are
`CorruptUpdateError`; keep their messages stable, since older callers still match the text. Scope guards come
directly from `@jeswr/guarded-fetch`; the existing public re-exports stay compatible.

<!-- AUTHORED-BY Claude Opus 5.5 -->

## v2 provider invariants (`YSolidProvider`, `SolidLogStore`)

- Order comes from the 16-byte `JYU1`/`JYS1` header, never the name (LWS chooses names). Apply
  every snapshot and every update; never filter by timestamp or keep only the newest snapshot.
- A headered body that does not decode falls back to the legacy (whole body) reading; a body
  that decodes neither way is skipped, reported, and never deleted.
- Compaction: write the snapshot, require `created: true`, then delete only members that this
  run read and folded, with `If-Match` their read ETag. Treat 412 and 404 as "leave it".
- Loading re-lists when a member vanishes (bounded rounds), then fails rather than reporting
  synced.
- Containment goes through `SolidLogStore.isMember` (syntax) plus, on LWS, the `up`-link check;
  notification objects only trigger a re-list.
- Live: the ticket endpoint must share the container's origin; the socket URL must be `wss:`
  (loopback `ws:` only for an `http:` loopback endpoint) and match the expanded `roomTemplate`,
  which must be on the endpoint's host with no credentials, query or fragment. A template
  storage-capabilities dropped is never taken back from `description`.
  Socket updates go through `applyUntrusted`. The relay acknowledges nothing: the baseline is
  the relay's own sync step 1 state vector (or the local state at socket open), never advanced
  by its step 2. On a drop, persist `encodeStateAsUpdate(doc, baseline)`. Reconnect backoff
  resets only after sync step 2. Live clients keep their log subscription.
- Compaction deletes only recognised members (v2 header, or a v1 `<15-digit>-<uuid>` name on
  Solid) and counts only those towards `afterUpdates`. LWS members need the server's `up` link
  to name the container (`SolidLogStore.contained`). Each pass is bounded by `maxLoadBytes`.
- A 401/403 log write sets `writesRefused` and status `read-only` (kept through reconnects) and
  stops automatic retries; `flush()`/`connect()` retry.
- LWS containment is three-state (`member`/`foreign`/`gone`): a 404 from `parentOf` is `gone`,
  so the vanished-member re-list still runs.
- Live durability: `flush()` and socket drops queue `encodeStateAsUpdate(doc, max(relay vector,
  logVector))`; local deletions force a write, carrying only deletions not yet written
  (`delete-set.ts`, self-checked with a full-update fallback). `destroy()` returns a
  never-rejecting promise for its final flush of `pending`; `destroy({ flush: false })` discards
  and aborts (`ioAbort` is passed to every store write); delete flows must await it.
- Relay sync step 2 uses `applyUntrusted`; incremental updates use probe + direct apply (the
  scratch path is O(document) per keystroke). An over-budget compaction suspends auto
  compaction (`LoadBudgetError`).
- `destroy()` must leave no timers (awareness interval included when the provider owns it),
  sockets, listeners or subscriptions; tests assert `vi.getTimerCount()`.
- Tests: `src/testStorage.ts` (memory storage-client + hooks for races) and `src/testRelay.ts`
  (in-process y-protocol-v1 relay) are test-only and excluded from the build.
