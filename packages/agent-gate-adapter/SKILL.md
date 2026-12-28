---
name: agent-gate-adapter
description: Use when working on @jeswr/agent-gate-adapter, the stdio MCP adapter that puts an assistant behind the reference agent gates, or its answerable-adapter and answerable-approve commands.
---
<!-- AUTHORED-BY Claude Opus 5.6 -->

# @jeswr/agent-gate-adapter

Read this package's README before changing behaviour, and
`packages/agent-reference/README.md` for the engine. The package is private,
security-critical and a source preview. It gives an assistant four MCP tools over stdio
and keeps the gate key, the runtime and the record on the other side of that pipe. The
engine decides. The adapter carries messages, presents approval requests, submits
answers and reports outcomes.

| File | Responsibility |
| --- | --- |
| `src/cli.ts`, `src/setup.ts` | `init`, `pin`, `mandate`, `status`, `serve`; custody checks |
| `src/mcp.ts` | the four tools and the line framing |
| `src/adapter.ts` | proposals, approval requests, answers, statuses, restart |
| `src/approvals.ts`, `src/approve.ts` | the shared folder and the principal's command |
| `src/carriage.ts` | the one pinned peer route (A2A or MCP over HTTPS) |
| `src/mortgage.ts` | the installed operations (fictional mortgage) |
| `src/files.ts` | bounded reads that follow no symlink, atomic durable writes |

## Rules to keep

- **The assistant only proposes.** The tools are `inbox`, `propose`, `status` and
  `recall`. Never add a tool or argument that approves, picks a peer or endpoint, changes
  a mandate, or names a file. An operation must be installed by the host, or `propose`
  stops with `operation-not-installed`. Tool errors stay generic, so no key, path or
  engine message reaches the assistant.
- **Only the committed record is evidence.** Read outcomes from the ledger prefix that
  verifies at the checkpoint saved with the runtime state (`trackCheckpoint`,
  `committed`). Rows past it can still be dropped. While they exist, publish nothing,
  take no answer and report `unknown`.
- **`go` needs a release.** After an approval, report `go` only for a `message-out` row
  that carries the approval binding for that action and that answer. A `permit` row is
  not a release. Once messages were handed on, a later failure never turns the status
  into `stop`.
- **One status follows one hold.** Link a proposal to the record position of the hold its
  own step made, never to a digest alone. If a hold cannot be told apart from others, the
  status is `unknown`. This also covers an operation that throws after the engine held
  its action.
- **A prompt belongs to its action digest.** Never pair a prompt with a neighbouring
  event. A hold without its own prompt is not presented, and it does not block others.
- **The approvals folder is untrusted.** The gate signs every request over all of its
  fields. The principal's command verifies that signature against the pinned gate key
  before it shows or signs anything. An answer names the hash of the exact signed
  request. Claim an answer by renaming it before reading it, mark it `in-flight` before
  submission and `submitted` after. One bad entry gives a notice and never stops the
  others.
- **Keep custody separate.** `serve` refuses root and the account that provisioned the
  principal's key, and it takes no principal key path. `init` refuses a gate directory
  and owner directory that contain each other.
- **A peer reply is input, not a verdict.** Give the raw transport reply to
  `runtime.receive`. Route only to the pinned actor and its exact pinned endpoint.

## Adding an operation

Add it to the map that `mortgageOperations` returns, or pass your own map to `Adapter`.
Check the input's exact keys and types first and return `refused("malformed")` otherwise.
Call the runtime and return its `StepResult` unchanged. The assistant supplies only
values. The peer, purpose and configuration come from the host. Add a test that the gate
holds or stops the operation without the right mandate.

## Tests

```sh
pnpm --filter @jeswr/agent-gate-adapter run typecheck
pnpm --filter @jeswr/agent-gate-adapter run test
```

`approval-flow.test.ts` drives `Adapter` with a scripted engine to reach crash, failed
save and replay states. `adapter.test.ts` and `approval-resume.test.ts` use the real
runtime. `approve-cli.test.ts` covers the folder and the principal's command, and
`setup.test.ts` covers provisioning and `status`. All identities, keys and peers in tests
are fictional, and no test opens a network connection. Write the failing test first, and
have every change reviewed independently before it merges.
