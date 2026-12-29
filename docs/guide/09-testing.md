<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# 9. Testing

Test in three layers, from fastest to most realistic.

## 1. The data layer on a memory pod

Run the [reading list](02-first-app.md#step-6-test-it-on-an-in-memory-pod) on both
`@jeswr/storage-client/memory` protocols. Both enforce URL scope and conditional writes.
Solid uses exact names and a single listing page. LWS can assign a different name and
return opaque cursors. Pass `pageSize: 1` and create several items to exercise paging.

Here is a small check you can adapt to your own data layer.

```ts
import assert from 'node:assert/strict';
import { createMemoryStorage } from '@jeswr/storage-client/memory';

for (const protocol of ['solid', 'lws'] as const) {
  const storage = createMemoryStorage({ protocol });
  const contentType = 'text/plain';
  const { url } = await storage.create(storage.root, 'hello', { contentType });
  const draft = await storage.read(url);
  assert.equal(await draft.text(), 'hello');
  assert.ok(draft.etag);
  await storage.write(url, 'edited', { contentType, ifMatch: draft.etag });
  await assert.rejects(storage.write(url, 'stale', { contentType, ifMatch: draft.etag }),
    { code: 'precondition-failed', status: 412 });
  const current = await storage.read(url);
  assert.equal(await current.text(), 'edited');
  assert.ok(current.etag);
  await storage.write(url, 'edited again', { contentType, ifMatch: current.etag });
  assert.equal(await (await storage.read(url)).text(), 'edited again');
}
```

The [adoption tests](../../tools/guide-examples/test/adoption.test.ts) also reopen the
collection and check the result through a second reader. The [full reading-list tests](../../tools/guide-examples/test/reading-list.test.ts)
force a name collision and a race during a retry. Creating a new memory storage starts with
an empty pod. Memory tests exercise SDK behavior without testing a server's HTTP responses.
For optional services check both defaults and opt-ins (`trash: true` and `versioning: true`).

For React tests, `createFakeSuite` from `@jeswr/suite-sdk/testing` provides a provider,
accounts and memory storage. See the [session tests](../../packages/suite-sdk/src/react/facade.test.ts)
for switching and offline writes. Those tests supply IndexedDB separately.

Inject everything that touches the outside world, such as `fetch`, clocks and timers, so tests do
not depend on the network or the time of day. `@jeswr/pod-notifications/testing` and
`@jeswr/pod-auth/testing` provide fakes: fake sockets and event sources, a mock OpenID provider,
and a mock LWS authorisation server.

## 2. Recorded server traffic

To test against a real server's exact responses without running it every time, record once and
replay offline with `@jeswr/storage-client/testing`:

- `createRecordingFetch({ fetch, directory })` saves each request and response when `RECORD=1`.
  It strips `Authorization`, `DPoP` and cookie headers.
- `loadFixtures(directory)` and `createReplayFetch(fixtures)` replay them strictly, and
  `assertDone()` fails if a recorded request was not made.

Use a fresh directory per scenario, and read the captured URLs and bodies before you commit them.

## 3. The browser against a local Solid server

For sign-in, the user interface and real HTTP behaviour, run Playwright against a local Community
Solid Server. Never test against live pods. The
[solid-test-infrastructure skill](../../skills/solid-test-infrastructure/SKILL.md) covers how:
start the server once per run, seed fresh accounts with complete profiles, and check that a
"private" read really is private by trying it anonymously first.

When an app works on one server and not another, the
[solid-server-matrix skill](../../skills/solid-server-matrix/SKILL.md) lists the usual differences.

## Seed realistic data

`@jeswr/synthetic-rdf` generates realistic RDF from SHACL shapes, and `@jeswr/solid-seed` writes
it into a pod with a chosen layout. Use them for demos and for screenshots that look like real use.

Next: [shipping](10-shipping.md).
