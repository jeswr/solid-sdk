<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-18) -->

# Brief 60-18 report

| Bead | Change and verification | Result on the original engine |
| --- | --- | --- |
| sst-ans.101 | Closing notices pass only recognized configuration IDs to the handler and identifier memory. The packet trace retains the signed list for inspection. An explicit list with zero recognized IDs is refused as `unsupported-configuration`. Signed JSON-LD tests cover mixed and unknown-only lists in `test/no-step-down.test.ts`. | Both failed. The mixed notice exposed the unknown ID as unstructured content. The unknown-only notice was admitted. |
| sst-ans.104 | The typed state snapshot retains the latest floor evictions up to the replay-set capacity. An evicted sender's weaker offer uses the first-contact approval rule, and the approval request records the eviction. A qualifying contact re-establishes the floor and removes its eviction entry. Tests cover the trusted-party flood, restart, consent, capacity reduction and RDF round-trip. | The flood regression failed because the returning party's weaker offer was admitted immediately. |
| sst-ans.105 | A signed step-down refusal for a remembered party advertises only configurations that meet its floor and excludes the refused offer. BL-9 explains absent and evicted floors and the unbound-key rule. The conformance row cites the published same-conversation branch and the new-conversation tests. | The principal-denial and no-approval-mandate tests both failed because the signed refusal still advertised transport-email. |
| sst-ans.124 | Loading a scenario rejects `branches[].change.profileChange` and tells the author to put it on the branch. The published scenario schema carries the same restriction. The load test exercises both placements. | The misplaced patch loaded without error. |
| sst-ans.125 | The mortgage suite compares the copied shared claim entries in all three affected fixtures to `profiles/mortgage.json`, including order. | All three comparisons passed. |
| sst-ans.127 | Mortgage tests check the actual gross-pay projection and Forum's record-gap refusal. Both aggregate tests verify the recorded path and log which coverage ran. The joint holder tests reject wrong rules, wrong receivers, and malformed questions with either question policy, and exercise the optional opening without a question. | The strengthened assertions and optional-question cases passed. |

## Verification

All commands used Node 24 through `PATH=/opt/node24/bin:$PATH`. Vitest ran with
`--maxWorkers=1`.

- `pnpm exec vitest run --maxWorkers=1` passed 91 tests across `no-step-down`, `state-rdf`,
  `mortgage-suite-scenarios`, `joint`, `labels`, `fixtures-jsonld`, `conformance-matrix`, and
  `runtime-packets`. The final bounded-eviction case also passed a targeted rerun.
- The full `configuration-matrix` file passed all 43 cases in the 131-test batch that combined
  it with the other requested test files. The five focused matrix cases passed again after the
  final changes.
- The same command passed 35 additional tests across `inbound-closing`, `record-rdf`, and
  `settlement/source-admission`.
- `pnpm exec vitest run --maxWorkers=1 test/engine.test.ts -t "data contracts"` passed 5 tests.
- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` and
  `npx tsc -p tsconfig.json --noEmit` passed.
- `node scripts/export-schemas.mjs` regenerated the scenario schema.
  `node scripts/export-schemas.mjs --check` passed.
- `node scripts/check-no-trace-change.mjs` passed. Its isolated runs preserve the selected
  traces, outlines and manifest rows with 295 runs, 0 disagreements and 5 blocked paths in the
  manifest. The worktree diff confirms byte-for-byte preservation of all committed traces,
  outlines and scenario-run manifests.
- `pnpm exec biome check --diagnostic-level=error` was run on every changed file. The published
  schema's exporter owns its formatting. Biome's default formatter also diagnoses the schema
  before this change. The schema passed Biome with `--formatter-enabled=false` and passed the
  exact exporter check. Biome does not process Markdown under the current configuration.

## Environmental limits

The optional `sparq-aggregate/1` adapter was unavailable. The two mortgage aggregate paths
verified their recorded trace bytes and outlines and logged the missing adapter.

A direct bind to `127.0.0.1` returned `EPERM`. The blocked socket coverage is
`test/direct-http.test.ts`'s real-loopback mortgage outline case and
`test/direct-http-sockets.test.ts`'s guarded send, 307 response, three retry cases, oversize
response, four framing and read-deadline cases, and idle-socket shutdown.

## Proposed beads

- Extend misplaced `profileChange` validation to configuration matrix `change` and `world`
  patches and cover both placements.
- Record the effective profile digest in future trace publications and add published paths for
  BL-9 eviction and approval and for a deposit opening with a missing or misaddressed question.
- Evaluate a bound on eviction frequency or a bounded membership structure with longer
  retention. The current list forgets its oldest entries when enough newer evictions occur.

## Review fixes (60-18-b)

| Finding | Fix and regression coverage | Before the fix |
| --- | --- | --- |
| L-2 | A signed `refuse` or `unsupported` closes the conversation when the original `accepted` list is explicitly empty. A non-empty list of entirely unknown IDs still causes rejection for those two notice kinds. `indeterminate` notices keep their outcome signal while unknown IDs are filtered. The P4/P5 cases in `test/no-step-down.test.ts` deliver a floor-filtered refusal between two runtimes and verify closure and the handler call. Separate signed cases exercise empty `refuse` and `unsupported` and unknown-only `indeterminate`. | All four new cases failed at receipt. The responder already generated the empty refusal in the two-runtime case. |
| L-3 | The memory-capacity check runs before creating a step-down hold. The P7 regression verifies `capacity`, an empty approval queue, no principal prompt, no consumed approval and no invocation. | The regression failed because the runtime returned `pending-approval`. |
| L-4 | Startup seeds missing eviction state from retained ledger records through the snapshot's saved head when present. A bounded `Map` keeps the newest distinct parties, excludes parties with active memory entries and provides direct membership checks. The tests cover an older ledger, a duplicate party, an uncommitted record, an initialized empty list, and lookup after a live eviction. | The legacy recovery regression failed because the eviction list was missing. The initialized empty list case passed and guards against refilling a list on later starts. |

L-1 (retaining the former floor after eviction) and the remaining L-4 per-window eviction
cap are deferred for tracker beads.

All Vitest runs used `--maxWorkers=1` on Node 24. The seven-file batch passed 119 tests
across `no-step-down`, `state-rdf`, `state-file-format`, `labels`, `fixtures-jsonld`,
`conformance-matrix` and `runtime-packets`. The `engine` data-contract filter passed 5 tests.
The focused `configuration-matrix` run passed both signed refusal cases.

The compile and typecheck passed, as did `node scripts/check-no-trace-change.mjs` and
`node scripts/export-schemas.mjs --check`. Both isolated trace runs reported 295 manifest
runs, 0 disagreements and 5 blocked paths. The tracked traces, outlines and manifests match
HEAD byte for byte. Biome passed for the changed TypeScript and JSON files. Markdown falls
outside the configured Biome file patterns.
