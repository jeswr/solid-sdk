<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# Brief 60-15 report

Implemented the source preview for sst-ans.19. The adapter owns one reference runtime
and exposes `inbox`, `propose`, `status` and `recall` through stdio MCP. The runtime
decides admission and release. The adapter correlates inbound facts with final engine
admission, projects mortgage receipts with source, agreement and quality labels, and
uses the engine ledger for release receipts and operator verification.

Gate-produced approval requests are written to the local queue. The principal's terminal
command signs an expiring response for the exact action digest. The gate process submits
the proof to the runtime. The server requires an unprivileged OS user distinct from the
provisioning principal. Operators set the directory permissions and isolate the assistant
from other egress, key files and local tools.

## Files changed

- `packages/agent-gate-adapter/src/{adapter,approvals,approve,carriage,cli,files,mcp,mortgage,setup}.ts`
  implement the tool boundary, the mortgage operation table, approvals, setup, ledger
  status and peer bindings.
- `packages/agent-gate-adapter/bin/{adapter,approve}.mjs` provide the two commands.
  The package manifest, TypeScript configs, Vitest config and README describe and run
  the private source package.
- `packages/agent-gate-adapter/test/{adapter.test,mortgage,setup.test}.ts` cover the fake
  assistant, second runtime, out-of-band approval, forged proof, fee injection and peer
  carriage. `test/fixtures/mortgage-core.json` records the actual test with
  `generated.core` set to `scripted`. The test compares a fresh trace with it.
- `suite.json` and `pnpm-lock.yaml` register the workspace package. The preview uses
  the existing source checkout's built engine and guarded HTTPS transport, with no
  new manifest dependency.
- `apps/agent-explorer/js/get-an-agent.js` and `test/get-an-agent.test.mjs` update and
  cover the Route 1 copy. The everyday-use caveat remains.

## Tests

Before implementation, the adapter test suite failed to load because the stdio entry
point was missing. Its initial tests covered the fixed tool list and uninstalled
operation, mortgage exchange, injected fee, and forged approval. The Route 1 test
failed because the page still displayed “Being built.”

| Command | Result |
| --- | --- |
| In `packages/agent-reference`, `npx --no-install tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed |
| `pnpm --filter @jeswr/agent-gate-adapter run lint`, `run typecheck`, `run build`, and `test` | Passed. Eight adapter tests |
| `node --test --test-isolation=none apps/agent-explorer/test/get-an-agent.test.mjs` | Passed. Seven Explorer tests |
| In `packages/agent-reference`, `pnpm exec vitest run test/admitted-facts.test.ts test/attachment-carriage.test.ts` | Passed. Twelve engine tests |
| Built CLI smoke checks for `init`, `status`, approval `list` and approval signing in a temporary directory | Passed. The empty ledger verified at genesis and the signer wrote a compact JWS |
| Engine trace schema validation | Passed. 148 recorded events |
| `pnpm run check:packages --mode policy @jeswr/agent-reference @jeswr/guarded-fetch` | Passed offline |
| `pnpm run check:agent-layers`, `check:lockfile-transport`, `check:app-workspace`, `check:sdk-layers`, `check:app-duplication`, `check:rdf-discipline`, and `git diff --check` | Passed |

The mortgage test uses a preselected known configuration. It runs the real negotiation,
disclosure approval, purpose-bound intake and signed decision. The fee test follows a
hostile signed receipt note into the engine's outbound gate and confirms that the
installed synthetic payment effect does not execute. The production CLI installs only
the two mortgage operations. All peer tests ran in memory, including the checks that
MCP tool discovery text never reaches the assistant. The full workspace gate was
omitted because it would run the engine's trace-regenerating build.

## Remaining work and proposed tracker beads

- Integrate `direct-http` once the engine binding from brief 60-09 lands. It is absent
  in this checkout.
- Exercise MCP and A2A against separately operated HTTPS peers and verify the
  two-account deployment on a real host. The preview uses one pinned peer and
  synchronous replies. It has no independent inbound listener or hosted service.
- Add an engine API for general labelled message delivery and richer approval
  presentation. The preview exposes engine-admitted facts and the installed mortgage
  receipt projection. The terminal signer supports the engine's ordinary signed
  approve/deny flow. Stronger approval attestations are outside this preview.
- Reconcile proposal status across crashes during approval consumption or network
  handoff. The engine keeps the evidence and transmission state. The adapter avoids
  automatically retrying unresolved sends.
- Arrange an outside security review before expanding use or publishing the package.

No commit or publish was made.
