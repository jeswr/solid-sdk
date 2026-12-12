<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# Building Solid apps with the suite SDK

This guide shows you how to build an application that keeps its users' data in their own pod,
using the `@jeswr` packages in this workspace. It assumes you know TypeScript and have built a web
app before. It does not assume you know Solid or RDF.

## Try it locally

These experimental examples use workspace packages. From a fresh checkout with Node 24.5+ and
pnpm 10.4.1, run the following from the repository root. Skip installation if already set up.

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run test --filter=@jeswr/guide-examples
```

Turbo builds the dependencies first. The [worked example](../../tools/guide-examples/test/adoption.test.ts)
creates and edits a bookmark, reopens the list, rejects a stale edit and saves both changes on
Solid and LWS memory storage. It also tries version history and trash with and without those
services. No account, browser or server is needed.

## Chapters

1. [How Solid works](01-how-solid-works.md): pods, WebIDs, resources, RDF, and how the SDK
   fits together.
2. [Your first app: a reading list](02-first-app.md): a small, complete data layer, tested
   against an in-memory pod.
3. [Signing people in](03-sign-in.md): `@jeswr/pod-auth`, the login screen, sessions, and
   server-side agents.
4. [Reading and writing data](04-reading-and-writing.md): `@jeswr/storage-client`, ETags,
   containers, and errors.
5. [Modelling data as RDF](05-modelling-data.md): domain packages, vocabularies, and typed
   accessors.
6. [Live updates, offline and collaboration](06-live-updates-and-offline.md):
   `@jeswr/pod-notifications`, `@jeswr/solid-offline` and `@jeswr/y-solid`.
7. [Sharing and permissions](07-sharing.md): sharing, roles, access requests and share
   notifications with `@jeswr/pod-access`.
8. [The user interface](08-user-interface.md): the shared shell, components and design rules.
9. [Testing](09-testing.md): memory pods, recorded traffic and a local Solid server.
10. [Shipping](10-shipping.md): the Client Identifier Document, the workspace rules and the gate.

## Choose an entry point

- **Direct clients.** Use `@jeswr/pod-auth` for one session or `@jeswr/pod-auth/accounts` for
  several WebIDs. Pass the session's fetch to `@jeswr/storage-client` and
  `@jeswr/pod-notifications`. [Chapter 3](03-sign-in.md) connects the shared `SignInCard`.
- **React.** Start with `SuiteSdkProvider` from `@jeswr/suite-sdk/react` for
  [session, account and resource hooks](03-sign-in.md#react). For pod-backed settings,
  [create a preferences hook](08-user-interface.md#save-preferences) per session.
- **Offline edits.** [Chapter 6](06-live-updates-and-offline.md#work-offline) explains when
  `useStorage()` queues writes and how to opt in with `@jeswr/solid-offline/outbox`.

## What depends on the server

`createPodClient` returns `features` from `@jeswr/storage-capabilities`. Check each optional
feature for `state === 'available'` and any required endpoint or profile. Still handle refusals.

| Feature | Solid | LWS | Without the service |
| --- | --- | --- | --- |
| [Storage and discovery](04-reading-and-writing.md) | Named creates use exact names. Type Index documents live in the pod. | Servers assign URLs and may page listings. Type search is optional. | Remember the returned URL for the next session. |
| [Change events](06-live-updates-and-offline.md) | WebSocket or streaming HTTP | WebSocket, SSE or a configured webhook relay | Poll direct membership and selected resources, or refresh manually. |
| [Yjs](06-live-updates-and-offline.md#edit-together) | `YSolidProvider` stores a log in a container. | The same provider uses server-assigned members and checks parent links. | Without a compatible live relay, sync via the log without shared cursors. |
| [Sharing](07-sharing.md) | WAC or supported ACP policies | Advertised grant and request services | Disable unsupported actions. |
| [Versions and trash](04-reading-and-writing.md#versions-and-trash) | Trash restores the original URL. | Trash restore assigns a new URL. | Either service can be absent. Never replace trash with permanent deletion. |

Memory implements both storage protocols for tests. It starts without trash or versioning and
provides no identity provider, browser storage or live relay. See [chapter 9](09-testing.md).

## For coding agents

Agents should read the [build-solid-app skill](../../skills/build-solid-app/SKILL.md) first. It
holds the same rules in a compact form and links to the relevant package skills.

## Keeping this guide honest

The tutorial's full code is
[`tools/guide-examples/src/reading-list.ts`](../../tools/guide-examples/src/reading-list.ts) and
its tests run in the workspace gate. The [fence checker](../../scripts/check-sdk-skill-examples.mjs)
typechecks each `ts` block independently against built public declarations. The guide links to
the packages' own examples and tests for React, IndexedDB and Yjs. Those tests run separately
from the reading list.
