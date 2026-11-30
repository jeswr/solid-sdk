<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-80h) -->

# Brief 60-80h — sst-ans.43

## Confirmed gaps

Four tests failed on the original engine with signed synthetic deliveries. They exercised the same receipt-filtered `admittedFacts` entry point that host recall uses.

| Case | Original result |
| --- | --- |
| A confirmed winner receives a refused revision | Recall exposed the confirmed loser because it checked the refused successor revision under the winner's ID. |
| A refused winner receives a weaker admitted revision | Recall hid the original fact because the weaker revision shared the refused winner's ID. |
| An admitted successor beats a refused revision | The gate also marked the earlier confirmed revision under the losing ID. Recall omitted it altogether. |
| A conflicting delivery produces a refused tie | Recall omitted the earlier confirmed fact both live and after reopening the state and ledger. The test verified the inbound tie from the durable audit record. |

## Implementation

The gate marks the exact losing context revision using its statement ID, digest, delivery receipt, and admitted purpose. It persists the winning digest and delivery receipt alongside the existing successor ID. Receipt-filtered recall selects the latest confirmed revision per statement ID from task history. A supersession takes effect for recall when the winning delivery receipt is confirmed. A refused tie leaves prior confirmed facts recallable. The live gate continues to use its provisional precedence decisions when processing an inbound message. [Gate memory](src/gates/common.ts), [inbound precedence](src/gates/inbound.ts), [runtime recall](src/runtime/agent.ts)

The daemon's `facts()` supplies the committed-receipt predicate to the reference runtime. `createRuntimeMemory` applies its existing purpose, terms, and derived-input checks to the returned facts. The gate adapter also delegates to `admittedFacts`. Both hosts use the engine fix through their existing entry points. [Daemon gate](../../apps/agent-daemon/src/gate.ts), [daemon recall](../../apps/agent-daemon/src/memory.ts), [gate adapter](../agent-gate-adapter/src/adapter.ts)

Legacy holds recorded with only a successor ID stay withheld because the state cannot reliably identify which revision won. Historical recovery would require evidence linking the original precedence decision to the exact winning digest and committed verdict. The test covers the conservative legacy behavior. [Legacy hold test](test/admitted-facts.test.ts)

## Verification

- The signed regression tests verify all three cases live and after reopening the persisted runtime. They also check a refused identical delivery of a confirmed winner and confirm that a tie still keeps held facts out of the core's active view. [Regression tests](test/admitted-precedence.test.ts)
- The final engine batch passed all 87 tests across 11 files. It covered the changed tests, `engine.test.ts`, both oracle files, the conformance matrix and claim suites, existing precedence tests, and storage RDF and vocabulary checks.
- The prescribed engine build and package TypeScript check passed. The storage ontology and SHACL change was regenerated with the package's code generator, and a fresh generation matched the resulting artifacts byte for byte. The RDF pipeline and Biome at error level passed.
- The daemon's `daemon.test.ts` and `memory.test.ts` passed all 116 tests. The gate adapter's `adapter.test.ts` and `setup.test.ts` passed all 8 tests.
- `check-no-trace-change.mjs` passed and reported 295 runs, zero disagreements, and five blocked paths for both scenario runs. `generate-traces.mjs` rewrote five mortgage traces and the index. It stamped the current HEAD in `generated.commit`, omitted the checked-in `x-authored-by` field, and regenerated just its five index rows. All five rows and the trace events matched their committed content. I restored the six affected files with `git checkout --` using a temporary copy of the read-only worktree index. The trace directory and `scenario-runs.json` match the checkout.
- The supplemental `state-file-format.test.ts` exhausted the required 3 GiB heap during its shared-chain test with 40 entries. The same failure reproduced in an isolated run against the original implementation. The storage round-trip and vocabulary suites cover the changed persisted field independently of that failure.
