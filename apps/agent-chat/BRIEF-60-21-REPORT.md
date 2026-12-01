<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21) -->
# Brief 60-21 · Errand engine worker

## Design

The window paints before starting a dedicated module worker. The worker owns the fictional
world, reference runtimes, gates, session signing keys, checkpoints and trace archive. It
uses the existing IndexedDB stores, BroadcastChannel and Web Locks through worker globals.
The window still saves the chat projection to IndexedDB. Its existing chat-write transaction
reads the checkpoint and control row to check the principal pin. The writer checkpoints
engine results before publishing them. A read-only worker can queue a signed Stop for the writer
and restore the saved session when it takes the lock.

The proxy pairs each allowed host call with a request ID and a result or error. The worker
also publishes pending approvals, rule meters and receipts so the UI can read the latest
view synchronously. Approval replies contain the signed decision and purchase or mortgage
outcome. An authorization request carries its own ID and
the originating call's ID. Stop can reach the worker while an authorization reply is pending.
The direct host remains available when the browser has no Worker API.

The window owns the passkey sheet and WebAuthn ceremony, including credential metadata in
local storage. The worker sends the exact signing draft bytes, signature kind and digest.
The window replies with a verdict and the matching digest or a failure reason. The worker
checks the digest and rechecks the request before signing. The channel carries no private
key, passkey credential ID, authenticator data or assertion. The worker loads its existing
device and runtime keys directly from IndexedDB.

The window owns `window.claude.use("sample")` and the live core. Its proposals pass through the
same request/reply tool calls as scripted proposals. The channel carries cloneable opening
options, tool inputs and results, scripted instructions, mandate drafts, approval data and
signed statements, the public device JWK on records export, and state snapshots. The worker projects Activity check
lines and compacts session traces before returning them. The window handles JSON download,
DOM updates and explorer handover through session storage.

Pages emit a same-origin worker asset with `worker-src 'self'` and keep the fallback in a
lazy chunk. The artifact includes one copy of the bundled module. The window creates a blob
worker from that inline module's text, and the module selects the host entry point inside
the worker. The artifact CSP adds `blob:` to `worker-src` and retains the hashed inline script
and style policy.

## Timing

The bundle test runs the same five flows through the original direct host in the Vitest
thread and through the emitted Pages worker in a Node worker thread. The baseline uses the
reference package's Node platform build. The worker uses its browser build. The test samples
the gap between 5 ms main-thread timer callbacks during each flow. The maximum gap estimates a
main-thread stall and includes timer scheduling noise. The harness uses in-memory sessions
and simulated authorization. Browser rendering, actual IndexedDB, page reload and platform
WebAuthn are outside this measurement. The worker persistence tests cover restore separately.

| Flow | Focused in-thread | Focused worker | Coverage run in-thread | Coverage run worker |
| --- | ---: | ---: | ---: | ---: |
| Blocked upsell | 661 ms | 12 ms | 497 ms | 15 ms |
| Set limit and pay | 524 ms | 17 ms | 698 ms | 12 ms |
| Reorder socks | 432 ms | 164 ms | 711 ms | 9 ms |
| Over-limit jacket | 317 ms | 10 ms | 592 ms | 252 ms |
| Mortgage, with income only | 546 ms | 16 ms | 842 ms | 28 ms |

Run the harness with this command.

```sh
NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat exec vitest run \
  --maxWorkers=1 --reporter=verbose --silent=false test/bundle.test.ts
```

## Verification

The first timing probe failed when importing the Pages fallback chunk pulled in the DOM
entry. The test now uses the source host for its in-thread baseline. The trace and timing
regressions then hit a `DataCloneError` on the runtime's RDF action intent in an approval
result. The worker now sends the three result fields the UI reads. The initial typecheck
also flagged the direct host trace call, the Vite worker format literal and the test
endpoint's event types. The next full run passed 247 tests and failed the Accounts preview
test because its mock still returned a synchronous draft. The updated test waits for the
draft and checks that Confirm setup is enabled. All four approval UI tests passed in isolation.

- `NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test
  --maxWorkers=1 --reporter=verbose --coverage.reportOnFailure` passed all 248 tests in 14
  files. Coverage cleared every threshold at 92.00% statements, 86.69% branches, 96.18%
  functions and 95.63% lines.

- `pnpm --filter @jeswr/app-agent-chat typecheck`, `build` and `build:artifact` passed.
  The Pages build emitted the existing mixed import and chunk-size warnings.
- The bundle and trace files passed all nine tests in a focused run. The bundle test
  built both modes, checked CSP, and loaded the emitted worker and the artifact's
  inline worker module in Node. All five trace checkpoints passed the explorer's parser and
  the largest was 3,480,253 bytes against the 4,000,000-byte handover limit. The
  production-subpath bundle had 283,106 bytes of
  startup JavaScript, a 2,376,980-byte worker and a 2,353,730-byte fallback. The artifact
  test emitted one 2,670,080-byte HTML file.
- The MessageChannel protocol tests cover fallback, a digest mismatch, Stop during
  authorization, sanitized replies, and worker startup and transport failures. The
  persistence regression covers reload, Stop from a read-only session, lock handover
  and export after handover. The live model test runs the tool bridge and keeps the
  existing retry-deduplication assertions.
- Biome at error level over the changed paths, the agent-layer, RDF discipline and
  app-duplication guards, and `git diff --check` passed.

Playwright remains for the lead, including the browser's startup and retry, WebAuthn and
cross-tab scenarios. The workspace Turbo gate would run the reference build that regenerates
the trace corpus. Verification used the prebuilt reference package and targeted app commands.
The Git diff for agent-reference, committed traces, outlines and `scenario-runs.json` is empty.
No commit was made.

## Proposed beads

- Record browser Long Tasks and restore latency for the five flows in the Pages build and
  standalone artifact, including startup and long saved histories.
- Run a production browser smoke test for worker CSP, WebAuthn, reload, second-tab Stop and
  trace handover.
