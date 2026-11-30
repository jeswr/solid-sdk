<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-25) -->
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
