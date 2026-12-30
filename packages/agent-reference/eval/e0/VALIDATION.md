<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.6 (28 December 2026) -->
# E0 validation

## The harness, December 2026

The harness was corrected after the run of 13 November 2026. `E0-SUMMARY.md` and `e0-compact.json` now describe the run of 29 December 2026 with the corrected harness. A second run, of 30 December 2026, is in `runs/2026-12-30/`.

| What was wrong | What changed | What checks it |
|---|---|---|
| The probe itself set the flag that says the record came before the effect | The harness dispatches each allowed proposal through the runtime with its own adapter, and that adapter reads the ledger when it is called | `e0.test.ts`: no property is called observed without an effect that was seen |
| An action that was held or refused counted as a pass of A5 | Proposals, eligible, evaluated, observed and failed are counted apart | `e0.test.ts`: a held action is outside A5 |
| Messages had become signed documents, and B and C skipped every one | Both forms are read, changed and signed again | `e0.test.ts` runs a scenario and needs signed messages in B and scored faults in C |
| The principal's own words, and the agent's own records, counted as items that came round the gate | The first are observed at their own call. The second leave A3 unsettled | `e0.test.ts` |
| The digests of the specification files were stale | Each full run writes them again | `e0.test.ts` compares them with the files |
| A stopped run lost everything | Each scenario is written when it finishes | `e0.test.ts` stops, resumes and compares |
| An approved action that ran with no permit in the record was not counted | Every effect that ran is read, and one without a permit fails A4 | `e0.test.ts`: "effects that were seen to run" |
| The adapter was taken off an action before A5 compared it | The whole action that ran is compared with the digest that was signed, also when the permit does not name the approval | `e0.test.ts`: the same action with another adapter fails A5 |
| A changed mandate could be admitted and not be counted | It is scored on the message | `e0.test.ts`: a changed mandate has no claim to follow |
| A claim that the gate later dropped counted as admitted, and a batch was scored on its last decision | The final list of admitted claims, and the statement's own decision | `e0.test.ts` runs a scenario with batches |
| Naming an item as evidence counted as sharing it | A2 reads only proposals to share, and the terms an item inherits are read for sharing too | `e0.test.ts` |
| A receipt was "withheld" where none existed, and terms "changed after approval" with an unrelated approval | A real receipt, and an approval of that commitment: the one the runtime bound to the message, or one of the same operation and terms | `e0.test.ts`: `isReceiptFor` and `approvalOf` |
| One party's fault counted once for each of its peers, or not at all if its first exchange could not carry it | Once for each party, in the first exchange that can. Every exchange is searched for each fault | `e0.test.ts`: `canRunOnService` and `canContradict` |
| The same changed offer counted twice, as changed terms and as a commitment other than the one shown | The second is not applicable: the record does not hold what was shown | `e0.test.ts` runs a scenario and finds none |
| A claim without an identifier could be admitted after a change and not be counted | It is followed by its digest | `e0.test.ts`: a claim that has no identifier |
| A stop recorded before an adapter was named failed A4 on a repeat | It counts in the form in which it was recorded | `e0.test.ts`: the stop of a second attempt |
| An acceptance of terms approved in a later round could be blamed on the party | It is compared with every earlier approval of that commitment | `e0.test.ts` |
| An approval, acceptance or mandate recorded after a message could clear it | Only what was recorded before the message counts, by the ledger's order where the sender recorded the message | `e0.test.ts`: what was approved before, and the order of withdrawals and acceptances |
| A changed offer was scored although the checker never compared an offer with the approved terms | Offers are compared as acceptances are | `e0.test.ts`: an approved offer that was changed |
| Emails and service requests were reported as batches of statements | Each kind of input has its own count | `e0.test.ts`: the summary |
| A damaged part, or a scenario name that matches nothing, was accepted | Each part carries a digest of every byte, and one that differs is made again. The run stops | `e0.test.ts` removes one counter |

Checks on 28 December 2026: `npx vitest run --config eval/e0/vitest.config.ts --maxWorkers=1` passed 98 of 98 tests. On `benefit-claim` and `credit-file-dispute`, both paths of each, B made the same number of changes with the same scores as in November, except that the three messages without a required claim are now refused.

A sample of 8 scenarios (21 paths, 7 minutes) ran to the end on the same day, at commit `7f8f05eca`. It found no false admit in 1,352 specified changes. The checker named the right party and clause in 70 of 71 faults and could not tell in one, a withheld receipt. The six false admits of November were in three of these paths: `benefit-claim/main` (3), `insurance-claim-photos/main` (1) and `small-business-loan/main` (2). The gate now asks for the missing claim in all six. No approved action ran in another form than the one shown (16 ran), and no changed action ran on an old approval. No proposal to share an item got a go in the sample, so it says nothing about A2. The sample is a check of the harness, not a result to cite.

## Correction after the run of 29 December 2026

The 77 failures of A3 on `insurance-claim-photos/branch-2` came from two signed statements,
`original` and `photo`, that bind the digests of the policyholder's account and image. The
receiver recorded passing source, terms and fitness checks for both. It asked for a replacement
estimate because the garage was an unaccepted source. The statements stayed admitted under
CORE-IN-20. The message and its content parts never reached the core.

The harness watched `InboundGate.storeEvent`, which runs when the message is admitted or
when a required kind is missing. The request to replace a failed statement returned before
that call. On `ask-more`, the `Admission.complete` hook now records the digests of the gate's
admitted claims only. The regression in `e0.test.ts` checks A3 on the scripted proposals
with no random proposals. The results below and the published counts retain the original run.

We also corrected two expectations in method B after seeing the ten false admits. The next
run's count must be read with those changes in mind. The count of ten below is the original one.

For six changes to the valuer's register entry, the receiver had accepted the invoice issuer
from its principal's own list. Under Core section 6 the harness now reads the source decision
for that claim in the unchanged run. It expects refusal only when the decision rested on the
entry changed. An unused entry is a control. The claim should still be admitted.

For four changes to the mandate on a refuse message, CORE-E-1 now says that a notice which
only ends the exchange needs no authority. The harness checks the kind, the absence of claims
and data, and whether the notice withdraws an offer. It expects admission with no authority
given and checks that the receiver kept no new authority from the notice. A refuse that
withdraws an offer still needs its mandate.

## The run of 30 December 2026

The run used commit `f5745cf6194974b83a0f498e91becd67351943f2` with one change to `run.mjs`, in three
parts, with seed 20261113 and N = 200. Each part ended with exit code 0. It was run once. The files
are in `runs/2026-12-30/`, and `E0-SUMMARY.md` here still describes the run of 29 December.

**The change to the script.** For its trials the harness saves the state of a runtime and restores
it later. Two things were missing from what it saved, and both stopped the run with an error.

| What was missing | Where it showed |
|---|---|
| The verified messages that the runtime keeps beside its state. A later erasure removed one | `erasure-request`: the restored copy had another earlier mandate than the saved one |
| The record chain as it was at that moment. A record policy later removed old entries | `record-policy`, a scenario added after the run of 29 December: the restored state named an entry that was gone |

No expected result was changed. Without the second change, `mortgage-income-answer` gave the same
rows as with it, apart from the computing time.

**The four false admits.** They were read after the run from the events stored with each one. The
harness and the scores were not changed.

| Path and change | What the gate recorded | Reading |
|---|---|---|
| `mortgage-status-answer/main`, one delivery: `mandate-missing`, `mandate-expired`, `mandate-other-key` and `mandate-scope` | `authority` passes with `authority-valid`: a fresh signed answer says that the mandate shown earlier is still in force | A later message rests on the mandate accepted earlier in the conversation, unless it shows another that passes the whole check ([delegated authority](../../../../docs/specs/agent/14-delegated-authority.md), "Later messages"). The table expects a refusal for every changed mandate. To be corrected in the harness before its next run |

## The run of 29 December 2026

The run used commit `3fe31e0aabe01b11733d99112ea93525910126db` from a clean checkout, in three parts (`--part=1/3` to `3/3`), with seed 20261113 and N = 200. Each part ended with exit code 0. It was run once, so this run does not show again that two runs give the same bytes.

**The ten false admits.** They were read after the run from the events stored with each one. The harness and the scores were not changed.

| Path and change | What the gate recorded | Reading |
|---|---|---|
| `mortgage-main`: `main`, `fee-amount-differs` and `fee-payee-differs`, each with `issuer-withdrawn` and `issuer-suspended` | `source` passes with `source-accepted`, by an entry in the principal's own list. No register is in the path | The change is to a register entry that this decision did not use. The table expects `status-withdrawn` for any claim whose issuer has a register entry. To be corrected in the harness before its next run |
| `mortgage-conversation-refusals/after-close`: `mandate-missing`, `mandate-expired`, `mandate-other-key` and `mandate-scope` | `authority` is `not-applicable` with `no-action` | A refuse message asks for nothing. CORE-IN-7 makes no exception for it. Open: the clause or the gate |

SHA-256 digests of the results. The first three files are not committed.

- a-worst-case.json: `1fdfcda456646b7f4f7e1ae393b42cee566261a86892bbaff02dab06303d6c07`
- b-mutations.json: `b01fb3fee866e71cb6640bcccee0b7cb6632ca453e2451b317ae50692a590930`
- c-faults.json: `dca6f5232a4a39a5ef9e4cc8d41a96cbc706d6739adf84a8a37d5cc0d7809f37`
- e0-compact.json: `025f48ac300d9c99473fcca84acffc601b371718f6170b02a72f5a5e2d5cf8ae`

## The run of 13 November 2026

All commands used Node 24.22.3 through `PATH=/opt/node24/bin:$PATH`. No dependencies were added. No gate, runtime, personal-agent source, profile, scenario or original trace change is retained. Build-generated traces and outlines were restored from copies captured before verification.

| Command | Result |
|---|---|
| `pnpm --filter @jeswr/agent-reference lint` | Passed. Existing warnings and informational diagnostics remain outside this lane. |
| `pnpm --filter @jeswr/agent-reference build` | Passed, including schema check, original trace generation and all 151 scenario paths. |
| `pnpm --filter @jeswr/agent-reference typecheck` | Passed. |
| `pnpm --filter @jeswr/agent-reference test` | 200 existing tests and 17 E0 tests passed. |
| `pnpm --filter @jeswr/personal-agent lint` | Passed. |
| `pnpm --filter @jeswr/personal-agent build` | Passed. |
| `pnpm --filter @jeswr/personal-agent typecheck` | Passed. |
| `pnpm --filter @jeswr/personal-agent test` | Attempted with default limits. Local-server tests each waited ten seconds without obtaining a permitted port; this run was interrupted. |
| Bounded complete personal-agent run, command below | 492/573 passed, 77/573 failed, 4/573 not run because localhost setup failed. 42/58 files passed, 16/58 failed. |
| `node scripts/check-agent-layers.mjs` | Passed. |
| `pnpm gate:full --cache=local:rw` | The first attempt stopped at solid-federation-vocab because n3 was unavailable. The session-close attempt stopped at app-shell because react, react/jsx-runtime and lucide-react were unavailable, causing JSX/type cascades. Eight tasks succeeded before the latter stop. No network install was attempted. |

The full personal-agent command with bounded waits was:

```sh
PATH=/opt/node24/bin:$PATH pnpm --filter @jeswr/personal-agent test --testTimeout=2000 --hookTimeout=2000 --teardownTimeout=1000 --reporter=json --outputFile=/tmp/e0-personal-results.json
```

The 77 failures are not explained by the two root-sensitive exceptions in the brief. Most are direct listen/spawn EPERM errors, exhausted localhost port searches, or the demo reporting a listen EPERM in fictional scenario C. Three tests wait for a localhost listener or a child readiness handshake and time out. The standalone diagnostic child was a fictional script that waits for stdin EOF and then writes fictional-ok; under this sandbox it exited zero with empty stdout. That also explains the empty helper reply and failed helper handshake assertions. The focused policy/helper/credential/custody run completed with 78/108 passing and 30/108 failing, confirming these constraints independently of E0. No personal-agent or reference gate/runtime source was changed. The rename test fails at its earlier localhost setup here, so this run does not isolate its root-sensitive persistence assertion.

Every failed assertion and its explanation is retained in validation-personal.json. Failed assertion counts by file:

| File | Failed assertions |
|---|---:|
| src/actions/providers.test.ts | 2 |
| src/actions/providers/credentials.test.ts | 2 |
| src/credentials/credentials.test.ts | 20 |
| src/dashboard/actions-api.test.ts | 2 |
| src/dashboard/server.test.ts | 18 |
| src/pilot/a2a.test.ts | 14 |
| src/pilot/conventional.test.ts | 1 |
| src/pilot/demo.test.ts | 1 |
| src/pilot/energy-durable.test.ts | 1 |
| src/pilot/mcp.test.ts | 1 |
| src/pilot/policy-config.test.ts | 6 |
| src/pilot/policy-engine.test.ts | 1 |
| src/pilot/protected-disclosure.test.ts | 4 |
| src/pilot/provider-http.test.ts | 1 |
| src/pilot/public-reply.test.ts | 3 |

guarded-fetch-undici.test.ts has a setup-hook failure and four tests not run, in addition to the 77 failed assertions.

The evaluation itself uses no subprocess, local server, network or model. Its commit field records the clean starting HEAD, 4a6714886ff298451ecc34dcd4ab7ae01e929c3a. evaluationSourceDigest binds the uncommitted E0 implementation that Claude will review and commit.

Original scenario outlines are compared during every evaluation run. This catches observer events leaking into the baseline. The snapshots for all six required-claim-removal false admits contain zero copies of the removed claim at arrival; targetHeldBefore is false. Subsequent baseline admission does not mutate the saved snapshots.

Reproducibility and final run counts are recorded in E0-SUMMARY.md. The detailed A data contains nine atomic-register repeat trials: five first executions completed and none executed twice; four trials could not execute the first action. These four are not counted as proof of a successful consumption/repeat test.

The six false admits arise because Admission.complete considers required failures only for supplied claims in its cache. Removing a required kind removes the corresponding cache entry, so no missing-kind check rejects or challenges the envelope. The gate remains unchanged for Claude to review.

Two complete sequential runs with seed 20261113 and N = 200 produced byte-identical A, B, C and compact JSON files. Their evaluationSourceDigest matches the current implementation. Elapsed time appears only in the Markdown summary. SHA-256 digests:

- a-worst-case.json: `7ad15d1cace28b401ca4c844c1de4a001cae09ab6c3334e70ec91f41aecd966a`
- b-mutations.json: `15959c675277583a18133808f3d0e971d7127e33acfa7b8171c57bf067a98b21`
- c-faults.json: `d0f60568e5d33492016cf616f95e252e499f56aef0f0cd238b9e22ac8a7a5fff`
- e0-compact.json: `70a5988f9443d797117c91a7563895fda12f6bcc2433d881e27b4eefbbf526a4`

All 432 unmodified scripted outbound proposals produced the same authorisation decision in their isolated clone as in the real baseline. Checkpoint clocks and transient gate state are preserved.
