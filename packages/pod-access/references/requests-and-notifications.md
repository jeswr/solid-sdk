<!-- AUTHORED-BY Claude Opus 5.5 -->

# Share notifications and access requests

## Share notifications

Share notifications run after all writes, for applied URLs and changed WebID roles only.
`notify: true` requires an explicit `notifier` before I/O. Never build one from the session
fetch (foreign origins). `setGrants` and `addGrant` report new or changed roles. For
`removeGrant` and `setScopedGrants`, also check `ShareDelivery.scope` and `outcome`.
`role` names the new direct grant for `granted` or the former direct role for `removed`
and `inherited`. Use `changed` with `previousRole` and the replacement `role` for direct
role changes, including downgrades. Copy options, expected versions and recipients
before the first read. If a removal commits before the comments write fails, neither
the failed URL nor a comments-only retry announces a resource role. Never infer one
from comments access alone. Report any remaining inherited access from ancestor modes, including
partial modes without a role. Keep folder and contents notices separate, and unchanged
or inherited-only rows silent. Delivery failures are values in `notification.deliveries`.

## Request listing and class approval

Readable `listRequests` entries carry `declaredDataTypes` for explicit classes, `targets`
for the other original ODRL targets, and `modesByTarget` for each original IRI, including
classes. Use them for display. Without declarations, `dataTypes` falls back to the original
targets and each target contributes only its own modes to approval and the decision key.
For approval and record matching, `modesByType` includes only rules targeting that class
or a known alias. Never spread explicit resource permissions onto declared classes or add
mixed-offer resource URLs to the approvable classes. Reject ambiguous policies and ambiguous target or
action values on one permission. Deduplicate repeated rules for display.

A request with no declared class whose target is inside `storage` is for that resource only
(`requestedResources`, `assertSharable` in `requests-solid/resources.ts`). Never look it up in the
Type Index, never combine it with a class (`isMixedRequest` is denied only), and never let it reach
the places in `isKeptPlace` or what the profile links to. Add new places that control access or
identity to `KEPT`. Editing goes through `assertEditable` (`controls.ts`) for every target. `companions` come from the owner's app, not the request, and are capped at the resource's
role. New snapshots carry `projection` and `asked`; keep reading unstamped ones, and bump
`PROJECTION_VERSION` if `modesByType` is ever read differently.
`ownerFromProfile` (servers that name no owner) needs a root from `establishedRoot`
(`storage-root.ts`), read only with `publicFetch`, and a profile that names it. Never assume a root.
Deny with `deny()`, not `decide()`: it also works where no record can be kept.

Approvals pinned before that rule (sst-03f1) may be wider than asked: find them with the
read-only `auditClassApprovals` (README "Auditing approvals made under the old rule"). Keep
it read-only and fail-closed: unmatched, unvalidated or provenance-less records, requests
anyone but the owner can change, and unreadable access always report as possibly widened.
Never narrow automatically.
