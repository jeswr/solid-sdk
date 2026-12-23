---
name: pod-legacy
description: Use when recording private digital legacy plans, regenerating the LegacyPlan model, previewing grants or evaluating inactivity without enforcement.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

Read README.md and the repository AGENTS.md. This package is security-critical. Generate the
model from the Concord release pinned in codegen/concord.json and codegen/codegen.config.json; never edit src/generated.
Change the model in Concord and pull the release with `pnpm run concord pull <release>`; never edit
`codegen/concord/` or `codegen/shapes.ttl`.
After deliberate input changes run codegen --update-lock and the byte-for-byte drift test.

Use evaluatePlan and proposedGrants for advisory UI. Never call pod-access share/addGrant from
this package or a consumer on the basis of a due state. No grant enforcement exists in this
slice. Malformed plans must never be due. Preserve calendar months, future-clock behavior,
required fields, exact WebIDs, scope boundaries, read-only mode and the 24-hour activity throttle.

Persist through createLegacyStore with the authenticated, account-fenced fetch and public storage
client. Keep every write conditional. The WAC-only privacy proof checks all modes through
pod-access; readGrants role rows alone cannot prove privacy because partial rights may be absent
from their projection. Never silently accept ACP, LWS, unreadable/unknown access, a foreign owner,
or a changed ETag. Never write plan content to an unverified placeholder or alter access controls.
Prove privacy for the plan and the settings folder's own scope on every load and save. Invalid
private content is reported (`invalid: true`), never repaired; deletion of exactly the plan needs
no proof. Never treat Last-Modified as the current time; it only bounds stored timestamps. Saves
from a draft must be refused when the plan content changed since the draft's base snapshot.
Read README's non-atomic ACL-check limitation before modifying storage.

Add adversarial tests for every new branch. Keep 100% coverage thresholds. Run lint, dependency-first
build, typecheck, test, root guards, and consumer browser flow. This slice needs no external service.
