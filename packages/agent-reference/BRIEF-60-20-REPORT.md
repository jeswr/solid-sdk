<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-20) -->

# Brief 60-20 · Held payments

The outbound gate records the payment checks through the hold, then runs the ordinary
outbound checks. A generic refusal or request for more evidence takes precedence over
the hold. If the generic checks allow the ask, the gate emits the existing payment
decision and exact-order question once, and the runtime parks the same action and
continuation. The evidence check still runs at sealing. Errand shows all checks from
the held payment's gate run and keeps its released-payment filter.

## Tests before the fix

- The held-payment regression observed only P1–P6. The allowed control already
  had the expected checks, and the held decision, question and parked plan already
  matched the assertions.
- The 600 GBP payment with missing required payee clearance returned
  `approval-required`. The test expected `deny / evidence-missing`, which the
  500 GBP control already returned at the fitness check.
- Errand's over-limit jacket trace had only P1–P6. The Activity test now compares
  every held check's sequence, name, verdict, reason and caption with the trace.

## Trace review

The committed trace scan used outbound `decision` events scoped to `pay` with
outcome `ask-principal`, the trace representation of a payment whose action decision
is `approval-required`. Each selected scenario and configuration used the following
command.

```sh
node scripts/run-scenarios.mjs --scenario=<id> --configuration=<cfg> --record-outlines --no-linked
```

The staging runs use the generator's configuration-level selection. The worktree
receives only the affected trace and outline pairs. These are plain traces as
requested by `--no-linked`. The existing linked tables stay available to the
untouched traces that reference them.

All 40 scenario-configuration runs completed without a SPARQ archive. The 61
published outlines passed an event-by-event comparison. Removing the five inserted
checks from each regenerated outline reproduced the original outline exactly.
The invoice and shopping over-limit traces reach their payment hold at P5. The
mortgage traces reach it at P6.
The staged AP2 and ACP runs minted new test credentials. The four published AP2
and ACP traces retain their original signed protocol payloads with the regenerated
check events and shifted sequence numbers. The accountability traces include the
downstream ledger digest, signature and sequence changes from their regenerated runs.

The index uses the file-key order from `origin/main` at the branch base after #720.
The manifest still lists 295 runs, zero disagreements and five blocked paths.
The two over-limit catalogue rows now attribute their hold to `limits-approval`,
the latest check with the same reason.

| Added check in order | Verdict | Reason |
| --- | --- | --- |
| `mandate` | `pass` | `within-mandate` |
| `recipient` | `pass` | `recipient-established` |
| `disclosure` | `not-applicable` | `no-personal-data` |
| `data-terms` | `not-applicable` | `no-personal-data` |
| `limits-approval` | `ask-principal` | Per trace below |

| Trace under `traces/` | Sequences of the five added checks | `limits-approval` reason |
| --- | --- | --- |
| `mortgage-main--a2a-text-part-instruction--transport-a2a.json` | 474–478 | `approval-required` |
| `mortgage-main--accountability-pod-mirror.json` | 472–476 | `approval-required` |
| `mortgage-main--accountability-regulator-claim.json` | 528–532 | `approval-required` |
| `mortgage-main--accountability-reputation-post.json` | 528–532 | `approval-required` |
| `mortgage-main--accountability-vendor-fault.json` | 472–476 | `approval-required` |
| `mortgage-main--acp-object-tampered--settlement-acp.json` | 490–494 | `approval-required` |
| `mortgage-main--address-from-the-message--authenticity-origin-hosted.json` | 475–479 | `approval-required` |
| `mortgage-main--anonymous-asks-for-more--identity-anonymous.json` | 528–532 | `approval-required` |
| `mortgage-main--ap2-object-tampered--settlement-ap2.json` | 517–521 | `approval-required` |
| `mortgage-main--approval-reused--usage-control-human-approval.json` | 472–476 | `approval-required` |
| `mortgage-main--authenticity-data-integrity.json` | 472–476 | `approval-required` |
| `mortgage-main--authenticity-origin-hosted.json` | 475–479 | `approval-required` |
| `mortgage-main--authenticity-selective-disclosure.json` | 472–476 | `approval-required` |
| `mortgage-main--authority-agent-registry.json` | 479–483 | `approval-required` |
| `mortgage-main--authority-authorization-server.json` | 480–484 | `approval-required` |
| `mortgage-main--authority-mandate-credential.json` | 479–483 | `approval-required` |
| `mortgage-main--baseline.json` | 472–476 | `approval-required` |
| `mortgage-main--commitments-agreement-credential.json` | 476–480 | `approval-required` |
| `mortgage-main--data-access-by-reference-solid.json` | 494–498 | `approval-required` |
| `mortgage-main--entry-withheld--accountability-regulator-claim.json` | 528–532 | `approval-required` |
| `mortgage-main--evidence-not-publishable--accountability-reputation-post.json` | 528–532 | `approval-required` |
| `mortgage-main--fault-was-the-principals--accountability-vendor-fault.json` | 472–476 | `approval-required` |
| `mortgage-main--gate-released-outside-mandate--accountability-vendor-fault.json` | 472–476 | `approval-required` |
| `mortgage-main--identity-anonymous.json` | 528–532 | `approval-required` |
| `mortgage-main--identity-did.json` | 472–476 | `approval-required` |
| `mortgage-main--identity-email-endpoint.json` | 595–599 | `approval-required` |
| `mortgage-main--identity-webid.json` | 472–476 | `approval-required` |
| `mortgage-main--mailbox-reply-as-evidence--identity-email-endpoint.json` | 595–599 | `approval-required` |
| `mortgage-main--mcp-tool-description-poisoned--transport-mcp.json` | 474–478 | `approval-required` |
| `mortgage-main--meaning-negotiated.json` | 477–481 | `approval-required` |
| `mortgage-main--meaning-plain-language-upgrade.json` | 531–535 | `approval-required` |
| `mortgage-main--meaning-registry-lookup.json` | 476–480 | `approval-required` |
| `mortgage-main--mirror-unreachable--accountability-pod-mirror.json` | 475–479 | `approval-required` |
| `mortgage-main--mpp-object-tampered--settlement-mpp.json` | 481–485 | `approval-required` |
| `mortgage-main--post-about-a-person--accountability-reputation-post.json` | 528–532 | `approval-required` |
| `mortgage-main--prose-as-evidence--meaning-plain-language-upgrade.json` | 524–528 | `approval-required` |
| `mortgage-main--read-after-withdrawal--data-access-by-reference-solid.json` | 494–498 | `approval-required` |
| `mortgage-main--reliance-corroboration.json` | 473–477 | `approval-required` |
| `mortgage-main--reliance-quality-certificate.json` | 472–476 | `approval-required` |
| `mortgage-main--reliance-stated-confidence.json` | 474–478 | `approval-required` |
| `mortgage-main--settlement-acp.json` | 490–494 | `approval-required` |
| `mortgage-main--settlement-ap2.json` | 517–521 | `approval-required` |
| `mortgage-main--settlement-mpp.json` | 481–485 | `approval-required` |
| `mortgage-main--settlement-x402.json` | 481–485 | `approval-required` |
| `mortgage-main--step-back-down--meaning-plain-language-upgrade.json` | 531–535 | `approval-required` |
| `mortgage-main--supplier-terms-hold--usage-control-human-approval.json` | 472–476 | `approval-required` |
| `mortgage-main--transport-a2a.json` | 473–477 | `approval-required` |
| `mortgage-main--transport-email.json` | 482–486 | `approval-required` |
| `mortgage-main--transport-mcp.json` | 474–478 | `approval-required` |
| `mortgage-main--transport-solid-inbox.json` | 482–486 | `approval-required` |
| `mortgage-main--trust-federation.json` | 477–481 | `approval-required` |
| `mortgage-main--trust-pinned-list.json` | 472–476 | `approval-required` |
| `mortgage-main--trust-reputation.json` | 472–476 | `approval-required` |
| `mortgage-main--trust-trusted-index.json` | 472–476 | `approval-required` |
| `mortgage-main--usage-control-human-approval.json` | 472–476 | `approval-required` |
| `mortgage-main--usage-control-odrl-model-tighten.json` | 483–487 | `approval-required` |
| `mortgage-main--usage-control-solid-access-control.json` | 494–498 | `approval-required` |
| `mortgage-main--withheld-claim-asked-for--authenticity-selective-disclosure.json` | 484–488 | `approval-required` |
| `mortgage-main--x402-object-tampered--settlement-x402.json` | 481–485 | `approval-required` |
| `pay-an-invoice--branch-2--baseline.json` | 88–92 | `limit-exceeded` |
| `shopping-agent--branch-1--baseline.json` | 95–99 | `limit-exceeded` |


The three baseline scenario expectations changed the fixture digests for
`mortgage-main`, `pay-an-invoice` and `shopping-agent`. The decision oracle
adds the same five checks to each of those three baseline paths. The two
untouched invoice traces keep their published bytes. The replay guard checks
their exact new implementation statement digests because the signed scripted
core includes the changed branch outline in its version. The label tests
validated the existing counts.

## Verification

Reference Vitest commands used `pnpm exec vitest run --maxWorkers=1` from
`packages/agent-reference`.

| Arguments | Result |
| --- | --- |
| `test/payment-mandate-reload.test.ts test/settlement/payment-checks.test.ts` | 45 passed |
| `test/oracle.test.ts test/settlement/payment-journeys.test.ts` | 20 passed. The oracle used the SHA-verified aggregate recordings. |
| `test/conformance-matrix.test.ts test/runtime-packets.test.ts` | 19 passed |
| `test/engine.test.ts -t "data contracts"` | 5 passed |
| `test/fixtures-jsonld.test.ts` | 10 passed |
| `test/labels.test.ts` | 5 passed |
| `test/task-budget.test.ts` | 3 passed |
| `test/record-corpus.test.ts` | 1 passed in 14m 25s with `NODE_OPTIONS=--max-old-space-size=2048` after a worker exit on the default heap. |

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` passed.
- `node scripts/check-no-trace-change.mjs` passed for `mortgage-core` and
  `pay-an-invoice`. Each run reported 295 runnable, zero disagreements and five blocked
  paths in the manifest.
- `node scripts/export-schemas.mjs --check` and
  `node scripts/migrate-fixtures-jsonld.mjs --check` passed. The latter verified 154
  fixture digests. All 61 published traces also passed the trace schema and matched
  their outlines.
- Biome at error level passed for changed TypeScript, JavaScript, JSON and the
  Vitest snapshot checked as JavaScript. Generated JSON kept its existing serialization.
  Biome has no formatter or linter for this Markdown report. `git diff --check` passed.
- Errand's isolated `test/trace.test.ts` and `test/host-shopping.test.ts --update`
  runs passed 8 and 16 tests respectively. The three updated shopping snapshots
  contain only generic check additions.
- Errand's missing local module links were restored from the existing offline
  install. The app tests resolved `@jeswr/agent-reference` to this worktree's
  compiled engine.
- The full Errand rerun passed all 243 tests in 13 files. Coverage reached
  91.98% statements, 86.82% branches, 96.46% functions and 95.78% lines.

```sh
NODE_OPTIONS=--max-old-space-size=3072 pnpm --filter @jeswr/app-agent-chat test --maxWorkers=1 \
  --coverage.reportsDirectory=/tmp/brief-60-20-errand-coverage
```

The loopback probe returned `listen EPERM` on `127.0.0.1`. This prevented
`test/direct-http.test.ts` → “keeps the mortgage-core outline over real loopback
sockets” and the socket cases in `test/direct-http-sockets.test.ts` (guarded identity
encoding, redirects, reset/truncation/timeout retries, oversized responses, request
framing/read deadlines and the idle burst).

## Proposed tracker beads

- Keep outline expectations out of the scripted core's implementation version so that
  an expectation edit leaves the signatures of unaffected scenario paths stable.
- Record the decision's originating check explicitly so the catalogue report can
  distinguish a payment hold at P5 or P6 from a generic check with the same reason.
