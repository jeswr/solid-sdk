<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# Drive sharing core

`readSharing({ access, comments? })` projects already resolved RDF/JS documents with
`@solid/object` typed wrappers. It never discovers documents, fetches, mutates inputs,
serializes RDF or imports React. Each resource context supplies its URL and documents:
`{ model: "wac" | "acp", dataset, source, governingResource, inherited }`.
Supply one nearest effective ACL for WAC, or the own ACR plus ancestor ACRs for ACP.
An empty explicit document can serve as a destination for new grants. Inputs must use
the default graph; resource identity is exact, including trailing slashes.

People are sorted and deduplicated; modes from split authorizations are combined per
principal. Each row and `general` report `inherited`, `explicit`, and sorted `sources`.
Both flags may be true for ACP grants composed from own and ancestor policies.

- Viewer: resource Read.
- Commenter: resource Read and Append on the separate comments resource supplied by the caller.
- Editor: resource Read+Write (an explicit redundant Append is retained).
- Owner: editor plus WAC Control, or Read+Write on the own ACR itself for ACP.
  This is a permission summary, not proof of legal ownership; existing owner rows are immutable.
  ACP management modes may combine own policies and ancestor member policies targeting
  that own ACR. Access to an ancestor's ACR does not confer management of the item.

ACP permissions on the ACR are supported only as part of a named owner's full
Read+Write access to both the resource and its ACR. Management-only principals,
partial ACR permissions and all anonymous ACR permissions throw `SharingError` in
both projection and diff planning. Empty ACR grants confer no permissions.

Anonymous comments permissions cannot be expressed by the sharing shape and throw
`SharingError` in both projection and diff planning, including inherited grants.
Empty anonymous comments grants confer no permissions and are ignored.

`link` represents anonymous access, not a secret bearer capability. Its Read also appears
as `public: "viewer"`; link Editor is still publicly readable. To restrict anonymous access,
set both fields to `"none"`. Requesting public Viewer without link access produces the same
Read grant and will project back as link Viewer/public Viewer. No RDF vocabulary distinguishes
these two presentations (02-suite-shell §6).

`diffSharing(input, selection)` returns deterministic semantic authorization changes, with
`source`, `resource`, `principal`, and only the modes to `add`/`remove`. Unchanged rows emit
nothing. Commenter transitions can produce two resource changes. ACP owner creation also
produces a change on the ACR URL. This is a plan for the future SDK adapter, not an RDF patch
or a whole-document replacement. The adapter must split shared nodes, preserve unrelated
principals, scopes, container defaults and metadata, and persist with preconditions. This
library never instructs it to replace an ancestor document or change container inheritance.

Inherited rows cannot be changed or removed. New grants require an explicit destination.
Unsupported data throws `SharingError` instead of returning a misleading partial list:
groups, authenticated-agent classes, WAC origins, ACP deny/noneOf and conditional/unknown
matcher attributes, special owner/creator agents, unknown modes, and resource permissions
that cannot be represented by these roles. Supported ACP positive `allOf`/`anyOf` matcher
sets use intersection/union; public is a wildcard. No-match policies grant nothing.
The core targets the ACP authorization graph exposed by `@solid/object` 0.6.0.

Tests use fictional `example.org` identities and typed writers. The app's normal Vitest
command enforces 100% statements, branches, functions and lines for every `.ts` file here,
including the barrel and type declarations in the coverage include glob.

<!-- AUTHORED-BY Claude Opus 5.5 -->

## Drive share dialog adapter (SDK role layer)

`readSharing`/`diffSharing` above remain the offline WAC projection used by the shell
`WacSharingAdapter`. Drive's share dialog and its access labels (Details, the upload dialogs
and the copy-link toast) no longer use them: `adapter.ts` routes every read and write through
`@jeswr/pod-access/roles`.

`loadSharing(session, resource)` calls `readGrants` with the session's fetch and
`root: storageUrl`, and maps the SDK grants to the dialog's `SharingState`
(`manager` is shown as Owner; public Viewer/Editor is link access). Groups, apps,
authenticated-agent grants and anonymous Commenter/Manager fail closed. The SDK owns
discovery, scope and redirect refusal, WAC/ACP parsing, the inherited-ACL copy
(materialized with provenance), the owner-lockout guard and the conditional PUT.

`readGrants` silently drops principals whose modes map to no role (public Read+Append, Write
without Read, Control without Write). The SDK refuses partial folder scope with
`partial-scope`, so legacy resource-only or members-only grants cannot be silently changed.
`verify.ts` therefore records the access documents the SDK fetched (`recordAccess` wraps the
fetch; each GET is attributed to the HEAD before it, and its copy is drained concurrently up
to the SDK's 1 MiB cap so it never stalls the SDK's own bounded reader) and re-reads them with the SDK's neutral
`readWac`/`readAcp`. `loadSharing` fails closed (`UNMAPPED`) unless every principal with
effective access appears at the role its raw modes map to and nobody else does; denials,
conditional rules, misattributed documents and reader failures fail the same way. For a
folder, `contentsDiffer` reports member access that differs from the folder's own; the
dialog notes it (`CONTENTS_DIFFER`) and `accessSummary` labels such a folder "Access unknown".

`applySharing(session, snapshot, selection)` translates the full selection into SDK grants:
unchanged principals keep their SDK rows verbatim, changed rows become explicit grants, and
`setGrants` runs with `expected: snapshot.grants`, so a stale snapshot never overwrites newer
access. App guards the SDK lacks stay here: owner-only saves, safe WebIDs, no duplicates,
other owners and inherited rows are immutable. The caller's own owner row is left to the
SDK's owner-lockout guard. Unchanged selections send no request.

SDK gap: `setGrants` seeds a WAC ACL's rows copied from an inherited default
(`materializedFrom`) before the caller's grants, so omitting such a principal never removes it.
After the conditional `setGrants`, each removed person (and anonymous access, when restricted)
also goes through `removeGrant`. `removeGrant` takes no expected snapshot, so each removal is
bound app-side: a fresh verified read must equal the selection plus the removals still to come
(otherwise the removals stop with `CHANGED_WHILE_SAVING`), and `pinFetch` refuses the removal
if any access document's status or ETag differs from that read. The SDK's If-Match covers the
gap between its own read and its PUT. The access is then reloaded and compared with the selection: a mismatch is `SharingIncompleteError` with the
reloaded snapshot and the principals that did not change, and the dialog never announces
"Sharing saved" unless the reloaded access matches.

Errors: an SDK `conflict` (stale token, changed source or 412) becomes
`SharingConflictError` with a freshly loaded snapshot, or none with a reload prompt when the
re-read fails. Other `RoleError` codes map to fixed copy in `saveError`/`loadError`. An
unclassified failure or a refused (redirected) response after the PUT began is
`SharingRefreshError` with `committed: false`; a failed reload after an accepted write is
`SharingRefreshError` with `committed: true`, announced as "Sharing not confirmed".

Owners can edit folder roles for people, groups and general access. The SDK writes both folder
and member scope and removes both on revocation. Ordinary files with their own sharing
keep it. The folder dialog explains separate access and offers a choice for linked
documents, described below. After access is removed or
lowered, `shell/share/inside-access.ts` takes the copies of it (`removeCopiedGrants`) off items
inside, up to `INSIDE_LIMIT` at a time, and says what was changed, what is left and what could
not be checked; access given directly on an item stays. A Drive folder whose own and contents access
differ (`partial-scope`) opens the scope-aware editor (`share-scoped.tsx`): people and general
access per scope, each scope's group access read-only, and "Make … match" buttons that first
preview every change. A match never gives Owner (Control) to anyone but the signed-in owner,
and keeps other owners' and inherited rows; group access counts when comparing scopes and in
the post-save check. Items whose sharing an app coordinates (a Docs document, a Sheets
workbook) pass `scopedEditor={false}` and keep the fail-closed `partial-scope` copy.
Commenter stays disabled until Drive has a separate comments resource.

The ACP dialect is the SDK default (CSS: managers hold resource Control); no
`implementation` is passed, so Inrupt ESS pods are not recognised as owned. They fail
closed without writes, with `UNSUPPORTED_SYSTEM` copy: the SDK refuses ESS's query-string ACR
URL (`?ext=acr`) for every implementation, and rejects acp:* modes under the CSS dialect. Passing `"ess"` needs both
that SDK work and a trusted implementation signal, which the session does not provide;
see the comment above `options` in `adapter.ts`.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

## The suite share dialog (`share-adapter.ts`)

Drive and Docs use the suite's one share dialog (`shell/share/share-dialog.tsx`, through
`components/drive-share.tsx`). `DriveSharingAdapter` implements the shell `SharingAdapter`
over `loadSharing` / `applySharing` (or an app's own pair, as Docs passes):

- `load` keeps the loaded `SharingSnapshot` per URL and projects it (`toShellState`): owners
  stay read-only, inherited rows carry their sources, `link` becomes general access, and a
  snapshot the user cannot manage disables grants with its read-only reason. A failed load
  drops the snapshot, so no later write can use stale access.
- `setPerson` / `setGeneral` / `repair` turn each change into the full selection the snapshot
  showed, applied conditionally on that snapshot, so conflict detection and post-write
  verification are unchanged. `narrowOnly` refuses any change that would widen access
  (`would-grant`). Manager, signed-in access, expiry and purpose are refused.
  Only a single document with a verified comments container and its own coordinator
  can offer Commenter. General and group access never offer this role.
- Drive's errors keep their copy (`DriveShareError`): a conflict stores the reloaded
  snapshot, an incomplete save stores the verified access, and an unconfirmed save drops the
  snapshot until access reloads.

`DriveShareDialog` adds what the shell dialog does not know: the scope-aware folder editor
(`share-scoped.tsx`) in the dialog's notice when a folder's own and contents access differ,
the snapshot's notes, the repair Save, Docs' group targets, and Drive's focus restoration.
Every dismissal waits for a write in flight. Group sharing is offered only while a snapshot
is loaded, so a Docs group grant always covers every companion target. When a write leaves
no confirmed snapshot (an unconfirmed save, or a conflict whose access could not be read),
the dialog reloads from scratch through a new adapter: no control stays on access that
can't be confirmed, and Retry is shown while it still can't be read. A group change found
on reload refreshes Drive's cached access. A replaced adapter's late results are ignored.

## Documents linked from a Drive folder

`ShareFolder` lists the distinct documents reached by direct bookmarks. The owner can
leave these out. Sharing a document changes its real files in Docs, Notes, Sheets or
Slides wherever the document appears. A public link gives access without signing in.
The dialog asks separately before making the documents public or publicly editable.
When a document is added or moved, the placement offer starts with groups and the
public link unchecked. A group stays one grant even if its membership changes.

For a group or link, `lib/documents/folder-sharing.ts` checks that the server and the
app can represent the requested access before saving the folder. Public links work
with WAC and CSS ACP. The group directory and symbolic grants require WAC. Missing
or unreadable groups cannot receive access. The owner can still remove a known grant
by its identifier. A document where the selected group or link has a different role
keeps its own setting and is named in the result.

The app adapters handle history, pictures and spreadsheet contents. Editors get read
access to embedded pictures and other people's annotations. The folder and bookmark
are checked again during the change. An incomplete change leaves a reminder for the
unconfirmed documents. A retry rechecks the addresses and roles, without rewriting
the folder or sending a second invitation. Reopening Drive alone grants nothing.

## Docs companion sharing

Docs injects `loadDocumentSharing` / `applyDocumentSharing` into `DriveShareDialog`; Drive's
file/folder adapter and behavior are unchanged. One selection covers the `.ttl` resource
(resource scope) and its sibling `<slug>/` (folder scope). Viewer is Read on both;
Editor is Read+Write on both, with Write also permitting Append. Public Viewer/Editor
uses the same mapping. Folder grants cover existing and future updates, assets, comments
and version history through WAC defaults / ACP member access.

<!-- AUTHORED-BY Claude Opus 5.5 -->

<!-- AUTHORED-BY Codex GPT-6.2-Astra -->

The companion is named only by the URL (`<slug>.ttl` → `<slug>/`), so loading first reads the
`.ttl` and requires a Docs document whose recorded `pd:updateLog`, `pd:assets` and
`pd:comments` links all lie inside `<slug>/`. For a legacy document with no recorded links,
the folder listing must include `updates/`. Its other entries may be `assets/`, `comments/`,
`versions/`, recovery logs (`updates-*/`) or the folder's own access document. When Docs
cannot confirm the companion, the dialog directs the owner to Drive.

`DocsStore.createContainer` creates container RDF without ACLs or ACRs, so new companion
sub-containers already inherit. Versions are created lazily the same way. Loading walks the
companion tree breadth-first and always includes the existing `updates/`, `assets/`,
`comments/` and `versions/`; only 404 counts as absent. Any other member, container or
file, that has its own access document is an additional target. Inheriting members keep
inheriting. Each level's listings and member checks (a HEAD on the member and one on its
policy document) run concurrently, at most eight at a time. A tree with more than 2000
members fails closed, except that entries of `updates/` and `updates-*/` logs count against
a separate cap of 20000, so a long-lived document keeps its sharing. The Share button
checks only that the caller owns the `.ttl` and the companion root; the tree is walked
when the dialog opens. Every target goes through Drive's SDK adapter and independent
`verify.ts` checks. Unsupported rules and unequal access to a folder and its
contents fail closed, with one exception for the document's comments folder.

A named commenter has Viewer access throughout the document and Append only on
the WAC comments container. A child comment never inherits Append. The coordinator
checks the SDK's combined document role against both scopes of the comments policy.
The two must agree for named readers. Extra editing rights on the folder require the
normal repair step. The SDK writes the change to Append against the combined version.
Where an existing commenter makes the scopes differ, a change to a different person,
public access or a group uses the shell's typed WAC rule editor on that folder only,
with a strong If-Match and a full check of both scopes afterwards. The group directory
still checks the group and handles the other targets. ACP and documents without an
existing comments container keep the ordinary roles.

The dialog shows the main document's roles. Effective roles are compared without source
or inherited/explicit presentation differences. A mismatch displays “Some parts of this
document are shared differently. Saving will make them match.”, followed by the differing
parts, and an explicit Save action repairs the companions even when the document selection
is unchanged. When a child has its own, differing access, the owner must make that repair
before changing who has access. This includes standard containers such as `assets/` and
individual files shared from Drive.

The Groups panel grants and removes access on the `.ttl`, the companion root and each child
with its own grants. Children that inherit follow their governing folder when a group is
added or removed. The document receives the grant first and loses it last. If group access
differs across parts, the dialog names the parts and asks the owner to remove the group and
share with it again. The people Save keeps group rows. Every part must recognise the caller
as an owner. Other owners and external inherited rules remain locked.

Saving first applies only removals/downgrades to the document, then the full selection to
the companion root and its explicit sub-containers, then grants/upgrades to the document.
This also orders mixed grant/revoke plans safely. ACP child contributions can be changed
once the coordinated parent's effective sharing matches the selection; external inheritance
remains immutable. Descendant snapshots are refreshed after our parent write, with all
access-document GETs pinned to their original status/ETag. Only accepted conditional PUTs
advance those pins, so the refresh cannot silently overwrite concurrent edits. CSS answers
a PUT without an ETag (or with a weak one): the next GET of that access document is then
let through unpinned and its validator adopted. That GET is the adapter's own verified
reload, which must still match the selection, and every later read is pinned to it.

A failure stops the plan. `SharingRefreshError` names the confirmed targets, the unconfirmed
step, and steps not attempted; the dialog never announces success. If the plan added access
and failed before the document's own grant was written, the companion parts it already
wrote are brought back to the document's reduced access, deepest first and still pinned, so
nobody keeps the content (`versions/` holds full copies) without the document. That revert
is best effort; the message says whether it succeeded or which part to review in Drive. Retry reloads the whole
plan for review, and Save repairs any remaining differences. It does not automatically retry
a conflict or overwrite a newer selection. Final verification reloads every existing part,
including inheriting children. Multiple access documents are not a transaction: readers can
observe intermediate permissions, and a change after the final check remains possible.
