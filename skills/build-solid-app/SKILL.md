---
name: build-solid-app
description: Use when starting or reviewing a Solid or LWS app with the @jeswr suite SDK, choosing React hooks or direct storage clients, wiring sign-in, accounts, preferences, notifications, offline edits or Yjs, modelling RDF, checking optional services or testing both memory protocols.
---
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# Build a Solid app on the suite SDK

## Quick reference

In React, mount `SuiteSdkProvider` from `@jeswr/suite-sdk/react` once for sessions, storage
and subscriptions. For a framework-independent data layer, use `createPodAuth`,
`createPodClient` and `createNotifications` directly. Both paths use the same SDK clients.

- Use `auth.fetch` for user actions and `auth.nonInteractiveFetch` for background work.
  Never patch global fetch or build `Authorization` headers.
- After login or restore, choose among `identity.storages` (verified and configured roots).
- Run `ui.getCode` in a popup; full-page redirect sign-in is not resumable yet.
- Draw sign-in with `SignInCard` and map its callbacks to `auth.login`. Never make the WebID the
  only way in.
- Keep the URL and ETag the server returns. Never predict a URL from a container and a name.
- Every edit is conditional (`ifMatch`). On `precondition-failed`, re-read and reapply.
- Read and write RDF through a domain model or `@solid/object` / `@rdfjs/wrapper` accessors.
  Never hand-build Turtle or triples.
- Treat notifications as "this changed, re-read it". The pod is the source of truth.
- Branch on `features.<name>.state === 'available'`, never on the server's hostname.
- Develop and test against `@jeswr/storage-client/memory` in both `solid` and `lws` modes.

The human-readable version of this skill is the developer guide in
[`docs/guide/`](../../docs/guide/README.md). Its tutorial code runs in the gate from
[`tools/guide-examples`](../../tools/guide-examples/src/reading-list.ts).

## Which package does which job

These links use checkout paths. In a synced installation, open the package skills by name.

| Job | Package | Read |
| --- | --- | --- |
| React sessions, resources, subscriptions and account switching | `@jeswr/suite-sdk/react` | [suite-sdk](../../packages/suite-sdk/SKILL.md) |
| Sign in, restore, log out, Node agents | `@jeswr/pod-auth` | [pod-auth](../../packages/pod-auth/SKILL.md) |
| Manage multiple WebIDs outside React | `@jeswr/pod-auth/accounts` | [account manager](../../packages/pod-auth/README.md#multiple-accounts-accounts-sdk-app-02) |
| Pod-backed React preferences | `@jeswr/suite-sdk/preferences` | [preferences](../../packages/suite-sdk/README.md#preferences-sdk-app-11) |
| Discover what a server supports | `@jeswr/storage-capabilities` | [storage-capabilities](../../packages/storage-capabilities/SKILL.md) |
| Read, list, create, edit, move, delete | `@jeswr/storage-client` | [storage-client](../../packages/storage-client/SKILL.md) |
| Optional version history and trash | `@jeswr/storage-client/versions`, `@jeswr/storage-client/trash` | [guide ch. 4](../../docs/guide/04-reading-and-writing.md#versions-and-trash) |
| React to changes | `@jeswr/pod-notifications` | [pod-notifications](../../packages/pod-notifications/SKILL.md) |
| Parse RDF from a response | `@jeswr/fetch-rdf` | [fetch-rdf](../../packages/fetch-rdf/SKILL.md) |
| Serialise RDF | `@jeswr/rdf-serialize` | [rdf-serialize](../../packages/rdf-serialize/SKILL.md) |
| Typed RDF accessors | `@solid/object`, `@rdfjs/wrapper` | [solid-object](../solid-object/SKILL.md) |
| Find and register where data lives (Type Index) | `@jeswr/pod-type-index` | [pod-type-index](../../packages/pod-type-index/SKILL.md) |
| Suite vocabulary IRIs | `@jeswr/suite-vocab` | [suite-vocab](../../packages/suite-vocab/SKILL.md) |
| Domain models | `@jeswr/solid-bookmark`, `@jeswr/solid-task-model`, … | each package README |
| Roles and LWS request decisions, Solid request inbox | `@jeswr/pod-access/roles`, `/requests-solid` | [pod-access](../../packages/pod-access/SKILL.md), [guide ch. 7](../../docs/guide/07-sharing.md) |
| Add, list or revoke one item's own rules (Solid and LWS) | `@jeswr/pod-access` (`createAccessClient`) | [pod-access](../../packages/pod-access/SKILL.md) |
| Tell someone you shared or assigned something | `@jeswr/pod-access/notify`, `useNotify()` in `@jeswr/suite-sdk` | [pod-access](../../packages/pod-access/SKILL.md) |
| Yjs persistence and optional live collaboration | `YSolidProvider` from `@jeswr/y-solid` | [y-solid](../../packages/y-solid/SKILL.md) |
| Read cache and durable writes | `@jeswr/solid-offline`, `@jeswr/solid-offline/outbox` | [solid-offline](../../packages/solid-offline/SKILL.md), [patterns](../solid-offline-patterns/SKILL.md) |
| Sign-in screen (`SignInCard`) | `@jeswr/suite-ui/sign-in` | [suite-ui README](../../packages/suite-ui/README.md#shared-sign-in-card) |
| Known providers, WebID-or-provider input | `@jeswr/pod-auth/directory` | [pod-auth](../../packages/pod-auth/SKILL.md) |
| React chrome, theming, account menu | `@jeswr/app-shell` | [app-shell](../../packages/app-shell/SKILL.md) |
| Framework-free web components | `@jeswr/solid-elements` | [solid-elements](../../packages/solid-elements/SKILL.md) |
| Local SPARQL, SHACL | `@jeswr/rdf-engine` (lazy WASM) | [rdf-engine](../../packages/rdf-engine/SKILL.md) |
| Seed test pods | `@jeswr/solid-seed`, `@jeswr/synthetic-rdf` | [solid-seed](../../packages/solid-seed/SKILL.md) |

Cross-cutting patterns: [lws-vs-solid](../lws-vs-solid/SKILL.md),
[solid-optimistic-ui](../solid-optimistic-ui/SKILL.md),
[solid-test-infrastructure](../solid-test-infrastructure/SKILL.md),
[solid-client-id](../solid-client-id/SKILL.md),
[solid-server-matrix](../solid-server-matrix/SKILL.md).

## Choose a session and storage API

**React.** Give `SuiteSdkProvider` either `clientId`, `redirectUri` and `ui` or an existing
manager. It restores accounts and connects the active account's selected storage. Use
`useSession()` for sign-in and expiry, `useAccounts()` to switch, `useCapabilities()` to
gate controls and `useStorage()` for actions. Read through `useResource(url, parse)` or
`useContainer(url)`. Refresh on changes and `onResync` from `useSubscription`. Background
reads can report `category: 'reauth'`. Offer a user action to retry. See the
[hook contracts](../../packages/suite-sdk/references/react-facade.md).

**Multiple accounts.** For WebID sessions outside the provider, use `createAccountManager`,
`restoreAll()`, `add(hint)` and `switchTo(webId)`. Use `fetchFor(webId)` for account-bound
work since `manager.fetch` follows the active account at call time. Drop old views and
subscriptions on switch. `remove(webId)` signs one account out. `dispose()` keeps sessions.

**Preferences.** `createPreferences({ storage, typeIndex, webId, ensureOwnerOnly })` returns
`usePreferences(key, schema, defaultValue)`. Use one store per session and call
`usePreferences.dispose()` on replacement. Solid WAC can create a missing ACL and leaves
existing rules alone. ACP and LWS require a trusted `ensureOwnerOnly` callback covering the
container and its children. See [guide ch. 8](../../docs/guide/08-user-interface.md#save-preferences).

## Wire the clients directly

Build these once per signed-in account and drop them all on logout.

```ts
import { createPodAuth, type PodAuthOptions } from '@jeswr/pod-auth';
import { createNotifications } from '@jeswr/pod-notifications';
import { createPodClient } from '@jeswr/storage-client';

declare const ui: PodAuthOptions['ui']; // The app's sign-in screens.

const auth = createPodAuth({
  clientId: 'https://app.example/.well-known/solid-client-id.jsonld',
  redirectUri: 'https://app.example/auth/callback.html',
  ui,
});

const identity = (await auth.restore()) ?? (await auth.login());
declare function chooseStorage(candidates: readonly string[]): Promise<string>;
if (!identity.storages.length) throw new Error('Configure a storage root first');
const storageRoot = await chooseStorage(identity.storages);
const { storage, features } = await createPodClient({
  fetch: auth.nonInteractiveFetch, storage: storageRoot,
});
const notifications = createNotifications({ fetch: auth.nonInteractiveFetch, storage });

const canSearch = features.serverSearch.state === 'available';
const stopOnLogout = auth.on('logout', () => {
  // Close subscriptions and discard every cache built for this account.
  stopOnLogout();
});
```

This background client will not open a login window. For actions that may need a user prompt,
build a client with `auth.fetch`. Node agents use `forClientCredentials` or `forCid` from
`@jeswr/pod-auth/node` with explicit storage roots.

## Store app data

- Pick a container per collection and create it once. On Solid, register its returned URL in the
  Type Index (`createTypeIndex` from `@jeswr/pod-type-index`) and `find` it on the next start.
  For private data use `{ sources: ['private'] }` and verify permissions separately. On LWS,
  keep the container URL in app settings and spread `register`'s hint into every
  `storage.create`.
- Create a resource before writing RDF that names it: on LWS the server picks the URL, and a
  subject such as `<url>#it` needs that URL. Then read it back (content and ETag in one request),
  check it is still empty, and write with that ETag.
- One small document per record suits lists of things. Split large collections by date or hash;
  see [solid-scale-and-sharding](../solid-scale-and-sharding/SKILL.md).
- Write canonical suite IRIs from `@jeswr/suite-vocab`; accept legacy IRIs when reading.

```ts
import { bookmarkSubject, parseBookmarkTtl, serializeBookmark } from '@jeswr/solid-bookmark';
import { StorageError, type StorageClient } from '@jeswr/storage-client';

export async function saveLink(storage: StorageClient, container: string, link: string) {
  const created = await storage.create(container, null, { contentType: 'text/turtle' });
  // Read back content and ETag together; non-empty means another writer got there first.
  const fresh = await storage.read(created.url);
  if ((await fresh.bytes()).length > 0 || fresh.etag === null) throw new Error('Retry with a new resource');
  const etag = fresh.etag;
  const turtle = await serializeBookmark(created.url, { url: link, created: new Date() });
  return storage.write(created.url, turtle, { contentType: 'text/turtle', ifMatch: etag });
}

export async function readLink(storage: StorageClient, url: string) {
  try {
    const result = await storage.read(url, { accept: 'text/turtle' });
    return { etag: result.etag, bookmark: await parseBookmarkTtl(url, await result.text(), 'text/turtle') };
  } catch (error) {
    if (error instanceof StorageError && error.code === 'not-found') return null;
    throw error;
  }
}

export const subjectOf = bookmarkSubject;
```

## Handle errors

Every storage failure is a `StorageError` with a `code`; invalid arguments (such as a missing
`ifMatch`, even on `delete`) throw `TypeError` before any request. The codes apps handle:

| Code | Meaning | App response |
| --- | --- | --- |
| `precondition-failed` | Someone else changed it since you read it | Re-read, reapply, or ask the user; `retryOnConflict` in `/helpers` |
| `unauthenticated` / `forbidden` | Not signed in, or no permission | Offer sign-in or show "no access"; never retry silently |
| `not-found` | Gone | Drop it from the view |
| `unsupported` | This server lacks the feature | Hide the control; check `features` first next time |
| `network` | Offline or aborted | Keep local state, retry later if `retryable` |
| `scope` | URL outside this storage | A bug or a hostile link; never widen the boundary |

## Optional capabilities

- **Version history and trash.** On either protocol, check `features.versioning` and
  `features.trash` independently for `state === 'available'` and `detail.endpoint`.
  `createVersionsClient(storage)` and `createTrashClient(storage)` operations reject
  missing support with `unsupported`. Keep the restore result's URL (new on LWS).
  Never substitute permanent delete for trash.
- **Offline writes.** A plain `StorageClient` sends directly. With IndexedDB, decorate it
  using `createOutbox` and `withOutbox` and opt into `offline: 'queue'` per call. React's
  `useStorage()` queues by default when it has an outbox unless `requiresOnline: true`.
  Only `write`, `writeRdf`, `create` and `delete` queue. Surface pending changes and 412
  conflicts (`useOutbox()` in React). With `createOfflineClient`, await `offline.logout()`
  to clear reads and stop replay. Unsent writes survive logout.
- **Yjs.** Use `YSolidProvider` with a `StorageClient` and the document's returned log
  container URL on Solid and LWS. Auto mode needs `features.realtimeCollab` with an
  available `y-protocol-v1` service, same-origin ticket endpoint, authenticated fetch
  and WebSocket for live sync and awareness. Otherwise use log mode with notifications
  or `sync()`. The older fetch-based `SolidPersistence` only supports Solid.
  See [the offline and collaboration recipes](../../docs/guide/06-live-updates-and-offline.md).

## Test

- Run `pnpm exec turbo run test --filter=@jeswr/guide-examples` from the workspace root.
  [The worked tests](../../tools/guide-examples/test/adoption.test.ts) reopen a reading list,
  reject a stale edit and recover on `createMemoryStorage` in `solid` and `lws` modes.
  `versioning` and `trash` default off. Enable each explicitly for service tests.
  Memory does not run sign-in, a worker or a live relay.
- Record real traffic once with `createRecordingFetch` from `@jeswr/storage-client/testing` and
  replay it offline; review captures before committing them.
- Run browser flows against a local Community Solid Server
  ([solid-test-infrastructure](../solid-test-infrastructure/SKILL.md)); never the live pods.
- `@jeswr/pod-auth/testing` has a mock OpenID provider and LWS authorization server.

## Ship

- Generate the Client Identifier Document with `node scripts/client-id.mjs <config> <public>`,
  serve it at the exact `clientId` URL as `application/ld+json`, and list every callback URL.
- Apps live in `apps/<slug>` as `@jeswr/app-<slug>`, private, with `workspace:*` SDK edges.
  `pnpm run check:sdk-layers` rejects app dependencies on `@sparq-org/sparq` and on the
  storage-client `/solid` and `/lws` backends.
- Run `pnpm run gate` before pushing.

## Pitfalls

- Joining `container + name` to find a resource works on Solid and breaks on LWS.
- `'*'` as `ifMatch` skips the check on Solid only. Prefer the ETag you read.
- `allow === null` means "unknown", not "denied". Handle 401 and 403 anyway.
- `unknown` feature state means "no evidence". Enable optional features on `available` only.
- A public profile read is not proof the user signed in. Use `auth.identity()`.
- Pod-auth checks the signed-in WebID's storage declarations and can verify a storage
  containing a bare profile. Apps tied to known pods set `boundary.roots` with
  `automatic: false`, or filter every root with `boundary.eligible`.
- Notifications can be missed while offline. Reconcile by re-listing after reconnecting.
- Never write `.acl` or `.acr` documents from an app; use `@jeswr/pod-access`. Pass `acpDialect`
  (`createAccessClient`) and `implementation` (`/roles`, default CSS) only from the app's own
  knowledge of the server, never from pod data. Show sharing as unavailable when a call fails with
  `unsupported`. `access.grants()` lists only an item's own rules. Use `readGrants` for Solid
  roles, `readLwsGrants` for LWS roles and `checkOwnerOnly` to check a Solid destination's
  privacy. Sharing alone does not send a notification.
