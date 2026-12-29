<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-25) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-25b) -->
# Brief 60-25 report

| Bead | Change and coverage | Before the fix |
| --- | --- | --- |
| sst-ans.124 | Scenario loaders report the scenario ID and `branches[i].change.profileChange`. The data-contract test checks the diagnostic and confirms a branch-level patch still loads. | The schema rejected the placement. The new diagnostic assertion failed because the error lacked the scenario ID. |
| sst-ans.131 | Scenario loaders report the scenario ID and the misplaced key in `configurations[i].change` or `configurations[i].world`. The runtime and exported schemas also forbid the key in a configuration world. Data-contract tests cover both fields and a valid configuration-level patch. | The change test got a generic union error, and the world test loaded successfully. |
| sst-ans.132 | An inbound closing notice must reference a `describe`, `propose`, or `invoke` in that conversation's sent or received history. Signed tests cover a valid close and an unknown, cross-conversation, or non-request reference. Each rejected case checks that the conversation state is preserved. | All three invalid-reference notices were accepted. The valid close passed. |
| sst-ans.101 | The handler receives the known configuration IDs in peer order, including an empty list for an all-unknown notice. The inbound trace preserves the original list from the signed message. Compact JWS and JSON-LD admission use the same list constraints. Tests cover mixed and all-unknown lists and malformed IDs on both wire formats. | The mixed list passed. The all-unknown `unsupported` notice was rejected. A malformed entry in a signed JSON-LD notice was accepted, while compact JWS rejected it. |
| sst-ans.125 | All three fixture claim lists must exactly equal their own rules and the current shared mortgage rules in fixture order. The specific derived rules precede the shared wildcard rules. The deposit fixtures also include their four joint rules. | The earlier test passed on the committed fixtures and ignored fixture-specific rules. The new assertions pass on the same fixtures. |
| sst-ans.127 | The aggregate checks verify both recordings and assert the live runner's precise blocked result when the adapter is absent. The existing payroll positive control, lender privacy scan and Forum refusal check remain in place. The joint tests cover wrong rules, wrong receivers, malformed strings and malformed arrays with an optional question. | The existing mortgage and question assertions passed. The adapter-absent branch only logged its absence, so it did not assert the live runner's result. |

All 83 committed scenario files were checked for misplaced patches. The scan found zero.

## Verification

- Compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`. The package typecheck and schema export check also passed.
- Vitest with `--maxWorkers=1` passed 143 tests across the mortgage suite, labels, JSON-LD fixtures, inbound closing, no-step-down, content, joint, challenge-record-key and agreements files. The `engine.test.ts` data-contract filter passed all seven selected tests.
- Biome passed at error level. The scenario schema follows the exporter layout, which the schema export check verified.
- `node scripts/check-no-trace-change.mjs` passed for mortgage-core and pay-an-invoice. Both runs preserved the traces, outlines and manifest rows.
- The two deposit recordings and their outlines passed verification. Live aggregate execution requires the unavailable `sparq-aggregate/1` adapter. Both tests asserted the exact blocked reason.
- An exploratory run that included the full configuration matrix was stopped. The focused rerun above verified the final changes.

## Review fix (60-25b)

- The inbound citation check uses outbound history in the same conversation. Signed regression tests cover refusals of an `accept`, `deliver` and `receipt`, including the `onClosed` callback and pending approval cleanup. They also cover an `unsupported` citing a `description` and reject unknown, cross-conversation and peer-authored references.
- The mortgage suite asserts that `north-agent` refuses the non-source income answer and `north-compute-agent` stops the deposit derivation with a missing attestation.
- The full-corpus trace comparison below ran with a temporary all-scenario variant of `scripts/check-no-trace-change.mjs`. The lead did not commit that variant, because the stale recordings and fresh-key traces listed below make a strict all-scenario comparison fail on `main` as well; the committed checker keeps its two default scenarios.

> **CORE-M-12.** A `refuse`, `unsupported` or `indeterminate` MUST name in `ref` a message
> the recipient sent in the same conversation. If the reference fails this check, the recipient
> MUST reject the notice as `protocol-violation` and leave the conversation unchanged.

### Verification

- The prescribed compile, package typecheck, Biome at error level and `git diff --check` passed.
- The closing, mortgage, labels and JSON-LD fixture suites passed 32 tests. The engine data-contract filter passed all seven selected tests. The final closing and step-down run passed 51 tests.
- The oracle passed both tests with a 3,072 MB Node heap. Its aggregate paths used the SHA-256-verified recordings.
- The record-corpus test passed with a 2,048 MB Node heap.
- `node scripts/check-no-trace-change.mjs` completed all 83 scenarios with the pinned local SPARQ proof adapters. It ran 287 live paths, verified eight joint recordings and preserved the five declared blocks. The manifest, trace index and outlines matched, with zero scenario disagreements.
- The strict trace comparison exited 1 on 20 files. Paired replays from `origin/main` reproduced the differences from the committed recordings.

| Affected traces | Cause |
| --- | --- |
| 12 traces across `age-check`, `introduction`, `right-to-work`, `tenancy-application` and `visa-application` | Older implementation-statement metadata. The five proof-bearing paths also produced fresh proof bytes and corresponding packet digests and views. |
| Both `mortgage-income-answer` traces and `mortgage-claim--baseline` | Older implementation-statement digests. The claim recording also carries older Forum action and scope digests and rule annotations. |
| Three `mortgage-main` AP2 traces and two ACP traces | AP2 generates fresh keys and disclosure salts. ACP generates fresh vault tokens. The resulting signed objects, references and digests vary on replay. |

Ten of the 20 regenerated traces exactly matched the corresponding fresh `origin/main` trace after the checker's normalization. The other ten differed only in fresh proof or payment artifacts and fields derived from them. The checked-in traces, linked tables, outlines and manifest match `origin/main`.
