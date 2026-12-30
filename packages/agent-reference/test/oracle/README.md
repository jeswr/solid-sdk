<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b) -->

# Recorded scenario decisions

`pre-rdf.json` includes five current-engine regression recordings alongside the
historical pre-RDF oracle. The recordings are the baseline main paths of
`mortgage-stale-evidence`, `mortgage-forged-source`, `mortgage-withdrawn-mandate`,
`mortgage-replay`, and `mortgage-stopped`.

The oracle also covers the 25 baseline paths recorded for the refusal scenarios
in Briefs 60-36 and 60-36d.

On 24 December 2026 the 57 paths whose gate runs changed were recorded again, after the
engine was changed so that a run is one evaluation with one decision (sst-2aa0). Every
message, hold and existing decision is as it was. Second passes of the same checks are gone,
an approved item reads `approval-given`, and a service or a replaced statement now has the
decision that was missing. The ten aggregate paths still come from the earlier recordings.

On 30 December 2026 one reason changed in two paths, `expenses/main` and
`expenses/branch-1`. The terms check there stays `indeterminate`, but its reason is now
`missing-context` instead of `indeterminate-policy`, because the request leaves out context
that a prohibition needs (UC-4a). `scenarios/expenses.json` states the same reason.
The path `mortgage-fee-refusals/receipt-differs` has eight more steps at its end: Sam's agent
now answers the receipt with the wrong amount with a refusal, and that message passes the
outbound gate.

Also on 30 December 2026, 53 paths were recorded again after batch 3. The first message of a
party that acts for itself now passes the authority check (`authority-valid`), where the check
was `not-applicable` before. When the principal stops the agent or a sender withdraws an
offer, the question that was waiting now gets its own stop, in `mortgage-stopped/main` and
`mortgage-offer-withdrawn/main`. The last refusal in `mortgage-out-of-limit/main` and
`mortgage-over-ask/main` names no action, so its authority check does not apply. Nothing else
in the decisions changed.
