---
name: pod-monotonic-counter
description: Use when binding a verified local checkpoint to a Solid pod counter for rollback detection or recovering a failed counter advance.
---
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-counter) -->

# Pod monotonic counter

Use `createPodMonotonicCounter({ storage, url, writer })`, or provide `fetch` and
`storageRoot` for SDK discovery. Use an authenticated Solid client and a fixed private
resource URL. Give each writer a non-secret absolute IRI.

Await `probeConditionalWrites()` before relying on the counter for spending. It tests both
HTTP preconditions on a disposable sibling and gates `advance()` on success. `read()`
returns the remote value, commitment, writer, time and strong ETag, or `null` for 404.
Pass the snapshot to `advance(expected, next)` after a local checkpoint. Initialization is
`{ value: 0, etag: null }` to value 1. Every advance moves exactly one step. Re-read after
`CounterConflictError` or an uncertain write.

Use `check({ value, commitment })` on each load. `in-sync` means both fields match.
`local-behind` signals rollback or an equal-value divergence. `local-ahead` requires
reconciliation of a possible lost write. `missing` is valid only for known first-run
initialization. `unverifiable` requires blocking spend until the counter can be trusted.
Hold spending until verification or recovery finishes.
When the record belongs to a specific WebID, pass `{ expectedWriter }` to both
`check` and `advance` to verify the remote writer before trusting the record.

A trusted pod can expose rollback of browser storage. A pod or authorized writer that can
rewrite the counter can defeat detection. The probe tests one sibling and the current server
behavior. See [README.md](./README.md) for the API, threat model and codegen commands.

The model is generated from a Concord release pinned in `codegen/concord.json`. Change it in
Concord, pull the release with `pnpm run concord pull <release>`, run `pnpm run codegen --update-lock`
and copy `src/generated/shapes.ttl` to `counter.shacl.ttl`. Never edit `src/generated/`,
`codegen/concord/`, `codegen/ontology.ttl`, `codegen/shapes.ttl` or `counter.shacl.ttl`
by hand.
