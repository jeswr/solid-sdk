<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-22) -->

# Brief 60-22 · Held-payment gate follow-ups

## Changes and regression tests

| Review finding | Change | Verification against the earlier code |
| --- | --- | --- |
| 1 · CORE-OUT-6 and CORE-OUT-7 | The exact-order ask names the task budget and its proposal and action-rate limits. The signed payment binding carries the budget's task identifier, both limits and the rate window. The runtime preserves the displayed scope in the pending release binding and checks it again against the current budget when releasing the action. The signed JWS and existing open snapshot fields carry the scope without an RDF vocabulary change. | The runtime test reproduced both the missing disclosure and release after a payment-only signature. The outbound gate also asked when the budget could not be overridden. The new tests cover rejection of a mismatched task scope, snapshot reload, one release with the combined signature, and a budget overrun that first arises after an order approval. |
| 2 · CORE-OUT-6 | P5 and P6 holds wait for P7 replay and P8 order scope checks. A failed replay or order check ends the trace with its stopping verdict. A valid held order shows P7 and P8 before the approval check that asks. | The P5 and P6 unit regressions and the runtime tests for a replayed instalment and an expired order failed on the earlier code. The held-order trace test also failed its new order assertion. The unit regressions additionally exercise a wrong payer and a zero amount. |
| 4 · CORE-OUT-7 | A stale payment binding produces an ask on the limits-approval line. P6 requires a matching payment binding whenever the mandate decision relies on owner approval, including a payment within the spending limit. | The stale over-limit case previously reported `pass` with `approval-given` before asking again. The stale case without a payment limit returned `go` before the P6 change. Both tests require an ask and verify that the order stays unavailable. |

The role approval, CORE-OUT-8 demand, recipient, disclosure, account data terms and mandate status cases passed before the fixes and guard the existing behaviour. The account binding's usage terms are enforced at P4 for a payment. The disclosure test exercises the generic check using evidence for which a less revealing proof is available. The mandate reload test passed before the fixes and confirms that a valid signature cannot release a payment after the mandate withdraws the exception.

Finding 3 remains a second approval round when a payment hold overlaps a role approval or a CORE-OUT-8 demand. The gate rechecks the role and stronger-approval requirements on release, and the payment order stays unavailable while either requirement is pending. A single round would require the pending request to convey each decision maker and required form, then collect and verify every applicable approval before release.

## Recordings

Regenerated 40 scenario/configuration pairs with linked RDF. Each of the 61 changed reference traces adds the successful P7 and P8 checks immediately before the payment approval check that asks. Later events shift by two and each path retains its outcome. Preserved the original recordings for 60 sibling paths. The 40 shared linked tables carry the views referenced by both refreshed and retained paths. Restored `traces/index.json` to `origin/main` order by file.

Updated the matching outlines and the baseline scenario expectations for `mortgage-main`, `pay-an-invoice` and `shopping-agent`. The three fixture digests and the two replay guard statement digests track those baseline fixture changes. The manifest still counts 295 runnable paths, zero disagreements and five blocked configurations. Explorer's mortgage walkthrough now opens the amount check at event 483.

Each filename below is relative to `traces/` in `packages/agent-reference`. The corresponding Explorer copies were refreshed by its importer.

- `mortgage-main--a2a-text-part-instruction--transport-a2a.json`
- `mortgage-main--accountability-pod-mirror.json`
- `mortgage-main--accountability-regulator-claim.json`
- `mortgage-main--accountability-reputation-post.json`
- `mortgage-main--accountability-vendor-fault.json`
- `mortgage-main--acp-object-tampered--settlement-acp.json`
- `mortgage-main--address-from-the-message--authenticity-origin-hosted.json`
- `mortgage-main--anonymous-asks-for-more--identity-anonymous.json`
- `mortgage-main--ap2-object-tampered--settlement-ap2.json`
- `mortgage-main--approval-reused--usage-control-human-approval.json`
- `mortgage-main--authenticity-data-integrity.json`
- `mortgage-main--authenticity-origin-hosted.json`
- `mortgage-main--authenticity-selective-disclosure.json`
- `mortgage-main--authority-agent-registry.json`
- `mortgage-main--authority-authorization-server.json`
- `mortgage-main--authority-mandate-credential.json`
- `mortgage-main--baseline.json`
- `mortgage-main--commitments-agreement-credential.json`
- `mortgage-main--data-access-by-reference-solid.json`
- `mortgage-main--entry-withheld--accountability-regulator-claim.json`
- `mortgage-main--evidence-not-publishable--accountability-reputation-post.json`
- `mortgage-main--fault-was-the-principals--accountability-vendor-fault.json`
- `mortgage-main--gate-released-outside-mandate--accountability-vendor-fault.json`
- `mortgage-main--identity-anonymous.json`
- `mortgage-main--identity-did.json`
- `mortgage-main--identity-email-endpoint.json`
- `mortgage-main--identity-webid.json`
- `mortgage-main--mailbox-reply-as-evidence--identity-email-endpoint.json`
- `mortgage-main--mcp-tool-description-poisoned--transport-mcp.json`
- `mortgage-main--meaning-negotiated.json`
- `mortgage-main--meaning-plain-language-upgrade.json`
- `mortgage-main--meaning-registry-lookup.json`
- `mortgage-main--mirror-unreachable--accountability-pod-mirror.json`
- `mortgage-main--mpp-object-tampered--settlement-mpp.json`
- `mortgage-main--post-about-a-person--accountability-reputation-post.json`
- `mortgage-main--prose-as-evidence--meaning-plain-language-upgrade.json`
- `mortgage-main--read-after-withdrawal--data-access-by-reference-solid.json`
- `mortgage-main--reliance-corroboration.json`
- `mortgage-main--reliance-quality-certificate.json`
- `mortgage-main--reliance-stated-confidence.json`
- `mortgage-main--settlement-acp.json`
- `mortgage-main--settlement-ap2.json`
- `mortgage-main--settlement-mpp.json`
- `mortgage-main--settlement-x402.json`
- `mortgage-main--step-back-down--meaning-plain-language-upgrade.json`
- `mortgage-main--supplier-terms-hold--usage-control-human-approval.json`
- `mortgage-main--transport-a2a.json`
- `mortgage-main--transport-email.json`
- `mortgage-main--transport-mcp.json`
- `mortgage-main--transport-solid-inbox.json`
- `mortgage-main--trust-federation.json`
- `mortgage-main--trust-pinned-list.json`
- `mortgage-main--trust-reputation.json`
- `mortgage-main--trust-trusted-index.json`
- `mortgage-main--usage-control-human-approval.json`
- `mortgage-main--usage-control-odrl-model-tighten.json`
- `mortgage-main--usage-control-solid-access-control.json`
- `mortgage-main--withheld-claim-asked-for--authenticity-selective-disclosure.json`
- `mortgage-main--x402-object-tampered--settlement-x402.json`
- `pay-an-invoice--branch-2--baseline.json`
- `shopping-agent--branch-1--baseline.json`

## Verification

| Check | Result |
| --- | --- |
| Reference outbound and payment gates, payment mandate reload, approval release and task budget | 73 passed with `--maxWorkers=1` |
| Reference labels and JSON-LD fixtures | 15 passed with `--maxWorkers=1`. The fixture digest check verified 154 documents. |
| Reference engine data contracts | 5 passed with `--maxWorkers=1` and the requested `data contracts` filter |
| Reference record corpus | Passed in 11m 20s with `--maxWorkers=1` and a 2 GiB Node heap |
| Errand | 243 passed across 13 files with `--maxWorkers=1` and a 3 GiB Node heap. The eight trace tests also passed against the final reference compile. |
| Explorer | Imported 295 traces. All 87 tests passed with test isolation disabled. Cleaned the ignored `data/` output after the run. |

The requested TypeScript compile and generated-file copy passed, as did the package typecheck and the trace replay guard. Biome passed at error level across the changed paths. Generated JSON kept the serializer's formatting and the Vitest snapshot was checked as JavaScript. `git diff --check` passed.
