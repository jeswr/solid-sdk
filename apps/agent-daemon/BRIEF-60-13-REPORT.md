<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

# Brief 60-13a report

The daemon recovery pass covers sst-ans.45, sst-ans.37 and sst-ans.49. The prose reply stays in the separate engine lane.

## Reply interface gap

- `OutboundPlan`, the input to `AgentRuntime.sendMessage`, has fields for the kind, body, intent and evidence. `performPlanMessage` forwards those fields to `emit` without any way to supply the envelope’s `content` or `inReplyTo`. The inbound handler’s `deliver` reply also has no field for content parts. [OutboundPlan and HandlerReply](../../packages/agent-reference/src/runtime/operations.ts), [sendMessage and performPlanMessage](../../packages/agent-reference/src/runtime/agent.ts#L6207)
- The private emitter already accepts content parts and applies model authorship and the outbound checks before sealing. Putting prose in `body.output` would produce delivery output and omit the requested signed text content part, even if the engine classified the output field as free text. The public start methods that take content open new conversations. [Private emitter](../../packages/agent-reference/src/runtime/agent.ts#L8645), [Conversation start methods](../../packages/agent-reference/src/runtime/agent.ts#L4503)
- A `deliver` must answer an outstanding peer invocation and match its operation, version and basis. An established conversation by itself is insufficient. A reply to a non-invocation message requires an explicit protocol design for that case. [Delivery transition](../../packages/agent-reference/src/core/conversation.ts#L392)

The daemon needs a public reference follow-up plan that carries a text content part and binds the reply to the admitted message in its existing conversation. That plan must pass through the existing recipient, disclosure, evidence and exact-message approval path.

## Recovery changes

| Bead | Failing-first evidence | Fixed behavior |
| --- | --- | --- |
| sst-ans.45 | A signed replacement mandate that still permitted scheduling caused a second send attempt and a protocol error after the original conversation had completed. | A mandate mismatch returns `mandate-invalid` and preserves the sealed receipt byte for byte across repeated restarts. Queued wire verification still requires the active mandate. [Implementation](src/outbound.ts), [Tests](test/outbound.test.ts) |
| sst-ans.37 | Injecting a directory sync failure after confirmation rename and blocking commit cleanup let a fresh gate admit the same input. The test also blocks confirmation cleanup. | The synced preparation marker remains present until both proof writes complete. A failed sync returns `indeterminate` and a fresh gate holds the retry as `result-uncertain`, even when both proof files survive. [Implementation](src/gate.ts), [Tests](test/gate-setup.test.ts) |
| sst-ans.49 | Restart without the staging file recovered zero decisions for inbound admit or refuse and outbound go, stop or approval hold. A fault at the first verdict write after reference admission also left the gate ledger without the raw delivery digest attached to that outcome. | The daemon checkpoints the attempt digest before entering the runtime and records the evaluated outcome in the reference ledger before publishing its completion proof. Startup replays the completed outcome with the raw delivery, compact JWS or proposal digest and the committed ledger coordinates. An interruption before completion stays indeterminate. Recovery still reads legacy staging files. [Implementation](src/gate.ts), [Inbound tests](test/gate-setup.test.ts), [Outbound tests](test/outbound.test.ts) |

The gate uses `commitBindingEvent` for the body-free attempt and result records. Receipt and verdict digests bind the recorded result to the local completion proof. The suite audit still links to the final gate decision by sequence and hash.

The daemon README documents the recovery behavior. The D-2 test now reports loopback startup failures directly.

## Verification

All commands used Node 24.22.3.

- `pnpm exec vitest run --root apps/agent-daemon --maxWorkers=2 test/gate-setup.test.ts test/outbound.test.ts` against the original implementation yielded 10 expected failures and 54 passes. All 10 cases passed with the fixes.
- `pnpm --filter @jeswr/app-agent-daemon run build`, `pnpm --filter @jeswr/app-agent-daemon run typecheck`, `pnpm --filter @jeswr/app-agent-daemon run lint` and `git diff --check` passed.
- `pnpm --filter @jeswr/app-agent-daemon run test --maxWorkers=2` ran all 352 tests. 310 passed, 42 failed in the sandbox, and zero were skipped. Loopback `listen EPERM` blocked 37 cloud tests, one CSS test and the D-2 walkthrough. D-2's three offline checks passed.
- The other three failures were the packaged CLI test with empty child stdout, the production dependency test with empty child stdout, and the launchd test with `spawnSync python3 EPERM`. Direct CLI help and direct `pnpm list` returned output. A direct Node subprocess probe reported `EPERM` for Node, pnpm and Python children.

## Remaining work

The prose reply remains in the engine lane under sst-ans.31. The 42 sandbox-blocked checks remain unverified. The worktree changes are confined to `apps/agent-daemon` and are uncommitted.
