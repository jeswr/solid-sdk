// AUTHORED-BY GPT-6.3 Astra

# Live editing

Import from `@/lib/live` or use the individual modules below. Apps with an
existing save format can use `openPresence` alone and keep their writer. With
a Yjs log, use `room.provider.awareness` while `room.mode === "live"`. For
local cursors at other times, use `openPresence` with just `{ instance }`.
Destroy the previous presence room before switching.

Use `liveServices(session, caps, resource)` from `./services` for the storage
holding the open item. Check the active account and edit access before joining.
Pass the authorised Yjs log URL and the app's Y.Doc to `LiveRoom` from `./room`.
`liveServices` carries the session's `active()` check. If supplying your own
services, pass that check too. It stops edits and positions crossing an
account switch before the view unmounts. Keep the log client account-scoped.

```ts
const room = new LiveRoom({ doc, container, services, changed: renderStatus });
room.on("error", report);
await room.whenSynced;
room.provider.awareness.setLocalState({ user: { webId, name }, cursor: { anchor, head } });
```

- Edits to `doc` merge in both directions. Use `prepare(provider, signal)` for
  checks on the log and `validate(replica, update)` to reject a change before
  it reaches the app. Keep an account-scoped device copy. Call `flush()` every
  few seconds while editing and on leaving. Only a completed save confirms
  durability. Call `leave()` to disconnect while draining writes, then
  `destroy()` for cleanup. Destroying immediately cancels pending writes.
- `mode` reports `live`, `reconnecting`, `updates` or `poll`. When `shouldPoll`,
  watch the log with `watchLive` from `../session/watch-live` and call
  `sync()` on invalidation. Keep a periodic refresh for missed events. Viewers can follow saved snapshots
  without opening a writer. A notification only asks the app to read again.
  Stop the watch and destroy the room when access or account changes.
- Listen for awareness `change` events and read `getStates()`. Validate the
  app's own cursor and selection format. `livePerson` and `presenceNews` in
  `./presence` handle labels and announcements. Names and positions are
  untrusted. They grant no access and must never change content.
- For tabs that share a device copy, use
  `watchLocalEdits(key, refresh, active)` from `./local`. Scope the key and copy
  to the app, account, storage and resource instance. Call `channel?.saved()`
  after committing the edit on the device. In `refresh`, read that copy
  again and merge. Browser messages carry no words and grant no access.
  A blocked channel needs no special handling. Call `channel?.close()` on exit.
- For presence alone use `openPresence(session, container, { services, instance })`
  and its `awareness`. Check read access first. This client ignores document
  updates and sends only awareness. Call `destroy()` on exit or account
  change. Without an advertised relay, only tabs of this account, storage
  and item instance meet. A refused relay ticket leaves this room offline.
  Use `openRelayPresence(container, services)` where participation requires an
  advertised relay, including between tabs. It returns `undefined` without one.
  Keep text and edits out of awareness and browser messages.

The server must protect the log with the item's permissions. Cross-device
cursors and immediate edits require a storage-advertised `y-protocol-v1`
service with a same-origin HTTPS ticket endpoint and WSS room. To send edits,
the client needs a validated `roomTemplate` whose path identifies `{room}`,
the percent-encoded log URL. It checks the ticket's socket address against
that template. An endpoint without this mapping can still support
presence-only clients. It cannot receive edits through `LiveRoom`.

The relay must bind tickets to the exact log, check read access before delivery, enforce edit
access on every sync message and end access on revocation or replacement.
Disconnect all members if the log address is reused for a different item. Do not configure
a public echo service. Without a relay, other devices see saved changes via
notifications or polling. No extra folder or access grant is required.
