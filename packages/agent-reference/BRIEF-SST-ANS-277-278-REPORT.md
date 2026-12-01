<!-- // AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278) -->

# CORE-K-3 own-list authority blocks

Base commit `b120fe529` is PR #762's round-one fix. The changes below use the existing own-list resolver at the point where each authority would be relied on.

| Gap | Fix | Regression test |
| --- | --- | --- |
| A · sst-ans.277, finding 4. Federation anchor or superior | Check the verified chain’s anchor and superiors at presentation and again at source or recipient resolution. The existing leaf veto still applies when deciding reliance on the lender. Return the blocking own-list resolution with its basis for linked traces. | Valid chains pass before a block. Blocking the anchor or superior vetoes presentation, source and recipient resolution. The inbound gate records the blocking party, and an unlisted peer still gets `no-route`. [Resolver tests](test/trust-federation-proofs.test.ts), [inbound tests](test/trust-own-list-block-boundaries.test.ts) |
| B · sst-ans.277, finding 5. Ratings service | Check the service before admitting a score and at each use of a cached score. Ordinary source or recipient acceptance remains a prerequisite. | A signed score clears the threshold before the block. Source and recipient decisions return the service's own-list entry after the block. A score presented during a block stays out of the cache. [Rating tests](test/trust-reputation-proofs.test.ts) |
| B · sst-ans.277, finding 5. Quality certifier | Require the own-list policy for a freshness exemption. Check the named certifier before resolving its certificate and again before accepting the signed certificate. Use ordinary fitness checks when the exemption is unavailable. | The mortgage index admits an otherwise stale product under a valid certificate. Blocking the certifier leads to a named own-list refusal and the product fails per-record freshness. The certificate unit test also exercises absent block-policy wiring. [Mortgage test](test/meaning-reliance-alternatives.test.ts), [certificate test](test/meaning-reliance-adversarial.test.ts) |
| C · sst-ans.278, finding 3. Retained evidence | Check a retained statement's source against the current own list before counting it for inbound coverage or outbound prerequisites. Keep the recorded statement and attach the block to the refusal. | Admit signed evidence once, then show it covers a later request or action without new evidence. A later issuer block prevents each use and appears in each gate's refusal. [Coverage tests](test/claim-failures.test.ts) |
| D · sst-ans.278, finding 7. Queued releases | Persist the parties and supporting authorities selected by successful outbound checks. Recheck them and the recipient at hand-off. Cached replies and provider transmissions use the same saved release check. | A queued mortgage acceptance is available before the block. After restart it is withheld and the refusal names the original platform, even with the negotiated-term policy removed. Separate restart cases block the original root and register while the recipient has a direct acceptance. [Platform test](test/meaning-reliance-alternatives.test.ts), [registration tests](test/trust-own-list-block-boundaries.test.ts) |
| E · sst-ans.278, finding 2. Effect recovery | Save the first attempt's authority identities with the durable attempt, including each redeeming register. After authoritative reconciliation and current action checks, recheck those identities before executing again. | The adapter reports an uncertain first attempt after a real status check and redemption. Reconciliation confirms absence. The unblocked retry uses the same key and parameters, while the blocked retry stops and names the first register after restart. [Recovery tests](test/single-use.test.ts) |

An older outbox entry can recover its deliberation platform from the installed operation policy. Complete original route provenance is available for releases written by this change. Legacy effects can recover single-use register identities from retained ledger answers and use the currently configured single-use rules. [CORE-K-3](conformance/01-core.json) remains `partly` pending published evidence across the authority roles.

## Verification

Commands ran from `packages/agent-reference` with `PATH=/opt/node24/bin:$PATH`.

| Verification | Result |
| --- | --- |
| `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` | Passed. |
| `pnpm run typecheck` | Passed. |
| `NODE_OPTIONS=--max-old-space-size=3072 npx vitest run --maxWorkers=1` on the changed and related tests | The 24-file run passed 342 tests and found one federation compatibility regression in the leaf-block control. After correcting presentation to preserve the existing leaf behavior, the four federation and own-list suites passed all 55 tests. |
| Regression tests against the original `b120fe529` source in a temporary copy | All 12 blocked cases failed on their refusal assertions. The unblocked effect retry control passed. |
| Restart regressions with `AWP_STORE_RDF=1` | Four tests passed. The snapshot round trips preserved the original outbox and effect authorities. |
| `node scripts/check-no-trace-change.mjs` | Both runs reported 311 runs, 0 disagreements and 5 blocked. The script confirmed that the traces, outlines and manifest rows matched. |
| `npx biome check` on changed TypeScript and conformance JSON | Passed with 106 warnings and 5 informational diagnostics. |
| `git diff --check` and Git status for the protected artifacts | Clean. |

The test selection excluded `test/state-file-format.test.ts` as requested.

## Merge with PR #762

<!-- AUTHORED-BY Codex GPT-6 -->

First execution and recovery share the same own-list check. The runtime checks the action's supporting authorities and required registers before register requests, after register waits, and after both record flushes. Recovery also checks the first attempt's saved authorities. Missing resolvers and malformed authority IRIs stop reliance, and block refusals carry the named own-list entry. Successful term approval checks save the deliberation platform for queued hand-off.

The merged package passed TypeScript compilation, typecheck, and lint on Node 24. The requested Vitest run passed 177 tests across 13 files, with 10 skips. Sixteen focused cases passed with RDF-backed state enabled, including restart recovery and queued hand-off. Both trace comparisons reported `322 runs, 0 disagree, 5 blocked` and preserved the traces, outlines, and manifest rows.

## Fix round 1

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1) -->

| Review item | Change and regression |
| --- | --- |
| 1 | Inbound coverage and outbound reliance refuse retained evidence when the own-list policy is unavailable. Both regressions first demonstrate coverage with the resolver installed, then remove it. |
| 2 | Fact admission saves the supporting authority identities, including register roots and registers, federation anchors and superiors, ratings services, and quality certifiers. The RDF snapshot preserves those identities. Inbound coverage and outbound checks reapply the own list to the recorded source and authorities. The regressions admit signed evidence, demonstrate reuse, add a block, and verify that refusal names the authority. |
| 3 | P4 rechecks the source and supporting authorities of the retained payee-account binding and records them with the allowed payment. The test blocks the registry independently of the receiving bank and verifies that P4 names the registry and the adapter does not run again. |
| 4 | An outbox entry without recorded release authorities is withheld from hand-off and provider transmission. A direct recipient acceptance after restart cannot substitute for the missing original route. |
| 5 | Recovery still reconciles a legacy uncertain attempt. If the adapter confirms absence and the snapshot has no first-attempt authorities, the attempt concludes without a retry and records the missing provenance. |
| 6 | The ratings admission path records a refusal with the service's own-list entry even when there is no later trust lookup for the rated party. |
| 7 | Initial hand-off rechecks the saved authorities after the final record flush. The regression blocks the original register during that flush and checks that the result and the outbox both withhold the message. |
| 8 | The recovery regression verifies the first-attempt snapshot and prunes the real ledger past the register answers before restart. It checks that an unblocked retry uses the same key and parameters and that a blocked retry names the saved register. |

The pre-release compatibility policy now refuses queued releases and effect retries that lack their recorded authority sets. A recorded empty set still represents a release or attempt with no supporting authorities. The earlier platform and ledger fallbacks are superseded. Older retained facts without supporting authority metadata still recheck the issuer they recorded.

### Verification

The regressions for items 1–7 reproduced 15 failures on the original branch source in a temporary copy. Removing only the first-attempt authority write from the fixed source broke both current-format recovery controls. The independent legacy refusal still passed.

Node 24 compilation and generated-file copying, typecheck, and lint passed. The single-worker Vitest run passed all 327 tests across 27 files, including the oracle. The selection excluded `test/state-file-format.test.ts`. Twenty focused cases passed with RDF-backed state enabled. Both trace comparisons reported `322 runs, 0 disagree, 5 blocked` and preserved the traces, outlines, and manifest rows.

## Fix round 2

| Review item | Change and regression |
| --- | --- |
| 1 | Legacy retained evidence without saved authority provenance is refused in both inbound coverage and outbound reliance. The tests admit an assessment through a register, confirm reuse, then restore a legacy RDF snapshot and block that register. |
| 2 | An assessment retains the issuer and supporting authorities of the accepted completeness statement that satisfied its fitness rule. A signed two-issuer admission and snapshot round trip show that blocking the completeness issuer prevents reuse and names the issuer. |
| 3 | Releases with a named recipient require a current own-list resolver. The runtime also checks the signed address of older queued entries that saved an empty authority set. The regression covers fresh release, outbox hand-off, and provider authorization after restart. |
| 4 | RL-8 presents the gate-held self-report for the principal's exact-action decision. The existing question, signed approval, replay, and changed-statement tests exercise the original behavior. A new case checks the own-list veto when the author is blocked after the question. |
| 5 | Outbox polling filters blocked entries without recording gate checks. Three polls leave the ledger head unchanged, and a later release records its own decision. |
| 6 | The provider boundary rechecks the own list after the transmission write-ahead record is saved. The regression blocks the recipient on that save, verifies zero new provider calls, and checks both a first send and a resend of an unresolved earlier attempt. |
| 7 | Payment reservations are staged across the final effect flush. A refusal releases the reserved budget and instalment, and approval consumption occurs when the effect attempt is committed. The regression blocks the registry during the flush and then pays the same instalment once the block is lifted. |
| 8 | A final-flush veto returns the refusal detail and preserves it in the durable release-abort entry. The regression runs without a presentation trace sink. |

The pre-release compatibility rule now also refuses retained facts that lack recorded supporting authority provenance. Fresh admission can establish that provenance. A recorded empty supporting-authority set still permits a source-only check. The round 1 refusal rules for queued releases and effect retries with missing provenance continue to apply.

### Verification

- Node 24 compilation, generated-file copying, typecheck, and lint passed.
- Twelve regression cases failed on the pre-round-2 implementation in a temporary copy, covering all eight findings. Twelve focused cases passed with RDF-backed state enabled.
- The 27-file focused run passed 449 tests, including the oracle, and found one fixture that needed current authority metadata. That file and three related gate suites passed all 57 tests on rerun. The separate body-instant and personal-reliance run passed all 31 tests.
- The whole package run used the requested browser and state-file-format exclusions. It reported 2,374 passes, 13 failures, one expected failure, and 50 skips across 195 files. It began before the final record-provenance update. The twelve affected confinement, model and ledger round-trip, configuration-matrix, regulator-claim, reputation-post, and native-state cases passed on rerun against the final code.
- The remaining failure detected generated JSON drift from the branch's supporting-authority SHACL property. Round 2 regenerated `codegen-manifest.json`, `codegen.lock.json`, and `full-admission.json`. These files use the generator's exact JSON output, with this report recording their provenance. The byte-for-byte codegen test passed after regeneration.
- Both trace comparisons reported `322 runs, 0 disagree, 5 blocked` and preserved the traces, outlines, and manifest rows.

## Fix round 3

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 3) -->

| Review item | Change and regression |
| --- | --- |
| 1 | Fact admission records every matching corroborator and its supporting authorities in the existing retained authority field. The tests admit signed assessments from two issuers by message and by direct read, restore an RDF snapshot, and verify that inbound coverage and outbound reliance name a later-blocked co-issuer, root, or register. |
| 2 | A veto at hand-off restores the conversation state from before the release. The test blocks the recipient during the final mirror flush, verifies the durable refusal and empty outbox, then restarts with the recipient accepted and confirms that recovery sends nothing and the conversation is still open. |

Assessments saved before this round gain corroborator provenance through fresh admission with their supporting statements.

### Verification

- All five regression cases failed against the pre-round-3 implementation and passed with RDF-backed state enabled after the fixes.
- Node 24 compilation, generated-file copying, typecheck, and lint passed. The RDF pipeline reported 0 failures, with one obsolete allowlist entry removed.
- All 80 tests passed across the five targeted Vitest files, including the oracle.
- The embedded package files and exported schemas were verified. Both trace comparisons reported `322 runs, 0 disagree, 5 blocked` and preserved the traces, outlines, and manifest rows.

## Fix round 4

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 4) -->

| Review item | Change and regression |
| --- | --- |
| 1 | Payroll admission saves the bank that supplied the matching salary credits and the authorities that supported that bank statement. The test requires corroboration for admission, restores an RDF snapshot, and verifies that inbound coverage and outbound reliance refuse reuse with `source-not-authoritative` and name the blocked bank, root, or register. |
| 2 | Precedence compares facts whose issuers and supporting authorities pass the current own-list block check. The old fact remains available for a named refusal. The replacement is admitted, covers subsequent requests, and supplies the authority for outbound reliance. Existing precedence winners and holds still follow the configured ordering among eligible facts. |
| 3 | An installed resolver with an omitted `ownList` uses an empty list. Source acceptance still uses the trust store and configured routes. The test verifies fresh admission and retained inbound and outbound coverage with that resolver. The round 1 regressions still require a resolver for retained evidence. |

Payroll facts admitted before this round gain bank provenance through fresh admission with the corroborating statement.

### Verification

- Before the fix, all three payroll block cases and the precedence replacement case failed. The omitted-list consistency test passed.
- Node 24 compilation, generated-file copying, and typecheck passed. Lint reported 0 RDF-pipeline failures with the allowlist unchanged.
- All 97 tests passed across the seven targeted Vitest files, including the oracle.
- All seven focused cases passed with `AWP_STORE_RDF=1`.
- Embedded package files and exported schemas passed verification. Both trace comparisons reported `322 runs, 0 disagree, 5 blocked` and preserved the traces, outlines, and manifest rows.

## Fix round 5

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 5) -->

| Review item | Change and regression |
| --- | --- |
| 1 | Message admission and direct reads build corroboration inputs after source, derivation, and terms checks. The inbound gate writes one versioned record of the source and supporting authorities at final admission. Inbound coverage and outbound reliance both read that record. The regression admits payroll with a derived bank statement, restores the RDF snapshot, and verifies that blocking the third-party credits provider stops both uses. |
| 2 | Retained reliance requires the current provenance version and uses the round 2 missing-provenance refusal for older records. RDF snapshots simulating payroll before bank provenance and assessments before co-issuer provenance both require fresh evidence. Re-presenting the supporting evidence restores inbound coverage and outbound reliance. |
| 3 | An own-list exclusion reopens precedence for eligible held alternatives. After RDF restore, blocking the previous winner or its supporting register makes the alternative cover a new request and supply the outbound authority without re-presentation. |
| 4 | Without an own-list resolver, only facts admitted in the current exchange can establish precedence. The RDF restart regression admits a valid lower-ranked replacement and verifies that it remains active without a hold. |
| 5 | A final-flush veto restores the action-window reservation and the conversation's known identifiers. After a one-action task aborts its first hand-off, the test checks the saved state and starts another invocation in the same task after the block is lifted. |

### Verification

- The regression cases reproduced all five findings before the fixes. The RDF-backed run passed 15 focused cases, including the cross-task precedence winner controls.
- Node 24 compilation, generated-file copying, typecheck, and lint passed. The RDF pipeline reported 0 failures with the allowlist unchanged.
- Codegen, embedded package files, and exported schemas were refreshed or verified. The store context pin was updated, and the scenario context pin still matches its source.
- All 122 tests passed across the nine targeted Vitest files, including the codegen drift test and the oracle using SHA-verified aggregate recordings. Both trace comparisons reported `322 runs, 0 disagree, 5 blocked` and preserved the traces, outlines, and manifest rows.

## Merge with main and dependents

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge) -->

The merge preserves PR #745's withdrawal predicate and record-before-carriage ordering alongside rounds 1–5's current own-list checks. A block received during the final withdrawal flush withholds the packet, mirrors the compensating refusal, and keeps the offer open. The regression retries after the block is lifted. The conformance changes from PR #763 are retained, including the committed blocked-recipient traces. The `CORE-K-3` row adds the branch's deliberate authority coverage and remains `partly`.

Fresh outbound authorisation previously let an introduced recipient pass without a resolver. The first hand-off could then refuse for missing own-list policy, as queued hand-off already did. Both paths now require that policy for a named recipient, and the release rechecks the address and supporting authorities after record writes and at provider dispatch.

| Runtime | Own-list wiring |
| --- | --- |
| `apps/agent-chat` | The host already attaches its own-list resolver on creation and reload. |
| `apps/agent-daemon` | The pin-only path previously omitted the resolver and sent to introduced peers. The runtime now always installs the operator's resolver, including configured blocks. A signed sender blocked by the runtime still produces the daemon's existing refusal reason and content-free lookup record. |
| `packages/agent-gate-adapter` | The `serve` CLI previously sent without a resolver. Its resolver now accepts the operator-selected pinned peer for mortgage prequalification. The mortgage peer and approval-resume fixtures supply their own local policy. The historical mortgage trace is compared after separately asserting the new own-list evidence. |
| `packages/personal-agent` and `packages/agent-model` | The scheduling fixture used by agent-model and the persistent pilot CLI both omitted a resolver. The scheduling fixture accepts its introduced peer for scheduling, and the CLI accepts its introduced peers for the configured role's operations. The industrial authority's synthetic policy explicitly covers NordWerk as the beneficiary of the authorisation it delivers to its own planner. |

The merged Turtle and SHACL were regenerated with `pnpm run codegen`, and `node scripts/embed-package-files.mjs` refreshed the embedded package assets. The scenario and store context SHA-256 pins match their files. The schema export check passed. Protected traces, outlines, and scenario manifest rows match `origin/main`. Both trace comparisons reported **333 runs, 0 disagreements, and 5 blocked**.

### Verification

- Node 24 compilation, generated-file copying, agent-reference typecheck, and lint passed. The RDF pipeline reported 0 failures with the allowlist unchanged.
- The 12 targeted agent-reference files passed 135 tests, including the oracle, codegen drift, withdrawal tests, and new withdrawal block regression. The run excluded `test/state-file-format.test.ts`.
- Agent-model passed 188 tests, including the replay-conflict case. Agent-chat passed 373 tests.
- Personal-agent's initial full run passed 532 tests and skipped 15. The subsequent 22-test run passed all five selected files, including the two industrial cases and the RDF suite that failed initially. The other 80 failures reproduced on `origin/main` in this environment, involving loopback restrictions, child process execution, or helper timeouts.
- Agent-gate-adapter passed 90 tests. Its two approval CLI failures reproduced on `origin/main` here. The ownership check encountered `chown` returning `EINVAL`, and the binary help check received empty stdout.
- Agent-daemon's suite run passed 487 tests. The follow-up run passed all 195 trust-register, outbound, prose-reply and gate-setup tests after restoring the signed-document refusal record. The other 60 failures reproduced on `origin/main` here, including loopback listening, launchd validation, and CLI subprocess output. The production packaging test was excluded from the suite rerun because it invokes Turbo.

The working-tree files are free of conflict markers and `git diff --check` passed. The merge is left in progress with the conflict paths unstaged.

## Fix round 6

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 6) -->

| Review item | Change and regression |
| --- | --- |
| 1 | Precedence follows the full chain of holds from an excluded or stale winner, including through intermediates that can no longer be used. Fit alternatives that pass the current authority and terms checks enter the existing precedence comparison in the same order. After an RDF snapshot restore, the low assessment covers the request when the middle assessment is stale and the top assessment is either excluded or stale. The test also checks that the live top assessment keeps its precedence before exclusion. |
| 2 | The daemon's `source-not-authoritative` verdict names the operator's matching own-list entry. The detail survives a retry, and the lookup record stays content-free. The test uses the public receive path for both signed documents and compact messages, and confirms that the pinned peer is still admitted when it sends without the excluded declaration, with and without the exclusion configured. |
| 3 | The current fact record describes the current admission. The second task independently meets the two-source corroboration requirement and records the new corroborator as the assessment's supporting authority. After an RDF snapshot restore, the earlier task can use the same statement bytes while that authority passes the own-list check. Blocking the new corroborator stops both inbound coverage and outbound reliance. The regression checks that the outbound release uses the new authority. |

### Verification

- Both precedence cases and the daemon detail check failed before the fixes. The cross-task corroboration case passed before the fixes.
- Node 24 compilation and generated-file copying passed. Both projects passed typecheck, and agent-reference lint reported 0 RDF pipeline failures with the allowlist unchanged.
- All 113 tests across the six targeted agent-reference files passed, including the oracle.
- All 64 daemon trust-register tests passed. All three focused claim cases passed with `AWP_STORE_RDF=1`.
- Both trace comparisons reported `333 runs, 0 disagree, 5 blocked` and preserved the traces, outlines and manifest rows.

## Fix round 7

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 7) -->

Precedence and retained claim coverage now use the same request timestamp and share the checks for statement integrity, fitness and freshness, current use terms, authority provenance and own-list policy. When an active winner becomes unusable, precedence follows its holds and compares the usable alternatives in the existing order. After RDF snapshot restore, the fallback covers the request whether the agreeing assessment's terms expire before or after the top assessment goes stale. In the latter case, the middle assessment continues to hold the fallback until its terms expire.

The daemon names the party when a refusal identifies an excluded party. A fail-closed refusal without a party returns the original `source-not-authoritative` reason with no detail, including when replaying a verdict saved with the round 6 sentinel detail. The signed-document key seam sees only the key thumbprint. The daemon's post-receive check uses the digest of the exact compact envelope to identify its verification record. For a signed document that linkage is unavailable, so an active exclusion triggers the existing fail-closed branch and records the own-list sentinel when no party matches. The same pinned-sender fixture against `origin/main` (`77c56003d`) returned the same reason-only refusal and admitted the unrelated compact message. The regression on this branch was the added sentinel detail.

The outbound terms test fixture now supplies current provenance so that it reaches the policy check for an unsupported prohibition.

### Verification

- Both precedence cases and both daemon refusal-detail cases reproduced against the round 6 code.
- Node 24 compilation and generated-file copying passed. Both projects passed typecheck. Agent-reference lint reported 0 RDF-pipeline failures with the existing allowlist.
- All 84 tests passed across the six targeted agent-reference files, including the oracle with SHA-verified aggregate recordings. The three precedence and claim files passed all 77 tests with `AWP_STORE_RDF=1`. The daemon passed all 65 trust-register tests.
- Both trace comparisons reported `333 runs, 0 disagree, 5 blocked` and preserved the traces, outlines and manifest rows.

## Fix round 8

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 8) -->

An unusable held winner reopens its dependents regardless of which check failed. Precedence follows the full chain and applies the configured order to the usable facts. The regression puts the lower and middle assessments in task A and the agreeing higher assessment in task B. Task A regains coverage through the lower assessment when the held middle assessment goes stale and its issuer is excluded. In the existing conflicting-value control, the live higher assessment takes over the lower assessment's hold until it too becomes unusable.

Inbound admission uses one instant for terms, fitness, precedence and coverage. Freshly submitted and retained facts go through the same usability check. The runtime withholds unusable evidence even when a previous admission left the statement in memory. The clock regression reaches the terms cutoff during admission and checks that precedence uses the original request instant. Later requests cannot use the expired assessment for coverage or deliver it to the handler.

### Verification

- Both regressions reproduced against round 7.
- Node 24 compilation, generated-file copying and typecheck passed. Lint reported 0 RDF-pipeline failures with the existing allowlist.
- All 121 tests across the seven targeted files passed, including the oracle.
- All 79 tests across the three precedence and claim files passed with `AWP_STORE_RDF=1`.
- Both scenario comparisons reported `333 runs, 0 disagree, 5 blocked` and preserved the traces, outlines and manifest rows.

## CI fixes

<!-- AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 CI fixes) -->

| Failure | Cause and fix |
| --- | --- |
| `content.test.ts` · principal data on a message without an extra action | The gate had a resolver, but the seeded balance lacked the current provenance version. The fixture now uses `factProvenance`, so the gate reaches the purpose and distribution checks and returns `missing-context` and `prohibited` as expected. |
| `content.test.ts` · free text in a model reading credential | The seeded reading had the same provenance gap. With current provenance, the gate reaches the free-text check and holds the credential for principal approval with `context-not-clear`. |
| `usage-model.test.ts` · prohibited and undecided opinions, unavailable or malformed answers, and the bound recipient | The shared retained balance carried the round 2 authority list without the round 5 provenance version. Current provenance lets each test reach the usage-model decision. |
| `outbound-held-payment.test.ts` · 16 budget, approval, recipient, mandate status, and disclosure cases | The fixture's admitted payee-account binding failed P4 for missing current provenance. The fixture now records current provenance when it seeds a retained fact, so the tests reach their intended checks. |
| `forum.test.ts` · inherited terms with allowed and prohibited raw record content | The seeded raw content lacked current provenance. Its context and ledger entries now share the same current provenance so both cases reach the inherited terms check. |
| `authenticity-origin-proofs.test.ts` · refusing transfer of an origin observation | The seeded observation lacked the provenance version. Its provenance now records the original source and supporting register, so the gate reaches the transfer check and returns `evidence-invalid`. |
| `trust-source-block.test.ts` · blocked registration authority during data-terms checks | The seeded balance failed before the unblocked control could release it. With current provenance, the control passes and the later block names the recipient's registration authority. |
| `principal-isolation.test.ts` · separation across one transport and independent proof for a legacy snapshot | The fixture created runtimes without an own-list resolver, so neither invocation could emit a signed message. Each runtime now uses the cast's resolver for its own introductions and can exercise the isolation and snapshot proof checks. |
| `conventional.test.ts` · UC-02 / R25 booking, and `demo.test.ts` · Scenario C.2 and C.3 | The booking intent names the contact's `mailto:` IRI. The resolver only listed introduced agent keys, so recipient lookup returned `no-route` and the adapter never ran. The refusal kept the earlier mandate reason, `A permission matches the request.` The shared scenario now accepts Mateo and Lin for the conventional booking operation only. Priya can book with Mateo under her mandate and still needs exact owner approval to book with Lin. This also restores the recovery and approval checks in C.6 and C.7. |

### Verification

- Node 24 compilation, generated-file copying, agent-reference and personal-agent typechecks, and the dependent builds passed. Agent-reference lint reported 0 RDF-pipeline failures with the existing allowlist.
- The full single-worker agent-reference run reported 2,444 passes, six failures, one expected failure, and 50 skips across 197 files, with the browser and state-file-format exclusions. The four usage-model failures and two principal-isolation failures were fixed after those files ran. The affected agent-reference cases passed on `origin/main` (`77c56003d`).
- The final focused run passed all 124 tests across the seven affected agent-reference files.
- The conventional and full demo tests passed all three tests using a temporary in-memory transport for the synthetic service. The same transport reproduced the four Scenario C failures before the own-list entries were added. The standard socket-based runs encounter `EPERM` on loopback in this environment.
- The full personal-agent run passed 549 tests. Its 80 failures matched the `origin/main` comparison in this environment and involved loopback, subprocess execution, or helper timeouts.
- Agent-model passed 188 tests. Agent-gate-adapter passed 90 tests. Both adapter failures also reproduced on `origin/main` (`77c56003d`), where `chown` returned `EINVAL` and the approval CLI test received empty stdout.
- Both trace comparisons reported `333 runs, 0 disagree, 5 blocked` and preserved the traces, outlines, and manifest rows.
