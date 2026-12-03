---
name: y-solid
description: Use when binding a Yjs document to a Solid or LWS pod with @jeswr/y-solid (update log, compaction, live sync, awareness), or maintaining its store, providers, scope guards or fake sync server.
---
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# @jeswr/y-solid

## Quick reference

New code uses `YSolidProvider` with the `storage` from
[createPodClient](../storage-client/SKILL.md) and, for remote changes, a
[pod-notifications](../pod-notifications/SKILL.md) client. A Yjs document is identified by
its update-log container URL (ADR-006 D2); on LWS take that URL from the app index and
create the container first.

```ts
import { YSolidProvider } from "@jeswr/y-solid";

const provider = new YSolidProvider({ storage, notifications, container, doc, fetch: auth.fetch });
await provider.whenSynced;
provider.on("status", ({ status, mode }) => render(status, mode));
provider.on("error", report);
// On teardown:
await provider.flush();
provider.destroy();
```

- `mode` is `'live'` only when `storage.features.realtimeCollab` is `available`, a `fetch`
  for the ticket is supplied and a WebSocket exists; otherwise `'log'` with `modeReason`.
  Never branch on a hostname. The production sync service does not exist yet, so expect
  log mode and show the "Changes sync every few seconds" copy.
- Check `hasPendingWrites` before telling a user the document is saved. `flush()` never
  rejects; failures arrive on `error` and the batch stays queued.
- Call `persistFullState()` once for a document that had content before it was connected.
- Test live behaviour with `FakeSyncServer` from `@jeswr/y-solid/testing`.

The v1 names stay: `SolidPersistence` and `SolidUpdateStore` with `{ container, fetch }`
are the unchanged LDP implementation that `apps/suite` uses. Passing `storage` instead
selects the v2 log.

## Maintaining the package

Read ADR-006 D1 in `solid-suite-planning/specs/sdk-core/` and the README's "Behaviour
changes in v2" before changing anything.

- `src/store.ts` has two transports in one class. The fetch transport is the v1 code and
  must keep its listing/update byte caps, all-3xx/opaque redirect refusal, canonical checked
  values and `@jeswr/ldp-container` listing parse. Consumers subclass the store and
  override `listUpdateUrls`, `readUpdate`, `loadUpdates` and `appendUpdate`, and subclass
  `SolidPersistence`; the v1 provider path must keep calling exactly those methods.
- The storage transport issues no request of its own. Creates are conditional with a fresh
  name per attempt, use only the returned URL, and retry only a 412 name clash. Deletes
  always send `If-Match`. Resources are never modified.
- Scope: Solid URLs must lie under the container path (`assertWithinPodScope`). LWS
  containment is logical, so a caller-supplied URL must be a listed or created member;
  an unknown URL costs one listing and is otherwise never dereferenced.
- `src/header.ts` is the on-disk format (`JYU1`/`JYS1`, 8-byte big-endian ms, 4 random
  bytes). Ordering uses the header; names are hints. Loaders apply every snapshot and
  every update, never filter by timestamp, and never prefer the newest snapshot.
- Keep write-before-delete: a snapshot must be confirmed (`created: true`) before any
  delete, and only resources applied to the snapshotted state are targets. The targets and
  the state are taken in the same tick in `compactLog`.
- Untrusted bytes (log members and socket frames) go through `applyUntrusted`: decode on a
  throwaway document, then apply a Yjs-generated diff. Do not call `Y.applyUpdate` on the
  live document with remote bytes, and do not use `y-protocols` `readSyncMessage`.
- `src/live.ts`: ticket by `POST { room }` with `redirect: 'manual'` and a 64 KiB body cap;
  socket URLs must be `wss:` on the endpoint host and are never logged (they carry the
  ticket). Reconnect needs a fresh ticket. Local updates sent in the last 30 s are handed
  back to the log when the socket drops. The ticket POST is the only request outside the
  StorageClient.
- `src/ysolid.ts` routes each document update: from the socket, ignore; socket open, send
  (and never write the log); otherwise queue for the log. Updates replayed from the log are
  forwarded to the service but not written again. Automatic compaction is off while the
  socket is open.
- `src/testing.ts` (`FakeSyncServer`) is published as `./testing` and must stay free of
  Node-only imports.
- No RDF is built here. The only RDF read is the v1 container listing.

Tests: `convergence.property.test.ts` (fast-check, both protocols, concurrent edits and
compactions), `provider-v2.test.ts` (snapshot + late update, old layout, notifications),
`store-v2.test.ts`, `live.test.ts` and `ysolid.test.ts`; the v1 suites
(`store.test.ts`, `provider.test.ts`) must pass unmodified. Validate with this package's
`lint`, `build`, `typecheck` and `test` scripts, then run `apps/suite`'s typecheck and its
`docs-*`, `sheets-collaboration-*` and `drive-open-with-docs-conversion` tests.
