<!-- AUTHORED-BY Codex GPT-6.3-Astra -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/pod-access

> **Experimental — AI-agent-generated.** Security-critical WAC/ACP translation extracted from Pod Migrator, Solid/LWS sharing and notification delivery.

Offline access-control readers, writers, a neutral policy model, conservative translation,
inheritance composition, and bounded symbolic access proofs. Pod Migrator consumes this package;
migration HTTP, group fetching, planning, decisions, and execution remain in the app.
The `./roles` subpath adds injected-fetch Solid sharing with conditional persistence, and
`./requests-solid` provides the Solid request inbox and decision pipeline on top of it.

Private at version 0.1.0 pending conformance (ADR-001 D5). Requires Node.js >=24 and the root pnpm workspace tooling.
The `./roles` subpath implements the Solid sharing portion of SDK core ADR-003 §9 as standalone
injected-fetch role functions (SDK-APP-04), beside the `createAccessClient` sharing client and LWS grants.

Readers can return resource, member, and combined rules. `translatePolicy` and `assertNotWider`
require every grant and denial to be normalized to resource scope; they throw otherwise.
Use `scopePolicy` to select and normalize each scope, then translate and prove the two separately.
`policiesEqual` likewise requires normalized policies and returns false for invalid scopes.

## Sharing and access requests

Sharing through the public `@jeswr/storage-client` API, implementing SDK core ADR-003 §9
(T-050/T-051). Requires Node.js >=24. The storage client owns authentication, scope checks, RDF
parsing/serialization and transport errors.

```ts
import { createAccessClient } from '@jeswr/pod-access';

// storage is the StorageClient returned by createPodClient.
// Set acpDialect only from independent knowledge of the deployment (here CSS).
const access = createAccessClient({ storage, acpDialect: 'css' });
const grant = await access.share(resourceUrl, {
  agent: 'https://bob.example/profile/card#me', modes: ['read'],
}, { inherit: false });
const grants = await access.grants(resourceUrl);
await access.revoke(resourceUrl, grant.id!);
```

`model()` reports `features.accessControl.detail.model` when available, otherwise `none`.
`grants`, `share` and `revoke` support Solid WAC/ACP and LWS ODRL grants. `requests` and
`request` support LWS access-request services; other protocols return `unsupported`.
`./testing` remains reserved.

<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
## Checking owner-only storage

```ts
import { checkOwnerOnly } from '@jeswr/pod-access';

const result = await checkOwnerOnly({ storage, url: containerUrl, ownerWebId,
  accessModel: 'acp', acpDialect: 'css' }); // from trusted deployment knowledge.
if (!result.private) throw new Error('Choose a private container');
```

Discovered capabilities usually carry no access-control model (Community Solid Server 7.2.0
advertises none), so `checkOwnerOnly` alone returns `unsupported-model` unless the caller knows
the model. When you do not, let the pod say:

```ts
import { checkOwnerOnlyAuto } from '@jeswr/pod-access';

const r = await checkOwnerOnlyAuto({ storage, url: containerUrl, ownerWebId });
// r.private, r.reasons?, r.detected, r.decidedBy (the deciding document), r.evaluated
if (!r.private) throw new Error('Not private or not provably private');
```

`checkOwnerOnly(options: OwnerOnlyOptions): Promise<OwnerOnlyResult>` reads raw effective
permissions, before the lossy roles projection. Its result is `{ private: true }` or
`{ private: false, reasons: OwnerOnlyReason[] }`. Each reason contains `subject` (`public`,
`authenticated`, `agent` other than the owner, `group`, `origin/client-scoped`, or `unknown`),
`modes` (lowercase access modes), and `reason` (`non-owner`, `unknown`, `unrepresentable`,
`unsupported-model`, `not-storage-root`, or `undecided`, which only `checkOwnerOnlyAuto` returns). No policy text, principal identifiers or error messages are returned.
`forNewMember: true` judges what a resource created directly in the container `url` would inherit, leaving out
rules for the container alone (a public root listing, for example). Control over the container alone still counts, since
its holder can change what is passed on. `checkOwnerOnlyAuto` takes it too. Check the resource itself once it exists.
The only allowed owner is the exact supplied WebID; listing another owner is non-owner access.
An optional `signal` goes on every HEAD and access-document read; once it aborts the check
rejects with its reason, even if a request ignores it. Without one the walk is bounded in count
(64 resources, 1 MiB per document) but not in time.

To check many items at once, such as everything in a listing, pass each call (`checkOwnerOnlyAuto` too) the same
`sweep: createOwnerOnlySweep()`. The checks then read each shared ancestor and access document
once. A verdict can rest on a policy as old as the sweep's first read, so make a new sweep for
each listing and use it with one storage only. Never keep one for a later check, and never let a
check that guards a write share another check's: it must see the policy as it is now. A sweep made for that one check is fine. A failed read is not kept: a later check asks again.
Checks waiting for the same read share its failure, including another check's abort, as a refusal.

When a resource has no access document of its own, a check asks for the headers of every container
above it, and of their access documents, at the same time. It still takes the answers nearest first
and reads only the policy it reaches, so the verdict and every refusal are those of asking one at a
time; a server may see header requests for containers above the policy that decides.
`checkOwnerOnlyAuto` without a sweep reads everything again to judge, after it has detected the
model.

Use `createOwnerOnlyDestinationVerifier({ podRoot, ownerWebId, openStorage, signal?, acpDialect? })`
when a Solid document's parent containers may need provisioning. The factory returns
an async boolean verifier callable as `verify(url)`. It lazily opens storage, creates missing containers
parent-first at their exact URLs, and verifies each resulting container and the policy of
an existing target. It never sends the document body. Use a storage transport that observes
the run signal throughout policy reads. A failed privacy proof resolves to `false`; a scope
violation, abort, or failure while probing or creating a destination can reject. Use
`checkOwnerOnly` directly for an existing resource or container. Only `beforeWrite(url, guard)`
honours a session's refusal; plain `verify(url)` may still create missing empty containers (only
under a parent proven owner-only, or directly in a pod root whose member defaults are). A pod
root is judged only by what a new container would inherit (`checkOwnerOnly`'s `forNewMember`),
because servers commonly publish the root itself, as Community Solid Server does by default; the
name of a folder created there is then as visible as the root's listing, and the new folder is
verified in full before anything is written into it. Its single client observes the run signal, so a cancellation
can interrupt a dispatched container create. Without `acpDialect` (trusted deployment knowledge,
as for `checkOwnerOnly`) an ACP pod's dialect is read from each access document or the nearest
folder above that shows one (see `detectAccessControl` below). `acpDialect: 'detect'` runs every check through `checkOwnerOnlyAuto`, which reads
the model there too. It stays fail closed: an undecided model, an
ambiguous dialect or a document that changes between detection and check refuses, and a dialect
read from a document only ever decides how that owner-controlled document's modes are read.
A rejected `openStorage` is not cached; the next call opens again.

When a verification that created missing containers then refuses (`false`), it removes those
containers again, deepest first, so a refused copy leaves no empty folder behind (sst-uxnd E3).
Only containers this call created are candidates; one another writer created first (a 412 on
create) never is. Each delete lists the container, needs an empty listing with a validator, and
is sent with `If-Match` on it through the client a run cancellation cannot stop, with the
`confirmationTimeoutMs` deadline; `beforeWrite`'s guard is asked before each delete, and a
refusal ends the clean-up quietly (the verdict stays `false`). The first container that cannot
be removed ends it as well, since its parents are then not empty. Clean-up is best effort and
never changes the verdict. A verification that rejects after creating containers (a failed
HEAD, a create that fails other than with 412 or times out, an owner-only conflict, an abort)
removes them the same way before the rejection propagates; only a guard refusal removes nothing.
The clean-up races other writers: a concurrent verifier that met one of these containers (a 412
on its create) may be about to write into it when this clean-up deletes it, and its write then
recreates the container implicitly with inherited access. The parent was proven owner-only (or
is a pod root with owner-only member defaults) and the after-write
confirmation re-checks, so this can cost that write, not privacy.

**Audience comparison for shared documents.** `checkAudienceWithin({ storage, source,
destination, ownerWebId, acpDialect?, signal? })` resolves `{ within: true }` when everyone the
destination's access lets in (other than the exact owner) already has at least the same modes on
the source, else `{ within: false, reason: 'wider' | 'undecided' }`. It is the library side of
copying a document shared with specific people into a folder that is not owner-only (Notes'
Copy to Docs): owner-only destinations stay the simple case, and a destination whose audience is a
subset of the note's reaches nobody new. Both audiences are read as `checkOwnerOnly` reads
access (the effective WAC ACL with inheritance, or every ACP ancestor's member policies, and a
destination container's member defaults; a source container's own members-only grants, WAC
`acl:default`-only rules or ACP `acp:memberAccessControl`, are left out because they admit nobody
to the source itself), on the model `storage.features` names with a trusted `acpDialect`,
or per URL as detected (`acpDialect: 'detect'`). It is conservative both ways: the source counts
only unconditional single-principal grants (public, authenticated agents, a WebID, a group IRI)
without exclusions; every destination grant counts,
and a destination clause is covered when one of its principals is (an app- or client-restricted
grant to a person the source admits is within). Public covers everyone, authenticated agents
cover any WebID or group, and groups match only the same group IRI (membership is never read).
A source with ACP denials is decided only in the CSS dialect, whose deny semantics the proof
models; a source with denials in any other dialect (ESS, even a deny-only policy the strict reader
accepts) is `undecided`. A CSS source is decided by the symbolic `assertNotWider` proof: the
source's grants minus every denial found in the documents read (ancestors' and the source's own,
whatever their scope, which can only narrow it) against every destination grant, ignoring
destination denials and the exact owner. A counterexample, or a proof too complex to finish, is
`wider`. Sheets' versions check can use this to compare `versions/` with `workbook.json` across
inheritance and ACP ancestors (sst-c8a7).
Whatever the owner-only check would refuse (a missing `WAC-Allow`, unrepresentable or unreadable
documents, an undecided model) is `undecided`. Like the owner-only check it is a read-time
comparison, not a lock: compare again after the write (for example with the written document as
`destination`) and treat anything but `within: true` as a refusal. Only an aborted `signal`
rejects; no identifiers or policy text are returned.

**Pre-set access of a missing document.** A server may hold a document's ACL (or ACR) before
the document exists, and it governs the document from the moment it is written. By default the
verifiers check only the container for a missing document, so only the after-write confirmation
sees such an access document. Pass `checkPresetAccess: true` to either factory to check it before
writing as well, or call `checkPresetAccess({ storage, url, ownerWebId, acpDialect?, signal? })`
directly (`Promise<boolean>`). A missing document's 404 advertises no link, so the candidate is
named the way its container names its own access document: the container's advertised document
minus the container URL must be a suffix such as `.acl`, `.acr` or `?ext=acr`, else it refuses. An
absent candidate (revalidated 404) passes. An existing one passes only when every rule naming the
document is held by the exact owner, read under the vocabulary it shows: WAC, or ACP in
`acpDialect` (`'detect'`: the dialect it shows; a document that shows none counts only under a stated dialect). The model
it shows must be the pod's: the one `storage.features` names, else ACP when the container
advertises an `acp:accessControl` relation or `acpDialect` is `'css'` or `'ess'` (so a WAC-shaped
document on an ACP pod refuses). Empty, unreadable, unparseable or unexpected documents refuse. It only ever adds a refusal, and a server
that names access documents in another way is not covered: the after-write confirmation remains
the check of record. Only an aborted `signal` rejects.

Use `createOwnerOnlyDestinationChecks({ podRoot, ownerWebId, openStorage, signal?, acpDialect?,
confirmationTimeoutMs? })` to
verify before writing and confirm the written version afterward. It returns
`verifyPrivateDestination(url)` and `confirmPrivateWrite(url, { etag }, observeEtag?)`.
Both factories expose `beforeWrite(url, guard)` on the verifier. Pass a `MutationGuard`
(`() => Promise<never> | undefined`) to recheck the session immediately before each
missing container is created. A returned promise rejects verification with the refusal.
The factory passes the run signal to `openStorage` for verification and opens storage without
that signal for confirmation and for creating missing containers, so a cancelled run never
interrupts a dispatched container create; each create instead has its own deadline of
`confirmationTimeoutMs` and rejects with a `TimeoutError` when it passes. Confirmation requires an exact HEAD 200 with a strong ETag
that matches the supplied write ETag, if present. The resource HEAD during policy discovery
and the final revalidation must see the same version. Confirmation also checks the containing
policy. If supplied, `observeEtag` receives the first strong validator before the policy checks,
and with a write ETag only when it equals that ETag (or a weak write ETag's opaque tag, which
cannot bind confirmation but still identifies the version), so a bound confirmation never reports
another version. Without a write ETag the observed validator is the only one there is, and it may
belong to a concurrent replacement: callers should not delete on it alone. Each confirmation has
a deadline (`confirmationTimeoutMs`, default 30 000) carried by its requests; at the deadline it
resolves `false` even if a request never settles. `confirmationTimeoutMs` must be an integer
from 1 to 2 147 483 647; any other value throws a `RangeError` when the checks are created.
Treat false or rejection as a refusal.

One verification, or one confirmation, reads each policy once, although the document and its folder
usually share most of them. Every write has a verification of its own before it and a confirmation
of its own after it, and a verification starts reading afresh after each folder it makes. On WAC an
existing document's own policy is read first, so the shared ones are read last, closest to the write;
on ACP the policies of every folder above are asked for together with it.

**Many documents side by side.** Each document is checked before and after its own write, however
many are under way. But when sharing opens in the middle, every write already sent lands in a place
that others can read until its confirmation fails: one document when a host stores them one by one,
as many as are under way otherwise. A host that accepts that can pass `shareReads: true`. Checks
that run together then share what they read, on one condition: every one of them had been asked for before the first of
those reads began. So nothing a check rests on is ever older than the check itself. One that
arrives later waits for the next round, for at most five seconds or a quarter of the confirmation
deadline, and then reads for itself. Verifications never share with confirmations, and two checks of
the same document never share. Checks that need the same missing folder wait for the one that
makes it.

**Rules above a CSS ACP pod.** CSS applies the member rules of every folder up to the server's
root, above the pod as well. The public root that CSS's `default.json` creates gives everyone Read,
Write and Control over everything below it once ACP is switched on, pods included. The owner cannot read those rules, so on a
CSS-dialect ACP pod that is not at its server's root a private verdict also needs an anonymous HEAD
of a random name in the pod to be refused (401 or 403): 404 or a success is reported as public Read,
anything else as `unknown`. The request uses `publicFetch` (default `globalThis.fetch`), once per
check or sweep. In Node, pass the guarded fetch you use elsewhere.

That request cannot see a rule above the pod for **every signed-in account** (`acp:AuthenticatedAgent`):
CSS answers a stranger 401 with or without one. Pass `signedInAbove` as well, which asks as the
owner for a random name in the folder that holds the pod:

```ts
const result = await checkOwnerOnlyAuto({
  storage, url, ownerWebId, signal, publicFetch,
  // `auth` is the pod-auth session; its `fetch` sends no credentials above the pod.
  signedInAbove: (root, signal) => auth.accessAboveStorage?.(root, { signal }),
});
```

| Passed | A rule above the pod for everyone | A rule above the pod for every signed-in account |
| --- | --- | --- |
| neither, or `publicFetch` alone | found | **not found: the pod can be reported `private: true` although any account on its server can read it** |
| `signedInAbove` too | found | found: `private: false`, reason `unknown` |

With `signedInAbove`, `private: true` needs the answer `"closed"`. `"open"`, `"unknown"`, `"none"`,
`undefined` (a session without the call) and a rejection all refuse with `unknown`, never with a
named reader: the owner cannot tell a rule for everyone signed in from one that names only them.
`"closed"` assumes that the 403 behind it was the server's access decision (see pod-auth's README). It
is asked after `publicFetch`'s request, once per check or sweep, and only where that one is asked.
Neither request shows a rule for one other person, app or issuer, or one that lets others write or
control but not read; only the server's operator can write those. `checkAudienceWithin` (for its
destination) and the destination checks take both options too. No caller in this repository passes
`signedInAbove` yet, so their answers are those of the first row.

WAC needs neither. It applies one ACL, the nearest, so once a document inside the pod decides, no
ACL above the pod can add to it, and a pod without any deciding document is refused.

`checkOwnerOnly` uses the same public `storage` and optional trusted `acpDialect: 'css' | 'ess'`
inputs as `createAccessClient`, plus `url` and `ownerWebId`. It follows advertised access
links within `storage.root`, including ESS query-addressed ACRs. WAC uses the resource's own
ACL or the nearest existing ancestor ACL's defaults after explicit 404s. ACP adds ancestor
member policies through the storage root. Containers also check their own member defaults;
this covers default access to newly stored children, without traversing existing children or
their overriding access documents. The walk is bounded to 64 resources, and each access
document to 1 MiB of streamed bytes and 10,000 quads; larger documents refuse with `unknown`.
Access documents are read with `storage.read` and parsed by `@jeswr/fetch-rdf`.

### Model and dialect: options, detection and `checkOwnerOnlyAuto`

```ts
checkOwnerOnly(options: OwnerOnlyOptions): Promise<OwnerOnlyResult>
// OwnerOnlyOptions adds `accessModel?: 'wac' | 'acp'` to storage, url, ownerWebId, acpDialect?
detectAccessControl(o: { storage; url; signal? }): Promise<DetectedAccessControl>
checkOwnerOnlyAuto(o: { storage; url; ownerWebId; signal? }): Promise<OwnerOnlyAutoResult>
isOwnerOnlyConflictError(error: unknown): error is OwnerOnlyConflict
```

- **Precedence.** An explicit `accessModel` wins over unknown or absent
  `storage.features.accessControl`. Features that positively name the other model are a
  contradiction and throw the conflict error below. `acpDialect` is always explicit and is never
  read from features.
- **WAC needs server evidence.** A document's vocabulary only shows what someone wrote: an ACP
  server (CSS-ACP) advertises its ACRs with `rel="acl"` too and accepts any RDF there, so a
  WAC-shaped owner-only document can sit beside a public ACP member policy. A WAC resource
  (discovered, explicit `accessModel: 'wac'`, and `checkOwnerOnlyAuto`) is therefore only shown
  private when storage-client reports a non-null `head.allow` for it: a well-formed `WAC-Allow`
  header whose `user` group grants every mode or a mode `public` lacks. Its modes are never
  trusted as permissions. A header showing only the anonymous view (`user` within `public`, e.g.
  `user="read",public="read"` on a publicly readable resource under reactive authentication)
  is no evidence, and neither is a missing header. Without evidence, `detectAccessControl` returns
  `undecided` / `no-wac-evidence`, and an owner-only ACL is refused: `checkOwnerOnly` with
  `no-wac-evidence`, `checkOwnerOnlyAuto` with `undecided`. The ACL is still read, and non-owner
  grants in it are reported as `non-owner` by both, so a public resource stays exposed (fail
  closed). A server that enforces WAC but sends no `WAC-Allow` therefore cannot be shown
  private.
- **Conflicts are errors.** `checkOwnerOnly` throws (the only thing it throws; all other
  uncertainty is a refusal) an error for which `isOwnerOnlyConflictError` is true, with
  `aspect` (`model` or `dialect`), `explicit` and `shown`, and only for callers that pass
  `accessModel`: when it contradicts positive discovered features, or what the access document
  shows (WAC authorizations versus ACP terms, an `acp:accessControl` link relation on an
  explicit WAC resource, or signs of the other server against the stated `acpDialect`). It never
  silently picks a side. A caller that does not pass `accessModel` never gets a throw: a
  discovered model or dialect the document contradicts stays a refusal
  (`unrepresentable`/`unknown`), as before. The message holds no
  document text. No error class is exported, so there is no mutable prototype.
- **Cancellation.** Both also take an optional `signal`, as `checkOwnerOnly` does: every HEAD and
  access-document read carries it, and once it aborts they reject with its reason, even when a
  request ignores it (and even when the cancelled request would otherwise read as a refusal).
- **`detectAccessControl`** never throws (apart from an aborted `signal`) and returns a closed result: `{ model: 'wac',
  accessDocument }`, `{ model: 'acp', dialect: 'css' | 'ess', accessDocument }` or `{ model: 'undecided',
  reason }`. It reads only what the package already trusts: the resource's `acl` /
  `acp:accessControl` link relation and the access document it names, through the storage
  view's revalidated, redirect-refusing HEAD/read, with the same 1 MiB, 10,000-quad, scope
  (`scoped` plus `storage.isWithinStorage`), validator and `@jeswr/fetch-rdf` parsing as
  `checkOwnerOnly` (the code is shared). It never uses host names or URL shapes (`.acr`,
  `?ext=acr`); the one server-side signal it requires is `WAC-Allow` for WAC (above). A resource without its own access document walks to the nearest ancestor's; an
  `acp:accessControl` relation whose document is absent is `no-access-document`. The model is the vocabulary the document shows, with the WAC evidence rule (WAC
  `acl:Authorization` versus ACP terms; both, or an ACP relation on a WAC document, is
  `mixed-models`). Both servers name modes `acl:*`, so an ordinary rule shows no ACP dialect. Who may change
  the rules does: `acl:Control` in `acp:allow` is `css`; `acp:access`, `acp:memberAccess` or
  `acp:accessMembers`, or an old `acp:Read`-style mode, is `ess`. When a document shows neither, the
  nearest folder above that shows one decides; both in one document, or none up to the root, is
  `ambiguous-dialect`. Reasons: `unsupported-protocol`, `no-wac-evidence`, `out-of-scope`, `no-permission`
  (401/403 on the resource or its access document: never reported as private), `unreadable`,
  `no-access-link`, `ambiguous-link`, `no-access-document`, `invalid-document` (wrong content
  type, malformed, oversized, bad validator), `mixed-models`, `unrecognised-document`,
  `ambiguous-dialect`. ACP is decided from its vocabulary alone (ESS also sends `WAC-Allow`); its
  evaluation examines every ancestor's member policies. CSS gives a new
  resource no ACR and applies the ancestors' member rules alone, so on the CSS dialect a missing
  ACR (revalidated 404) is judged by those; on ESS it yields `unknown`. This is a package-level detector over the storage view; the separate
  `accessModel({ fetch, storage })` of `./requests-solid` (raw fetch, `wac | acp | unknown`) is
  unchanged.
- **`checkOwnerOnlyAuto`** is a separate function, not an option, because its result carries extra
  fields and it needs neither `features` nor `acpDialect`. It detects, then runs the same check
  with the detected values as explicit options, and returns `OwnerOnlyResult & { detected,
  decidedBy?, evaluated }`. An undecided detection is `{ private: false, reasons: [{ subject:
  'unknown', modes: [], reason: 'undecided' }] }`, except that a `no-wac-evidence` detection
  whose ACL shows non-owner grants reports those (`non-owner`) with `decidedBy`/`evaluated`. If the document changes between detection
  and check it refuses (`unknown`) rather than throwing. `decidedBy` (the document that decided the *answer*, unlike
  `detected.accessDocument`, which decided the *model*) is the effective ACL for WAC
  (the resource's own, or the inherited ancestor's), for ACP private the resource's own ACR, and
  when exposed the document holding the first non-owner rule; `evaluated` lists every access
  document read, nearest first.

### WAC code on a pod with ACP: `createWacView`

`createWacView({ fetch, root, publicFetch })` returns a `fetch` for code that reads and writes
access rules as WAC documents. On a server with WAC it changes nothing. Where the server links an
ACR (`Link: <x.acr>; rel="acl"`), the link becomes `x.acl` and that address answers with WAC:

- **Reading** gives the resource's own rules together with what the pod's folders above pass on,
  because ACP adds rules up. The ETag covers both.
- **Writing** needs an ETag the view has shown (or `If-None-Match: *`), answers 412 when the
  resource's rules or those of a folder above have changed since, and stores an ACR with the same meaning.
- **Folder rules read a moment ago.** A reading may use what the folders above gave up to two seconds
  before, because one action checks many resources in the same few folders. So a change made on another
  device can show that much later, in the ETag too, and a check just before a content write can miss it:
  check again after the write, as you must anyway, because access can change in between. Writing an access document always reads the folders again, and the
  first reading after any write through the view does too. Pass `changes`, a counter of the writes
  that go to the pod another way, to end it after those as well.
- **Refusing.** What either model cannot say exactly is refused rather than approximated: ACP deny
  rules, client, issuer or credential conditions, WAC groups and origins, and removing access that a
  folder above gives. So are rules for a missing resource when nothing says where they belong. The
  call rejects, and `wacViewRefusal(error)` gives the reason.
- **Above the pod.** Where the folders above let everyone in, the view refuses with `open`: nothing in
  such a pod can be kept private. It asks with `publicFetch`, which must carry no credentials. What
  those folders give to signed-in or named people, or to everyone without Read, cannot be seen from
  the pod and is not shown. (`signedInAbove` belongs to the owner-only checks; the view has no such option.)
- **Co-owners.** Someone with Control from a folder keeps a rule of their own on each item whose rules
  are written, as when WAC code copies a folder's rules. Removing them from the folder does not remove those.

### Inheritance, as implemented

A WAC resource's own ACL decides when it exists, and only a revalidated 404 for its address means absent.
Otherwise the nearest ancestor ACL decides and only its `acl:default` rules apply; its
`acl:accessTo`-only rules are ignored for descendants, and an ancestor ACL with no applicable
`acl:default` refuses (`unknown`) rather than reporting private. This was already how
`checkOwnerOnly` behaved; this change pins it with tests and reports which document decided.
One bug fixed: this package's own writer marks rules copied from an ancestor ACL with
`pod-access#materializedFrom`, and the strict reader refused such an ACL as an unknown
construct, so a pod shared through `./roles` could never be reported as exposed (only as
unrepresentable). The marker has no access semantics and is now accepted.

### What private means and does not mean

`private: true` means: at the moment of the read, the access document that governs this resource
(and, for ACP, every ancestor's member policy up to the `pim:Storage` root) was fetched, parsed
without unknown constructs, and grants no mode to anyone but the exact `ownerWebId`: no public
or authenticated class, no other agent, no group, no origin- or client-scoped rule; inherited
and default rules that apply to this resource are included, and a container's own member
defaults are included.

It does not mean: that nobody else can read the bytes (server administrators, the server
operator, backups, and any process holding a credential for the owner can); that the answer
holds after the check (it is a read-time observation, not a lock; re-check before relying on it
for a later write); that existing children are private (only the container's and ancestors'
rules are inspected; a child with its own more permissive ACL is not examined); that the model was right when the server gave no evidence (WAC is only
assumed with a `WAC-Allow` header); that the caller can see the truth (the answer is only
meaningful when the caller holds Control, because a server that hides an ACL from callers
without Control by answering 404 would send the walk to an ancestor; CSS answers 403); that a
denial
or exclusion protects anything (they never cancel a reported grant); or that anything unknown is
fine: unreadable, forbidden, oversized, mixed-model, unrecognised or unrepresentable documents
are never private. `undecided` and `private: false` therefore mean "not shown to be private",
not "shared".

<!-- AUTHORED-BY Claude Opus 5.5 -->
Policies above `storage.root` are never examined, and `storage.root` is caller-supplied (apps
may build a storage client over a sub-root). So whenever the walk reaches `storage.root`, its
revalidated HEAD must advertise `Link: <http://www.w3.org/ns/pim/space#Storage>; rel="type"`;
otherwise the check refuses with `not-storage-root`. ACP always reaches the root, so ACP checks
need a storage client rooted at the real pim:Storage. WAC reaches it only when no nearer ACL
exists, because the nearest existing ACL is authoritative.
Each access document is read in one revalidated GET and needs a usable ETag; missing or unusable
validators refuse with `unknown`, so stale cached RDF cannot establish privacy. Only a
revalidated 404 on WAC permits inheritance.

Every non-owner grant is refused, including partial modes such as Control-only, Write-only,
Append-only and public Read+Append. Write implies Append in the offline readers' diagnostics.
Groups and conditional non-owner grants are refused without fetching their identifiers.
Denials and exclusions never cancel a reported grant. Owners may hold any supported modes.
Unknown modes (including Solid Delete), legacy WAC defaults without an established dialect,
unknown constructs, parser complexity limits, unsupported ESS matcher shapes, any omitted
ACP grants, and an `acl:accessTo`, `acl:default` or `acp:resource` target that names the checked
resource only after URL normalisation (scheme or host case, default port) return `unrepresentable`. Empty or unreadable documents, missing ACRs, discovery
failures and network errors return `unknown`; a WAC 404 permits inheritance only if a readable
governing ACL is found. LWS and unavailable/none access models return `unsupported-model`.
This intentionally conservative check can refuse policies that are actually private.

This is a read-time observation of the advertised access documents. Concurrent policy changes
can race a later write; it does not establish the caller's ability to write, validate server
enforcement, or promise transactional protection for existing descendants.

## Solid discovery and conditional edits

The client discovers the associated access document from HEAD: `rel="acl"` for WAC and ACP.
ACP also accepts `rel="http://www.w3.org/ns/solid/acp#accessControl"`. It requires exactly one scoped
link and an existing readable RDF document. It does not guess a suffix, walk parent ACLs,
or create missing access documents: installing an own ACL can replace inherited protection.
See the [WAC discovery rules](https://solidproject.org/TR/wac#acl-link-relation) and
[ACP authorization graph](https://solid.github.io/authorization-panel/acp-specification/index.html#authorization-graph).

Edits clone the complete dataset and call `storage.writeRdf` with the access document's ETag,
preserving unrelated RDF. Missing/empty/wildcard validators fail with `precondition-required`;
412 conflicts propagate without retry. Missing, unreadable or unparsable documents propagate
their storage errors. A share or revoke refuses with `forbidden` (403) before reading the access
document only when `allow` is non-null and lacks Control: storage-client reports a non-null
`allow` only for an identified requester's own `user` modes. Authentication is reactive
(anonymous first, upgraded only on a 401), so a publicly readable resource's HEAD is answered
anonymously; storage-client reports that anonymous view as `allow: null`, which never refuses.
The server then authorises the ACL read and the conditional write. Server 401/403 errors propagate unchanged
as `forbidden`. Named graphs and unexpected 304s are rejected.

## Solid grants

Each `share` creates a new independent authorization or policy and returns its IRI in `id`.
A supplied `grant.id` never updates an existing grant. Agents may be a WebID string,
`{ public: true }`, `{ authenticated: true }`, or (WAC only) `{ group: groupIri }`.
Solid supports `read`, `write`, `append` and `control`; `delete` is LWS-only. Purpose and
expiry constraints return `unsupported` on Solid. Mode lists round-trip explicitly without
adding implied modes.

WAC uses `AclResource`/`Authorization` from `@solid/object`. With `inherit: true` on a
container it writes both `acl:accessTo` and `acl:default`. Listing and revocation return
`unsupported` for matching legacy `acl:defaultForNew` rules, including rules without modern
targets: NSS can activate these inherited grants, and the sharing client has no trusted WAC dialect.
Legacy defaults for other targets are preserved. ACP requires an explicit trusted
`acpDialect: 'css' | 'ess'` assertion; absent or unknown dialects return `unsupported` before I/O.
Never infer the dialect from editable access RDF, hostname guesses, or capability diagnostics.
Mode activation and serialization reuse the offline translation core: CSS and
ESS both use `acl:*` modes. ACP uses one AccessControl, Policy and Matcher per grant,
with `acp:allOf` matching a single agent. ESS resource Control is inactive, so sharing Control
on ESS is `unsupported`; its ACR access policies require a richer editor.
Inheritance links the control through both `acp:accessControl` and `acp:memberAccessControl`.
Inherited entries here mean defaults on this document; ancestor grants are not resolved.
ACP roots shared by the requested resource and other resources return `unsupported`.
Documents with potentially active grants on foreign roots also return `unsupported`, for both
`acp:accessControl` and `acp:memberAccessControl`, including controls shared with a local root.
Foreign-root placement validation reuses the translation reader before listing or any edit;
revocation cannot succeed after merely unlinking local controls while foreign grants remain active.
Every `acp:resource` association must be an IRI, otherwise the document returns `invalid-response`.
Resource-less roots are accepted only for a typed canonical ESS ACR subject. Resource-less
fragment/blank roots, ACR-self resource bindings, and `acp:access`/`acp:memberAccess` policies
return `unsupported` for listing, sharing and revocation, even when another root could be edited.
Revocation never reports success after silently ignoring those potentially active Control grants.

`revoke` accepts a `RevocationKey`: an authorization/policy IRI, an agent/group IRI,
`{ public: true }`, or `{ authenticated: true }`. Selectors revoke all matching grants,
including blank-node rules that have no stable id. For example,
`await access.revoke(resourceUrl, { public: true })` removes public grants.
A matching rule id takes precedence over the same IRI used as an agent. WAC retains co-agents,
co-selectors and unrelated resource targets; agent or selector revocation on a rule shared
with other targets is `unsupported`. ACP unlinks this resource's control, retaining definitions that other resources
may reference. Revoking one policy of a multi-policy control is `unsupported`. No matching
grant means no write. Public/authenticated grants can also be revoked by their returned ids.
Malformed selector keys fail before storage operations.

Listing never flattens unsupported conditions into unconditional grants: WAC origins/unknown
conditions and ACP deny/anyOf/noneOf/multiple matchers or conditional matchers return
`unsupported`. Malformed typed RDF returns `invalid-response`.

On Solid, `effective(url)` reads only `storage.head(url).allow`. It returns `null` when unavailable,
including a publicly readable resource answered to the anonymous first request of reactive
authentication (its WAC-Allow describes the anonymous caller, so storage-client reports null),
otherwise `{ me, public: [] }`. The storage interface exposes only caller modes, so an empty
public list means **unknown**, and is not evidence that anonymous access is denied. It does
not infer public access from the caller's permissions or from access-document contents.

## LWS grants and requests

Pass the canonical storage identifier (`description.id` from `createPodClient`) explicitly;
LWS storage identifiers can differ from `storage.root`. Supply `identity` as a synchronous
callback returning the current caller's identifier, or `null` when signed out. Authentication
and transport remain in storage-client; pod-access does not inspect tokens or fetch directly.

```ts
const access = createAccessClient({
  storage,
  storageId: description.id,
  identity: () => currentCallerIdentifier,
});
const submitted = await access.request({
  target: resourceUrl,
  agent: 'https://id.example/agent',
  modes: ['read'],
  purpose: 'https://purpose.example/collaboration',
  expires: new Date('2030-06-09T10:00:00Z'),
  inbox: 'https://id.example/agent/inbox/', // optional notification destination
});
const requests = await access.requests();
const grant = await access.share(resourceUrl, {
  agent: requests[0].agent,
  modes: ['read'], // the controller explicitly chooses the approved scope
  purpose: requests[0].purpose,
  expires: requests[0].expires,
}, {});
await access.revoke(resourceUrl, grant.id!);
```

The [LWS Access Profile](https://w3c.github.io/lws-protocol/lws10-core/#access-profile)
uses `application/lws+json`, the LWS context, and an `access[]` envelope containing
`AccessPolicy` objects. `@jeswr/solid-odrl` builds the policy; pod-access projects the builder's
JSON-LD to that compact envelope. No remote context is fetched. `purpose` becomes an `eq`
constraint; `expires` becomes an inclusive `dateTime lteq` constraint with an ISO timestamp.

| SDK mode | LWS action |
| --- | --- |
| `read` | `read` |
| `write` | `modify` |
| `append` | `create` |
| `delete` | `delete` |
| `control` | `unsupported` |

Modify and delete remain independent. The ODRL builder's add-only `append` action is projected
to LWS `create`; it never becomes `modify`. Agents may be HTTP(S) identifiers or `{ public: true }`
(FOAF Agent). Groups, authenticated selectors, inheritance and Control return `unsupported`
before writes. All identifiers must be clean absolute HTTP(S) URLs without credentials.
Targets match exact resource identifiers; no ancestor or wildcard access is inferred.

Services come from available `features.accessGrants` / `features.accessRequests`, including an
endpoint and the advertised `https://www.w3.org/ns/lws#AccessProfile` profile. Grant operations
also require `accessControl` to advertise `odrl-grants`. Request services work independently of
grant discovery. Endpoints, listing members, resource targets and returned Locations must pass
`storage.isWithinStorage`; no external service is fetched through another transport.

`requests()` returns `AccessRequest` values (`AccessGrant` plus `target` and optional `inbox`). The
server-assigned resource URL is `id`. Listing follows storage-client pagination, reads each
record and preserves purpose/expiry. A multi-policy or multi-target envelope produces separate
entries sharing one `id`. Unrepresentable target matchers, constraints, context overrides,
unknown policy fields and malformed documents fail closed instead of becoming unconditional
grants. Only purpose `eq` and expiry `lteq` constraints fit the current API; other constraints
return `unsupported`. Date strings require a timezone, a four-digit year and at most millisecond precision.

For display, `createAccessClient(...).requests({ allowPartial: true })` returns an
`AccessRequestListing` with `{ requests, partial, issues, truncated }`. Each decoded envelope
contributes all its entries. A malformed envelope contributes none, even if some policies
inside it are valid. This option uses the same bounded reader as `listLwsRequests` below.
Pass a definite `storageId` to the factory to get the `AccessClientWithListings` overload
in TypeScript. The original `AccessClient` interface and no-argument strict array API stay
available. Raw requests describe what was asked for. Use
`listLwsRequests` and `decideLwsRequest` for role-based approval and its additional checks.

Revocation resolves ids/agent selectors against the advertised grant listing; it never deletes
an arbitrary URL supplied as a key. It requires each record's non-wildcard ETag and uses a
conditional DELETE without retry. Before any deletion it validates all selected envelopes;
revoking a record that also targets another resource, or revoking by agent when it includes
co-agents, returns `unsupported`. No match means no deletion. Server errors propagate unchanged;
a later deletion failure can leave an earlier deletion completed.

LWS `effective()` summarizes only active grants for the current caller plus public grants.
It excludes expired grants and purpose-constrained grants because this method has no asserted
purpose. An absent/anonymous identity, or an identity change during the read, returns `null`.
An empty result does not account for implicit controller privileges or other server policy;
the server remains the authority for actual access decisions.

The sharing API uses `AccessGrant` (`agent`, an explicit mode array, optional purpose/expiry/id).
The existing `Grant` export remains the neutral translation rule (`who`, a mode Set, scope and provenance).
These types serve different APIs; translation mode implication does not change the sharing client's explicit modes.

## Notification delivery and reading

Notification delivery lives at `@jeswr/pod-access/notify`:

```ts
import { assignmentAnnounce, createInboxManager, createNotify } from '@jeswr/pod-access/notify';

const notify = createNotify({
  fetch: auth.fetch,
  webId: auth.webId,
  // Required. Refuses an inbox inside the sender's own storage, whatever the recipient's profile says.
  ownStorageRoots: [storageRoot],
});
const result = await notify(assigneeWebId, {
  ...assignmentAnnounce(task, tracker, assignerName, title),
  actor: senderWebId,
});
// { delivered: boolean, inbox: string | null,
//   reason?: 'no-inbox' | 'forbidden' | 'lws-no-ldn' | 'network' }
```

Activities support `Announce`, `Offer`, `Accept`, `Reject`, `Create`, `Invite` and `Update`;
`actor` is required, with optional `object`, `target`, `summary` and `content`.
The client binds `actor` to the authenticated `webId` supplied at construction and refuses
mismatches as `invalid-actor`. It builds a typed RDF/JS dataset and serializes with n3.Writer
as `text/turtle`, using the named `<#it>` activity subject so receivers can reference it
relative to the stored notification URL. HTTP 415 retries once with context-free
`application/ld+json` serialized from the same RDF dataset, retaining `@id: "#it"`. Non-HTTPS optional object/target
links are omitted. Issue drafts include PROV-O attribution and generation time.
Delivery failures resolve as values: `no-inbox`, `lws-no-ldn`, `invalid-target`,
`profile-unreadable`, `forbidden` (inbox 401/403), or `network`. HTTP failures retain `status`.

Builders return templates without actor: `shareNotification(resource, role)` announces a share
with summary `Shared with you as {role}`; `assignmentAnnounce(task, tracker, assignerName, title)`
announces the task with tracker target and summary `{name} assigned you '{title}'`;
`mentionNotification(annotation, document)` creates an annotation with the document target;
`roomInvitation(room)` offers a room. `issueAnnounce(issue, recipient, summary)` preserves
an issue event's recipient target and app-provided summary in an Announce draft.
These helpers do not modify grants or resource data.

Notifiers and readers cache positive and missing-inbox discovery for ten minutes, sharing concurrent
profile reads when fetch, pinningFetch and clock identities match. Transient failures are retried. Caches hold at most 256 exact WebIDs and belong
to one caller/session: supply fresh transport wrappers on account changes. `clock` is injectable for tests.

Known LWS recipients should be identified by `recipientProtocol: webId => 'lws'`; this returns
`lws-no-ldn` without network requests. An `application/lws+json` profile response also returns
`lws-no-ldn`. Unknown recipients are treated as WebIDs; the sender's protocol is irrelevant.

Profile and inbox destinations must be public HTTPS without URL credentials; inbox fragments
and ambiguous inbox assertions are refused. The caller transport must honor `redirect: 'manual'`.
All redirects are refused, bodies are capped at 256 KiB, and requests have an eight-second deadline.
Node hostname targets require an authenticated `pinningFetch` explicitly asserted to pin DNS,
in addition to `fetch`; ordinary pod-auth fetch is not silently treated as pinned. Browsers cannot
pin DNS and use guarded-fetch's browser policy. Activity IRIs currently require HTTPS.

React applications can use `useNotify()` from `@jeswr/suite-sdk` under `PodAuthProvider`; it
supplies the current actor/fetch and resets the cache on identity changes.

`createInboxReader({ fetch, pinningFetch?, clock?, maxItems?, onTruncated?, remember? })` at the same `./notify` subpath
is a thin browser-safe reader wrapper. `inbox(webId)` discovers the owner's inbox or returns
null (including LWS profiles). `list(inboxUrl, { signal? })` returns `InboxNotification[]`,
newest first with undated items last and URL ties deterministic. Items carry `url`, `type`
and optional `actor`, `object`, `target`, `summary`, `content`, `name`, `published` (ISO string, the
sender's claim) and `received` (when the inbox's server recorded it). `inboxNotificationDate(item)`
is the date to order and show an item by: `received`, else `published`, never later than now.
The parser requires an ActivityStreams property (including actor, object, summary, content,
published or legacy name) or an ActivityStreams/LDN type. Unrelated self-describing RDF is
skipped; unknown types with recognizable properties remain readable, including blank-node
activities. Legacy names and valid untyped publication dates are retained. `includeUnknownActivities: true`
keeps even empty readable RDF as unknown notifications (Issues opts in); the fallback label
does not assert an ActivityStreams type IRI. `listPage(inboxUrl, { signal? })`
returns `{ notifications, members, truncated }`: `members` includes all eligible direct children read before the byte ceiling,
and `truncated` reports whether the listing exceeded the byte or item ceiling, even when
individual fetched members could not be read.

Reads use the delivery transport's HTTPS, redirect, byte and deadline guards. At most
`maxItems` direct children (default 50, non-negative safe integer up to the exported `MAX_INBOX_ITEMS` of 500) are fetched in listing order,
or with `newestFirst: true` newest first by the listing's own dates, with concurrency at most six. Foreign, outside-container, nested, query/fragment and
encoded-slash members are never dereferenced; unreadable members are skipped. Container
404 or RDF parse failures return `[]`; 401/403 and other container failures reject. Abort rejects
with `AbortError` and stops new work. `onTruncated(listed, read)` is called once per `list` or
`listPage` whose container holds more eligible children than `maxItems`. `createNotifyFetch({ fetch, pinningFetch? })` exposes
the same transport for notification-linked foreign resources.
`remember: true` makes later listings fetch only children the reader has not read, `maxItems` at a
time, so a large inbox is read a page per listing (see solid-agent-notify's README). It also refuses a final response
URL different from the requested document if a caller transport ignored manual redirects.
`createInboxDiscovery({ fetch, webId?, ownStorageRoots? })(webId)` returns `{ inbox, reason?, status? }`
so an app can tell an unreadable profile (`profile-unreadable`, `network`) from a missing inbox.
Pass the session `webId` to readers: it partitions the shared ten-minute discovery cache by account.

`createInboxManager({ webId, storageRoots, fetch, pinningFetch?, clock?, maxItems? })`
discovers the owner's inbox, returning `null` if absent or outside the active storage roots
(or query-addressed or equal to a storage root). Supply trusted roots from the authenticated session. The returned
`{ inboxUrl, list, listPage, markRead, dismiss }` pins all writes to direct children of that inbox:

```ts
const inbox = await createInboxManager({
  webId: auth.webId, storageRoots: [storage.root], fetch: auth.fetch,
});
if (inbox) {
  const [notification] = await inbox.list(); // each also has read: boolean
  if (notification) {
    await inbox.markRead(notification.url);
    await inbox.dismiss(notification.url);
  }
}
```

`findOld({ isRead, now?, signal? })` and `clear(urls, { signal? })` delete old news. `findOld` reads only the
children `isRead` accepts and returns the assignments and mentions, worded as this suite sends them,
whose date is over `OLD_NOTIFICATION_DAYS` (90) ago. Everything else is never returned: access
requests, invitations, shares and answers in any app's words, anything with a message (`content`),
and unknown or undated items. A new kind of notice stays until `isNews` recognises it. `clear` reads
each one again, keeps it if it now names a policy, a request, an `Offer` or a second activity, and
deletes the version it read (`If-Match`); it returns `{ cleared, kept }`. Give `isRead` the owner's own record, never a
sidecar: a sender can create those. Deleting can't be undone, so ask first.

`shareDetails(item)` gives the `role` (and the quoted `name`) of a share notice in either form the
suite sends, or undefined; `notificationKind` uses it.

Read state is advisory: a listed, exactly named same-container `<notification>.read.ttl`
sidecar marks its notification read, whatever the sidecar contains. Contents are not fetched;
legacy markers without an actor keep working. A sender with append access can create the
sidecar for its own notification, including one claiming the public owner WebID as actor,
and make that notification appear read. Read state must never gate security decisions.
Encoded filename aliases do not match. Sidecars do not consume the notification fetch budget.
Names containing a literal percent sign remain ordinary notifications.
The manager fetches up to `MAX_INBOX_ITEMS`, sorts newest first, then applies its optional
display `maxItems` (default the package maximum). `listPage()` returns notifications and
`truncated`; apps must surface that flag, since a bounded listing may omit newer items.
Listing overflow retains complete RDF statements already read and sets `truncated: true`;
individual notification bodies still fail at 256 KiB.

Mark-read PUT and notification DELETE are unconditional, idempotent operations: they do
not merge existing data and require no HEAD or ETag. Dismissal tolerates 404 and cleans up
its sidecar best effort. Strong ETag preconditions remain required for read-modify-write
operations elsewhere in this package. Only direct notification children of the owner's
inbox are valid mutation targets; read markers cannot be supplied as notification targets.
Dot-prefixed names and `.acl`/`.acr`/`.meta` suffixes are excluded from mutations and listings;
LDP containers are never parsed as notifications, including the unknown-activity fallback.
Foreign/outside/nested/query/fragment/credentialed/encoded-delimiter targets fail before I/O.

Production delivery permits public HTTPS on port 443 only. All branches reject single-label
hosts, empty DNS labels, trailing dots, private/reserved IPs, userinfo and redirects.
Own-storage GET/HEAD may use any HTTPS port when `ownStorageRoots` comes from the trusted
session. The manager also permits direct-child marker PUT and notification/marker DELETE
on that same own-storage port; foreign requests and POST retain port 443. `devLoopback: true`
is an explicit app opt-in for HTTP(S) on exactly localhost, 127.0.0.1 or [::1], on any port;
it never permits general HTTP or another private host. Issues enables it only when the app
is a development build served on one of those loopback hosts. The exported
`isLoopbackHostname(hostname)` shares the exact host policy with apps. Node public hostnames still require DNS pinning;
browsers retain the documented DNS limitation.

`notificationKind(notification)` classifies builder round-trips as `share` (Announce with
summary starting `Shared with you as `), `assignment` (Announce with target), `mention`
(Create with target), `invitation` (Offer), or `other`. Share summaries take precedence
when an Announce also has a target. React consumers use `useInbox()` from suite-sdk.

`projectInbox<T>({ reader, webId, kind?, normalise, limit?, signal? })` shares
inbox discovery, kind filtering, projection and newest-first de-duplication. `normalise(item)`
returns `{ key, value }`, where the key identifies the offered resource; null, empty keys and
validation exceptions discard malformed items, and a normaliser drops resources the caller has
already accepted. Omitting `kind` projects every notification kind, as the shell's mixed tray
does; Chat passes `kind: "invitation"`. A `normalise` that
throws drops that item by design, programming errors included, so keep projections small and
tested. The reader's ordering decides duplicate winners. `limit` defaults to 50 and must be a
non-negative safe integer; zero performs no I/O. Missing inboxes return empty. With this
package's `createInboxReader`, every profile discovery failure (network, 401/403, 5xx or an
unparseable profile) is indistinguishable from a missing inbox and also returns empty; an
inbox listing 404 or unparseable container returns empty, and other listing failures
(401/403, 5xx, network) propagate. A custom reader whose `inbox()` rejects propagates that error.
Cancellation is checked before/after each await and projection, including transports that
ignore abort. Reuse one reader per client/session.

`withAbortSignal(fetch, signalOrGetter)` combines the caller's lifetime with each request's
signal (including the guarded transport's deadline), checks cancellation before I/O and fences
late responses. A getter supports committed session fences and superseding refreshes without
replacing the reader's cached transport. Supply this wrapper to readers to cancel discovery too.

## Offline policy translation

```ts
import {
  assertNotWider, readWac, scopePolicy, translatePolicy, unionPolicies, writeAcp,
} from "@jeswr/pod-access";

// Parse RDF with @jeswr/fetch-rdf using the access document URL as baseIRI.
const source = readWac(dataset, sourceResource, sourceAclUrl, "css");
const context = {
  resourceUrl: sourceResource,
  sourceOwner,
  targetOwner,
  targetImplementation: "css",
  groups: new Map(),
} as const;
const sourceResourcePolicy = scopePolicy(source, "resource");
const sourceMemberPolicy = scopePolicy(source, "members");
const resource = translatePolicy(sourceResourcePolicy, "acp", context);
const members = translatePolicy(sourceMemberPolicy, "acp", {
  ...context,
  scopeId: "members:",
});
// Review resource.report and members.report; prove each translated component in its own scope.
assertNotWider(sourceResourcePolicy, resource.policy, context);
assertNotWider(sourceMemberPolicy, members.policy, context);
// Translation returns resource-normalized rules. Restore member scope before serialization.
const policy = unionPolicies(resource.policy, {
  grants: members.policy.grants.map((rule) => ({ ...rule, appliesTo: "members" })),
  denials: members.policy.denials.map((rule) => ({ ...rule, appliesTo: "members" })),
});
const turtle = await writeAcp(policy, targetResource, targetAcrUrl, "css");
// Before persistence, also prove the complete effective target resource and member policies,
// including owner access, retained target rules, and ancestor controls, against their source scopes.
```

The root entry point exports:

- `readWac` / `writeWac`, `readAcp` / `writeAcp`, `AcpDialect`, and `isPolicyTooComplex(error)`.
- `translatePolicy`, `TranslationContext`, `reportItem`, and `optionDescriptions`. Report IDs,
  explanations, options, and default decisions retain Pod Migrator's behavior. Translation scopes
  output to the resource and requires normalized input; callers select scopes and restore member
  scope explicitly.
- `emptyPolicy`, `scopePolicy`, `unionPolicies`, `ownerPolicy`, `effectivePolicy`,
  `effectiveMembers`, `assertNotWider`, `policiesEqual`, `ProofContext`, and `subjectKey`.
- The extracted policy/report types and shared RDF helpers (`ACL`, `ACP`, `RDF`, `FOAF`,
  `modes` (a frozen copy), `modeIri`, `readModes`, `safeIri`, `serialize`, `parent`).

`@jeswr/pod-access/testing` remains reserved and exports nothing.

In-process callers are trusted code. Internal mode lists are private and frozen, and public
offline exports expose no reader or error classes, so one caller cannot alter another caller's proof
through exported state or helper prototypes. Returned policies and reports are caller-owned.
Patching shared JavaScript built-ins or dependencies directly is outside this trust boundary.

Server dialects are trusted caller assertions, never inferred from editable RDF. An ESS source is read
as Inrupt's client writes it: `acl:*` modes, `acp:anyOf` matchers, management through `acp:access` on the
ACR or on one of its access controls, and an ACR without a type or `acp:resource`. Policies nothing links
to, and matchers that name nobody, have no effect; rules kept in another document, or on a node the ACR's
own address does not lead to, refuse. `acp:accessMembers` counts for denials only and its grants are
reported. Clauses that only
an access grant can satisfy are reported with `accessGrant`, and conditions on the source or target owner's
own access are dropped without a report item, because the owner has full access anyway. With
`dropSourceOwner`, for a person who stops using the source WebID, that WebID gets nothing in the target.
Source readers
retain conservative permissions; target readers use the widest established interpretation and refuse
unsupported restrictions. Non-CSS ACP targets must fit the closed target allowlist. Unsupported
conditions and denials retain the migrator's narrowing decisions; group expansion needs an explicitly
supplied, publicly readable membership snapshot. Writer output alone does not prove migration safety:
callers must retain owner access, validate decisions, prove effective resource and ancestor policies,
and protect persistence with scope checks and reviewed validators.

Run from the workspace root:

```sh
pnpm --filter @jeswr/pod-access run lint
pnpm --filter @jeswr/pod-access... run build
pnpm --filter @jeswr/pod-access run typecheck
pnpm --filter @jeswr/pod-access run test
```

Package tests require 100% branches, functions, lines, and statements, including adversarial target
shapes, malformed RDF, dialect-specific denials, symbolic proof limits, and writer failures.
The migrator retains its end-to-end engine regression and dialect matrix tests.
Tests also cover the reserved testing entry point, notification builders and a byte-snapshotted
assignment delivered through the real notifier and a fixture fetch. Sharing tests use the public
memory storage backend with a HEAD link seam, independent RDF fixtures and byte snapshots;
no live service is needed. Run `pnpm run gate` after the package checks.

<!-- AUTHORED-BY Codex -->
<!-- AUTHORED-BY Codex GPT-6 -->

`@jeswr/pod-access/roles` exports `rolesToModes`, `modesToRole`, `grantsWithRoles`,
`readGrants`, `readAccessModes`, `setGrants`, `addGrant`, `removeGrant`, `removeCopiedGrants`,
`movePreservingAccess`, `isRoleError`, `isGrantableTarget`, `isSealed`, `isSecuring`, `sealAccess`,
`unsealAccess`, `sealDataset`, and
their documented types (`Role`, `ResourceKind`, `AgentRef`,
`RoleGrant`, `GrantSnapshot`, `RoleModes`, `RoleContext`, `RoleError`, `RolesOptions`,
`GrantMutationOptions`, `SetGrantsOptions`, `SetGrantsResult`, `PrincipalModes`,
`AccessModesSnapshot`, `RemoveCopiedGrantsOptions`, `RemoveCopiedGrantsResult`,
`RemoveCopiedGrantsCursor`, `ShareDelivery`).
For LWS it adds `readLwsGrants`, `setLwsGrants`, `listLwsRequests`, `decideLwsRequest`,
`dismissLwsRequest`, `readLwsRequest`, `MAX_LWS_REQUESTS` and their types (`LwsRolesOptions`, `LwsGrantSnapshot`,
`LwsSetGrantsOptions`, `LwsSetGrantsResult`, `LwsKeptGrant`, `LwsRequestListing`,
`LwsRequestEntry`, `LwsRequestedTarget`, `LwsDecision`, `LwsDecideOptions`, `LwsDecisionGrant`,
`LwsDecisionResult`). The LWS decision is deliberately not called `decide`, which is the Solid
pipeline in `./requests-solid`; see "LWS roles and access-request decisions" below. It does not
change the offline root API.

<!-- AUTHORED-BY Claude Opus 5.5 -->
`readAccessModes(url, options)` returns `{ url, resource, members, governedBy, version }`: every principal's
raw modes (`{ agent, modes }`, Write implying Append), including principals whose modes map to no
role (Append only, Write without Read, Control without edit), which `readGrants` omits. Use it,
not the role projection, for security checks such as "only the owner can change this".
`resource` is the effective policy of the resource itself (its own document, else the nearest
ancestor's inherited rules); for a container URL `members` is what its members inherit (its own
member-scope `acl:default` rules, else the inherited ones), and it is empty otherwise. It never
refuses a folder whose scopes differ (it reports both), but refuses conditional policies like
`readGrants`. `governedBy` is the resource whose own WAC document applies (`url` itself, or the
nearest ancestor it inherits from; `null` when none does; `url` under ACP), so a caller can insist
that a document inherits its folder's access instead of carrying its own. Its `version` equals
`readGrants`' token for the same options, so it can guard a later `setGrants`
(`expected: { [url]: version }`).

`sealAccess(url, options)` marks `url`'s OWN access document with the caller's seal
(`<doc> pa:sealedBy <webId>`, `pa:` = `https://jeswr.org/ns/pod-access#`), conditionally on its
ETag and keeping every other statement; `isSealed(url, options)` reads it, counting only the
caller's seal on the resource's own document (never an inherited one); `unsealAccess` removes it
(a no-op without an own document). Changing a seal needs a strong ETag on the access document
(`precondition-required` otherwise, including for a weak `W/` validator). Only an agent with
Control on the resource can write the seal, so it records that an agent with Control wrote the named
WebID's seal, not that the named WebID wrote it: treat it as the owner's verification of what the
resource governs (for example that a folder was empty when it was made owner-only) only where the
owner alone holds Control. Seal last, after that verification, so a failure part-way
leaves the resource unsealed. Role edits keep the seal: unseal before widening access. An editor
that rewrites the access document without unknown statements drops the seal, so treat "unsealed"
as "ask the owner", never as "delete".
`sealDataset(dataset, documentUrl, webId, sealed?)` adds or removes the same statement in an
access document built offline (such as a seeded demo pod).

`setGrants(urls, grants, { ..., securing: true })` also writes the caller's securing mark
(`<doc> pa:securingBy <webId>`) into each own access document it writes, in the same conditional
write as the policy (a document that would otherwise be unchanged is written to add it), so no
state has the new policy without the mark. It records that the owner started securing the
resource from access others held and has not sealed it yet, so what the resource governs was
written, at least in part, by others. `isSecuring(url, options)` reads it like `isSealed` (the
caller's mark on the resource's own document only). Sealing (`sealAccess`, `sealDataset`) removes
the caller's mark in the same write; role edits and `unsealAccess` keep it. Only an agent with
Control on the resource can write or remove it. Like the seal, the mark is an unknown statement to
other editors: an external ACL editor that rewrites the document without unknown statements drops
it, and the resource then reads as unmarked (a caller such as suite-groups falls back to its
generic "unverified, ask the owner" warning instead of refusing Keep).

`isGrantableTarget(target, storage, reserved?)` is the shared check behind request approvals:
false for anything outside storage, the storage root (with or without its slash), `settings/` and
any extra top-level folder named in `reserved`, with everything under them, `.acl`/`.acr`/`.meta`
documents, queries, fragments, empty segments, path parameters (a raw `;`, including `..;/`;
an encoded `%3B` is a literal character and allowed), ambiguous percent-encodings and Windows
aliases (a segment ending in a dot or space, raw or `%20`, and `::`), compared case-insensitively
by decoded path. It also refuses a target that is not already in its serialised form
(`new URL(target).href`) and any userinfo in the target or `storage`, so it is safe on its own
without scoping the target first.

```ts
import { readGrants, setGrants } from "@jeswr/pod-access/roles";

const options = { fetch: authFetch, webId, root: "https://pod.example/", notifier };
const snapshot = await readGrants(resourceUrl, options);
const result = await setGrants([resourceUrl], [
  ...snapshot.grants,
  { agent: { type: "webid", id: friendWebId }, role: "viewer",
    inherited: false, source: "" },
], { ...options, expected: snapshot, notify: true, message: "Shared with you" });
// Check result.failed; applied includes only URLs that completed all their writes.
```

Roles are `viewer | commenter | editor | manager`; kinds are
`resource | folder | document | chatroom` (default `resource`). `RoleModes` separates
`resource`, `comments`, and `acr` arrays of the existing lowercase neutral `Mode` type.
`rolesToModes(role, kind, ctx)` grants Read to viewers; commenters add Append on
`ctx.commentsContainer` (required for documents; without it other kinds project to viewer).
Editors get Read+Write+Append, or Read+Append for chatrooms. Managers add WAC or CSS ACP
resource Control; ESS ACP managers instead add Read+Write on the own ACR.
`modesToRole(modes, kind, ctx?)` accepts either those split
arrays or an iterable of resource modes, returns the highest fully covered role, and
returns undefined for partial management or odd permissions. Append on a file is not
comment access. WAC is the mapping default; for ACP pass `model: "acp"` and the trusted
`implementation` (`css` by default, or `ess`) to both mapping helpers. Given to the reading and
writing functions (`grantsWithRoles`, `readGrants`, `setGrants`, `addGrant`, `removeGrant`),
`model` pins the access model instead: a resource whose detected model differs is refused with an
`unsupported` `RoleError` before anything is written. Leave it unset to work with either model.
This is a behaviour change: these functions used to ignore `model` and go on with whichever model
the resource used, so a caller that passed it for mapping now gets a refusal on the other model.

`AgentRef` supports WebIDs, public and authenticated agents, WAC groups, and ACP apps
(client matchers). ACP groups require a membership snapshot and WAC cannot express apps;
those combinations are refused. `RoleGrant` includes `agent`, `role`, optional `expiresAt`
and `purpose`, `inherited`, and `source` (governing document URL). WAC/ACP cannot express
expiry or purpose: specifying either rejects the entire call before I/O with a typed
`RoleError` carrying `code: "unsupported"` and `feature: "accessControl"`. This is the
StorageError-compatible local error contract; no storage-client dependency is introduced.
Use `isRoleError` and `code` to classify errors; no error class/prototype is exported.

Discovery uses advertised Link `rel="acl"` endpoints (also the ACP accessControl relation),
RDF vocabulary and ACP type links. WAC stops at the nearest existing ACL, including an
empty one; ACP adds ancestor member controls. ACP modes for each principal are combined
across all contributing documents before role projection. Each contributing source gets
a row with that effective role, including sources with only part of its required modes.
Returned rows retain each document's origin;
odd/partial permissions are omitted, never rounded up. Conditional or richer policies are
refused instead of silently replaced. Comments are read via `commentsContainer` when supplied;
a commenter that depends on inherited Append names that comments ancestor as its source.
Round-tripping those inherited rows preserves explicit Read and sends no writes.
`implementation` is a trusted caller assertion (default `css`; `ess` selects
ACR management and client activation; `nss` enables legacy WAC defaultForNew),
never inferred from editable RDF. Modes must be `acl:*`; the
inactive `acp:*` names are refused before normalization, and so is management that Inrupt's client
links from an access control (`acp:access` on it).
CSS-inactive ESS management forms and CSS foreign member bindings are refused. Ancestor
bindings back to the selected child are also refused rather than hiding effective access.
CSS ACR-self access controls remain unrelated RDF and do not project as resource access.
Conjunctions of distinct non-public selectors (including named agent with client or
AuthenticatedAgent) are refused by every roles operation. ESS app matchers include the
required PublicAgent activation alongside the client restriction; client-only ESS matchers
and special clients such as PublicClient are refused. Removing an app's last client also
removes its activation marker. ESS policies that combine a public alternative with client
matchers are refused when their role projection would lose the policy's login requirement.
This check covers resource, member and ACR management policies in own, ancestor and comments
documents, for reads and every mutation.

`setGrants` applies the full requested **explicit** set to each resource, preserving
unrelated targets and annotations. With `kind: "folder"` and a trailing-slash URL, each
changed grant covers both the folder and its members: WAC writes `acl:accessTo` and
`acl:default` on the same authorization; ACP links a matching policy through
`acp:accessControl` and `acp:memberAccessControl`. Removal clears both scopes.
`addGrant` and `removeGrant` use the same folder scope. Non-folder operations retain their
resource-only behavior. Descendants' own access documents are never rewritten.

Existing folder permissions must match between resource and member scope, after combining
each principal's modes in the own document. A resource-only, members-only, or differently
scoped permission causes a typed `RoleError` with code `partial-scope`: `readGrants` rejects,
and mutations report the refusal in `failed` without a PUT, including no-op selections.
This conservative boundary prevents an ordinary role row from silently widening or narrowing
legacy folder access. Only ESS own-ACR management (`acp:access` or own-ACR
`acp:accessControl`) is exempt from this comparison. Member management through
`acp:memberAccess` or own-ACR `acp:memberAccessControl` remains scoped and causes
`partial-scope`, even when the same policy also grants own-ACR management.

To view or change such a folder, use the scope-aware pair. `readScopedGrants(folderUrl, options)`
returns `{ url, folder, contents, version }`, the roles on the folder itself and on its contents.
`setScopedGrants(folderUrl, { folder, contents }, { ...options, expected })` sets the full
explicit set for each scope in one conditional write to the folder's own access document. Both
need `kind: "folder"` and the CSS dialect, and refuse a separate `commentsContainer`. Setting normally
needs a folder with its own access document. You must keep Control on both scopes. Equal
roles share one rule. Different roles get separate folder-only and contents-only rules, after
which `readGrants` again reports `partial-scope` until the scopes match. While they differ,
`setGrants`, `addGrant`, `removeGrant`, `movePreservingAccess` and access-request approvals all
refuse the folder with `partial-scope`. Control inherited from an ancestor ACP policy also counts
toward keeping Control. An inherited row in a selection keeps that person's direct rule, as with
`setGrants`. Leave it out to change the direct rule. Scoped edits preserve existing seals and securing marks. Passing either
`securing` or `ownOnly` to `setScopedGrants` throws an `unsupported` RoleError before any I/O.

For a verified comments folder, pass `commentFolder: folderUrl` to both calls. This binds the
read token to the exact folder. A write requires the matching `expected` snapshot. Only in this
mode can the folder role for a WebID be Commenter, which grants Read and Append on the folder.
The contents have their own roles. Use Viewer to keep existing and future comments read-only.
The first Commenter can create a policy with a conditional write. WAC copies the governing
defaults, and ACP keeps inheriting from ancestors. Public, group and member Commenter grants
are refused. The caller coordinates read access to the document and its other parts.

Inherited rows are read-only and must match their governing source. They never overwrite an explicit selection for the same
principal, regardless of row order. An unchanged role selection preserves that principal's
existing modes, including chatroom Write and partial ACP contributions completed by
inheritance. A changed role is mapped using the requested kind and implementation.
On the first explicit WAC change, effective inherited
authorizations are copied to an own ACL, changing default to accessTo; copied container
defaults also continue protecting descendants. A `pod-access:materializedFrom` annotation
preserves these copied grants across repeated applications even when omitted from the
explicit selection. Explicitly selecting that agent can change the local copy. Ancestors
are never edited. Unchanged documents receive no PUT. Comment changes preserve unrelated
container permissions and refuse to discard Write as if it were only Append.
ACP writes reuse the canonical ACR IRI only when it is unreferenced and either unused or
already a root for the selected resource. Existing ACR-self and foreign bindings, and
identities used by controls, policies or matchers, remain separate from generated roots.

`readGrants(url, options)` returns a JSON-serialisable `GrantSnapshot` with `{ url, grants,
version }`. `grantsWithRoles(url, options)` keeps returning the plain array and is exactly
`(await readGrants(url, options)).grants`. The opaque version token records the own ACL/ACR
ETag or its absence, every governing inherited document's URL and ETag, and the same state
for the comments container. It also binds the resource kind and trusted implementation.
Store or JSON round-trip the token verbatim; its encoding is private. Missing ETags remain
readable but prevent changes that need those validators.

For read-modify-write, pass `expected: snapshot` to `setGrants`, or use a per-resource map
`expected: { [snapshot.url]: snapshot.version, [second.url]: second.version }`. Every selected
URL needs its own token. Planning re-reads raw RDF and requires its validators to match the
snapshot before diffing: the baseline is the state captured by the snapshot, and untouched
RDF retains its full detail. The token is authoritative; editing `snapshot.grants` does not
change the baseline. A stale token, different discovery, or changed governing source reports
a typed `conflict` naming the selected URL, including when an absent own document has since
been created. Conditional PUTs retain that baseline's ETag or absence precondition. Without
`expected`, `setGrants` reads a fresh baseline as before. Reapplying an unchanged selection
against a current snapshot sends no write. A successful changed write consumes its old token;
read another snapshot before the next full-set edit. Stale tokens also fail for no-op selections.

Access-request approvals can use the single-agent operations directly:

```ts
import { addGrant, removeGrant } from "@jeswr/pod-access/roles";

const grant = { agent: { type: "webid" as const, id: requesterWebId },
  role: "viewer" as const, inherited: false, source: "" };
const approval = await addGrant([resourceUrl], grant, { fetch: authFetch, webId });
// Inspect approval.failed before marking the access request approved.
const revocation = await removeGrant([resourceUrl], grant.agent, { fetch: authFetch, webId });
```

`addGrant(urls, grant, options)` reads each URL and adds or raises only that agent's direct
role, preserving all other agents' authorization semantics, shared scopes and annotations.
It never performs a full-set replacement or lowers an existing higher role. An equal or
higher effective role is a successful no-op, including inherited roles; crash-recovery replays
therefore converge. With `ownRule: true`, for access the owner gives here on purpose, a WAC agent
that holds the role only through rules copied from a shared folder (see below) also gets a direct
rule, once and without a notification, so the access stays when the folder's sharing is removed.
Access-request approvals and `@jeswr/suite-groups` sharing set it. `setGrants` can't tell an
unchanged row from a new grant, so it keeps copied rows as they are. `removeGrant(urls, agent, options)` removes that agent's direct resource
role and its direct commenter Append where applicable; an absent direct grant is a no-op.
Inherited resource grants must be removed at their source (`inherited-grant`); inherited
comments remain intact, and comments Write cannot be discarded as Append. Both operations
use `GrantMutationOptions` (injected fetch, caller WebID and the usual role context), return
the same per-URL `SetGrantsResult` as `setGrants`, preflight caller lockout, and write with
If-Match or If-None-Match: *. Neither retries conflicts. `addGrant` rejects expiry/purpose
before any I/O, just like `setGrants`.

<!-- AUTHORED-BY Claude Opus 5.5 -->
**Revoking a WAC folder grant also needs `removeCopiedGrants`.** When an item inside a shared
WAC folder first gets its own ACL (any `addGrant`/`setGrants`/`removeGrant` on it), the roles
layer copies every inherited rule into it and marks each copy `pod-access:materializedFrom` the
source ACL. `removeGrant([folder], agent)` changes only the folder's ACL, so the agent keeps the
copies. After removing the folder role, call:

```ts
const all = { removed: [] as string[], remaining: [] as string[], failed: [] as unknown[], unchecked: [] as string[] };
let copies = await removeCopiedGrants(folderUrl, agent, { fetch: authFetch, webId });
for (;;) {
  // Each call reports only its own places: accumulate them.
  all.removed.push(...copies.removed);
  all.remaining.push(...copies.remaining);
  all.failed.push(...copies.failed);
  all.unchecked.push(...copies.unchecked);
  if (copies.status !== 'more') break;
  copies = await removeCopiedGrants(folderUrl, agent, { fetch: authFetch, webId, resumeFrom: copies.next });
}
// The last status is sticky across the walk: the cursor carries earlier calls' failures, so
// 'done' means everything was reached and nothing failed in any call; 'partial' means some
// places failed or could not be checked (all.failed, all.unchecked).
// all.remaining: places where the agent still holds (or may hold) access of their own.
```

It lists the folder breadth first (`maxResources` default 1000, `maxDepth` default 16; listings
read through `@jeswr/ldp-container`, 4 MiB each) and, in each descendant's own ACL, takes the
agent's rules copied from the folder's ACL or from the ACL of a folder inside it down to what
the place would now inherit with no ACL of its own: a copy that inheritance no longer grants is
removed, one giving more is narrowed to the modes it still gives, and a copy it fully covers
stays. Other principals on a copied rule keep it; a rule left with
no principal is removed. Rules the agent holds directly and copies from outside the folder are
never touched; any place where the agent still has some access is listed in `remaining`. Judging by
current inheritance, not by the copy's `materializedFrom` markers, matters because a folder ACL
added after the copy was made cuts off the folders it names; copies below a folder that
could not be read are kept. Because copies are judged by current inheritance, the sweep also narrows a copy
of a grant that was not revoked when a newer folder ACL inside the folder no longer gives it. A folder with no ACL of its own passes its parent's
answer down. Only rules naming the agent are read, so
another principal's conditional rule (`acl:origin`) never blocks the sweep, while a conditional
rule naming the agent fails that place. The agent is a person, a group or the public; for a group
or the public, a place where the caller does not hold Control in their own name is left as it is and listed
in `failed`, and the cursor carries `agentType`. Each
change is re-read and saved with If-Match; races, unreadable places and refused documents go to
`failed` and the walk continues. `incomplete` is set when a limit is hit, a listing has a
member that cannot be used or does not describe the folder, so the result never claims a full sweep it did not make.

The walk is resumable and its final state is explicit (sst-2zug). Members are handled in URL
order. When `maxResources` (per call) is reached, or a folder lies more than `maxDepth` levels
below the first folder the call lists, the result carries `next`, a JSON-safe cursor (the folders
still to list, each with what its members inherit for the agent and the last member handled, plus
the access documents whose copies count as made inside the folder), and `status: 'more'`. Pass it
back as `resumeFrom` with the same folder and agent to go on; the cursor is checked against the
folder, the agent and `root` before any request, and its source documents against the folder
(each must lie inside it, or be the folder's own access document) once that is read, and refused
(`unsupported`) otherwise. `maxResources` must be a positive integer and `maxDepth` an integer of
at least 0; other values throw a `RangeError` before any request. A resumed call reports only
the places it reaches (the folder's own access is reported by the first call), but the cursor
carries a `partial` mark once any call failed or left a folder unchecked, so the walk's final
`status` is `partial` rather than `done`. The cursor's per-folder `reaches` are a snapshot from
the call that made it and are not re-read: a folder's sharing changed between calls (the agent
shared again on a folder, say) is not seen by the resumed walk, which may then remove copies that
should now stay. After changing sharing inside the folder, start a new walk instead of resuming.
An edited cursor can only make the walk remove copies inside the folder, never touch others.
Folders whose listing could not be read, or not in full (a member `@jeswr/ldp-container`
rejects, a listing that does not describe the folder), are listed in `unchecked`. When the walk
is over, `status` is `done` if nothing failed and nothing was left unchecked, else `partial`:
retrying will not get further, so the caller should say what was removed and which places must
be finished by hand (in Permissions). A place whose own rule for the agent is conditional
(`acl:origin`, say) is reported in `remaining` (its access cannot be told, never cleared), even
after its copy was removed and saved, rather than in `failed`; copies below it are kept and
reported as remaining too. A folder
on ACP returns `model: "acp"` without walking: ACP never copies rules. It refuses the caller's
own WebID (`owner-lockout`), agents other than a WebID and a non-folder URL (`unsupported`) and URLs outside `root` (`scope`).

With `places` (URLs below the folder) only those places are changed and reported, and only the
folders on the way to them are opened: use it to take off copies already found, by their
`MATERIALIZED_FROM` marker, without walking the whole folder. Pass the same `places` when resuming.

Every replacement uses the fetched ETag verbatim in If-Match (weak tags are passed through);
creation uses If-None-Match: *. Wildcard or malformed response validators are refused.
Governing validators and discovery are re-read before writes.
A 412 produces a typed conflict naming the resource URL, stops writes for that URL, and
appears in `failed: [{ url, error }]`; successful URLs appear in `applied`. Missing validators
refuse writes. Self manager/Control access is checked across the entire batch before any
PUT; removing it rejects with `owner-lockout`. A directly established inherited ACP Control
can preserve the caller's management access. Public, group or app access is not an adequate
substitute for the caller's own identity in this guard.

The batch and resource/comments documents are **not transactional**. A failed URL can have
an earlier successful auxiliary write; inspect failures and re-read before retrying. There
is no automatic retry or rollback. Revalidation reduces races but cannot atomically lock
ancestor documents together with an own ACL/ACR PUT.

<!-- AUTHORED-BY Claude Opus 5.5 -->
**Share notifications (SDK-APP-07).** With `notify: true`, `setGrants` and `addGrant` announce
each WebID whose effective role on a resource changed (a new role or a different one; an
unchanged selection, a constraint-only change, public/group/app selectors and the caller's own
`webId` are silent). Delivery runs once every write of the batch has run, only for URLs in
`applied`, one `shareNotification(url, role)` per (agent, resource), with `message` as the
activity's `content`. It never changes the writes: each outcome is a value in
`result.notification.deliveries` (`{ url, agent, role, result: NotifyResult }`, a throwing
notifier becomes `reason: "network"`), and `notification.delivered` is true only when at least one
announcement was sent and all were delivered. `notify: true` requires an explicit `notifier`
(`createNotify` from `./notify`, or `useNotify()` in suite-sdk) and throws `TypeError` before any
I/O without one: no default is built from the roles `fetch`, because delivery reads each
recipient's WebID profile and POSTs to the inbox it names, on origins the recipient chooses, and
that fetch may carry the session's credentials. Build the notifier from a transport that is safe
on foreign origins. `movePreservingAccess` never notifies.

`removeGrant` and `setScopedGrants` now use that same explicit opt-in and require a notifier
before any I/O. All four Solid mutations capture the notification settings and selected
principals before the first read. `removeGrant` and `setScopedGrants` deliveries also carry
`scope` and `outcome`. Read the outcome before interpreting `role`.

| Outcome | Meaning of the notice and delivery |
| --- | --- |
| `granted` | A new direct role in this scope. `role` names that direct grant. |
| `changed` | An existing direct role changed, including a downgrade. `previousRole` names the former role and `role` names its replacement. |
| `removed` | The former direct `role` was removed. Other access may still apply. `inheritedComments: true` reports remaining inherited comments access. |
| `inherited` | The former direct `role` was removed and the same WebID still has inherited access in this scope. `inheritedRole` names the remaining role when those modes express one. |

`setScopedGrants` sends one Announce per changed WebID and scope (`folder` or `contents`).
Changing both can produce two deliveries for one person. Its comparison uses the actual
direct modes and the validator-checked ancestor modes. Untouched inherited rows stay silent.
`removeGrant` announces a removed direct role on the `resource`, or `folder-and-contents`
for a folder edit. The existing refusal for inherited resource grants still applies. Raw
permissions with no projectable resource role and comments-only cleanup produce no role
notice. A direct removal makes no promise about groups, public access, or copies on children.
Only fully applied URLs announce, so an auxiliary write failure, stale snapshot or 412 stays
silent. A delivery failure leaves the committed permissions in place.

**Interrupted removals can go unannounced.** If the resource ACL or ACR write succeeds
but the comments-container write fails, `removeGrant` reports the URL in `failed` and
sends no notice. Re-read both resources before retrying. A retry that only removes Append
on the comments container sends no resource notice either. That permission alone cannot
establish which role the recipient previously held on the resource.

All requests use the required injected guarded/authenticated fetch, disable redirects and
caching, and restrict discovery to `root` (default the origin root). Supply the actual pod
root when a host serves several pods. Access RDF is limited to 1 MiB, 10,000 quads and a
64-step ancestor walk; remote JSON-LD contexts and named graphs are refused. No group or
app identifier is fetched. RDF edits use typed wrappers and n3.Writer. The roles tests use
in-memory HTTP fixtures only.

<!-- AUTHORED-BY Claude Opus 5.5 -->
### LWS roles and access-request decisions

The same roles over LWS ODRL access grants (SDK-APP-04), through the public `StorageClient`
only (`storage`, plus the canonical `storageId`, as for `createAccessClient`):

```ts
import {
  decideLwsRequest, listLwsRequests, readLwsGrants, setLwsGrants,
} from "@jeswr/pod-access/roles";

const options = { storage, storageId: description.id };
const snapshot = await readLwsGrants(resourceUrl, options);
const result = await setLwsGrants([resourceUrl], [...snapshot.grants,
  { agent: { type: "webid", id: friendWebId }, role: "viewer", inherited: false, source: "" },
], { ...options, expected: snapshot });

const { requests, truncated } = await listLwsRequests(options);
const [entry] = requests;
if (entry?.status === "pending") {
  // Show entry.agent and entry.targets, then pass the SAME entry back.
  const decision = await decideLwsRequest(entry, { approve: true, role: "viewer" }, options);
  // decision.grants: [{ target, url, agent, role, modes, expiresAt, purpose?, reused }]
}
```

| Role | LWS actions on the resource | comments container |
| --- | --- | --- |
| viewer | `read` | |
| commenter | `read` | `create` (needs `commentsContainer`; required for documents) |
| editor | `read`, `modify`, `create` (chatroom: `read`, `create`) | |
| manager | refused (`unsupported`): ODRL grants cannot express Control | |

`readLwsGrants(url, options)` projects every grant record targeting `url` per agent and per
(purpose, expiry): a group's combined actions become a role only when they match the table
exactly, so Delete, Create alone or Modify without Create never round up and are omitted. Rows are
never inherited (targets are exact), `source` is the grant record, and `purpose`/`expiresAt`
come from the record's constraints. One row is returned per contributing record. `version` is an
opaque token over the ids and ETags of the records touching `url` and the comments container.
`unshown` lists, once per agent, `{ url, agent, reason }` for access the rows do not show:
`unprojected` when the agent's access on the resource fits no role, otherwise `comments-only` when
it holds comments-container access that is not the Append of one of its commenter rows. These are
the agents an unchanged round-trip through `setLwsGrants` reports in `kept`; show them beside the
rows so the list is not read as complete. `setLwsGrants` ignores `unshown` in `expected`.

For display, `readLwsGrants(url, { ...options, allowPartial: true })` also returns
`partial`, `issues` and `truncated`. Show known grants and `unshown` alongside the warning
when `partial` is true. Even an empty partial result leaves access unknown. Its version
never matches a complete read, including when passed in a version map. Refresh before editing.
The display limit is 100 grant records that target this resource or its configured comments
container. A record that targets both counts once. Unrelated grants do not use that limit.
The storage lists record URLs without their targets, so the reader must decode records to
check relevance. It scans at most 1,000 distinct service members and reports up to 100
issues. On larger storages this scan limit can still leave relevant grants unseen.
The default read, `grants()`, `effective()`, `revoke()`, role edits and approval checks all
retain strict grant reads.

`setLwsGrants(urls, grants, options)` validates the whole selection before any I/O: WebIDs and the
public only (agent classes such as `acp:PublicAgent`, `acp:AuthenticatedAgent`,
`acl:AuthenticatedAgent`, `foaf:Agent` and `odrl:All`, under `http:` or `https:`, are refused as
WebIDs; so are trailing-dot hosts), canonical targets only (no query, fragment, empty or dot
segment, path parameter such as `;x` or `..;/`, segment ending in a dot or space, `::`, or
percent-encoded unreserved character, `%`, `/` or `\`: another spelling could name a different
resource), never the storage's own access grant or request service (with or without its trailing
slash, or anything under it, compared case-insensitively against the advertised endpoint with its
query, fragment and path parameters dropped and unreserved escapes decoded) as a target or comments container, no manager, no inherited rows, valid purpose IRIs and expiry dates, one role and
constraint set per agent (identical repeated rows are fine), and with `notify` a `notifier` and
`webId`. Each URL is then read, checked against `expected` (a snapshot or `{ [url]: version }`;
`conflict` otherwise), planned and written before the next URL. An agent whose role and
constraints are unchanged sends no write and is not examined further; comments-container access
its role does not account for (more than Append, or Append under other constraints) is left as it
is and reported in `kept` (`comments-only`). A changed or removed agent's records are deleted with their own ETags (Delete with
If-Match; a missing or wildcard ETag is `precondition-required`) before the new record is
created, so a failure part-way leaves less access, never more. A record that also covers another
resource or agent cannot be deleted here (`unsupported`). Only agents this call changes are
examined. An agent whose access fits no role and is not selected is left untouched and listed in
`result.kept` (`reason: "unprojected"`), and so is an agent holding only comments-container
access and no role on the resource (`comments-only`); selecting such an agent, or removing one
that has both a shown role and unprojected access, is refused. When an agent with a role on the
resource leaves the selection or stops being a commenter, its Append-only comments-container
grants are revoked too; a comments grant with more than Append is refused rather than discarded.
Failures are reported per URL in `failed`.
Notifications work as on Solid but need an explicit `notifier` (LWS storage exposes no session
fetch). Use one comments container per call: version tokens include its records.

The service comparison also treats whole `~` path segments as aliases on either side, so
`~/.lws/grants/` and `.lws/grants/` reserve the same service. Ordinary names such as
`~notes` remain distinct. This check applies to direct LWS `share`, scoped targets and
comments containers in `setLwsGrants`, and requests at listing and decision time. It never
rewrites the URL used for storage I/O.

`listLwsRequests(options)` returns `{ requests, partial, issues, truncated }`, reading at most
`MAX_LWS_REQUESTS` (100) members of the access request service. Because anyone may post
there, a member that cannot be read or decoded is listed as
`{ status: "unreadable", reason: "malformed" }` instead of failing the listing, as are nested
containers (`container`), envelopes naming several agents (`multiple-agents`), the public
(`public`) or an agent class (`agent-class`), envelopes with a non-canonical target
(`non-canonical`: a query, empty or dot segment, path parameter, Windows alias, or
percent-encoded unreserved character),
envelopes targeting the access grant or request
service or anything under them (`reserved-target`: a grant there could mint further grants), and
envelopes asking for one target under different constraints (`conflicting-constraints`). A pending entry carries `agent`, `targets` (`{ target, modes,
purpose?, expiresAt? }` per resource, modes merged) and optional `inbox`. Every entry carries a
`version` binding the record ETag and its decoded content. When `truncated`, a request known by
id (for example from an LDN notification) is still reachable: `readLwsRequest(id, options)`
reads only that member of the service and returns its entry, classified as the listing would, or
`undefined` when the service does not list it; pass the entry to `decideLwsRequest`.

The display readers share `LwsReadEvidence`. `partial` is true for truncation or any
`LwsReadIssue`. An unreadable member, nested container or duplicate has a scoped `id` and
reason `unreadable`, `container` or `duplicate`. Invalid member URLs and self-links are skipped
as `invalid-member` without exposing the URL. A later page failure keeps prior records with
`listing-failed`. Failure to discover or open the service still rejects. Evidence covers
entries and errors exposed by `StorageClient.listAll`. Entries filtered inside a backend
cannot be reported. Tolerant request listings read up to 100 members. Both display readers
report up to 100 issues. If any limit prevents a complete listing, both `truncated` and
`partial` are true. Strict reads have no such cap. Role-specific refusals such as a
reserved request target still appear as unreadable rows even when every record was
successfully decoded.

`decideLwsRequest(entry, { approve, role?, expiresAt? }, options)` finds the record in the service
listing, reads only that record, and refuses with `conflict` unless it is still listed with the
same `version`, so an approval grants exactly
what the owner reviewed (a record rewritten after listing is never approved). Without
`version` it throws `TypeError` before any I/O. Approval refuses unreadable entries; `role` may be
`viewer` or `editor` and must be fully within each target's requested actions (otherwise
`unsupported`); without `role` each target gets the highest role its request fully asks for. The
role mapping uses each target's kind: `options.kinds[target]`, else `folder` for a URL ending in
`/`, else `options.kind` when the request has a single target, else `resource`. Passing `kind`
for a request with several targets throws `TypeError` (it would label every target alike), so do
not reuse one options object carrying `kind` across list, set and decide calls: use `kinds`.
Delete and Control are never granted. Expiry defaults to the request's own; a decision
`expiresAt` later than the request's, or an effective expiry not in the future (`now` is
injectable), throws `RangeError` before any write. Every target is planned before the first
write. Each grant reuses an existing identical record of that agent (same target, actions,
purpose and expiry; `reused: true`), so a retried approval converges. If a write fails after
earlier targets were granted, `decide` throws a `RoleError` with code `partial-approval`, the
written `grants` and the original `cause`; a failure on the first target is rethrown unchanged.
After all grants are written the request record is deleted with its ETag (`requestRemoved`;
a failed delete leaves the grants standing and `requestRemoved: false`). Results always name the
`agent` and the effective `expiresAt` (`null` without one) of each grant. Denial deletes the
record, readable or not. `dismissLwsRequest(id, options)` deletes a listed member by URL and
ETag (a container's from HEAD) without decoding it, reading only that member (false when the id
is not listed).

Ancestors of the access services (such as the storage root) stay grantable: the SDK treats LWS
grants as exact, and this assumes the server does not inherit grants from a container to its
members.

Deviations from SDK-APP-04 and the LWS access-request draft: the grant envelope has no field to
reference its request, so grants do not point back at it; instead the approved request is
deleted from the service. A denial (or dismissal) deletes only the request: it does not revoke
grants an earlier partial approval wrote, so revoke those (named in the `partial-approval`
error) if the request should end. LWS requests are not announced to the requester (no LDN).

### Moves that preserve sharing

```ts
import { movePreservingAccess } from "@jeswr/pod-access/roles";

const moved = await movePreservingAccess(storage, resourceUrl, destinationContainer, {
  fetch: authenticatedFetch, root: storage.root, webId, name: "renamed.txt", signal,
});
// Persist moved.url. Drive shows its sharing-reset warning only if !moved.preserved.
```

`MovePreservingAccessOptions` extends `GrantMutationOptions`: the guarded authenticated fetch,
caller WebID, root and trusted implementation are the usual role options. As with `storage.move`,
`to` is a destination container; optional `name` is a decoded name hint. Always use the returned
`url`. An advertised native move bypasses access entirely and returns `preserved: true`, with
empty `reapplied` and `dropped` arrays. This supports native LWS moves without treating ODRL as WAC.

Emulated Solid moves run a staged copy inside pod-access; they never call `storage.move`.
Before any write, the destination container must establish caller (`webId`) manager/Control
access, even when the source has no own grants. An advertised WAC-Allow denial refuses too.
Every planned own-access replacement runs the roles lockout check; the moved root and all
moved descendants must retain caller management. `acceptReset` never bypasses these checks.

The snapshot includes each item's resource ETag, advertised own ACL/ACR URL, document ETag
and document presence/absence. All validators must be strong. Own grants must round-trip
through roles without losing modes or folder/member scope. Separate comments-container
moves are refused. Source validators are re-read before each access application and across
the entire source tree immediately before deletion. A changed resource, changed access
document, or an own ACL/ACR appearing/disappearing aborts with `StorageError('conflict')`.

Staging proceeds root first, parents before children:

1. Create an exact-name empty placeholder with `storage.create` (Solid `If-None-Match: *`).
   Resource placeholders retain the source Content-Type; containers use `kind: 'container'`.
2. When the source has an own ACL/ACR, apply its own selection with `setGrants({ ownOnly: true })`
   and read it back. Verify document presence and equality of the own role rows. No content
   is written, and no child is created, until the parent's access has been verified.
3. Stream one source resource at a time through `storage.read` and conditional `storage.write`,
   using the placeholder's ETag. Recheck destination access and caller management after staging.
4. Recheck every source validator, then delete source items bottom-up with `If-Match`.
   Resources use their snapshot ETags. Child deletion changes container ETags, so containers
   require a fresh verified-empty, server-managed RDF representation and its strong ETag.

The traversal cap is 2,000 entries including the root and auxiliaries. As in storage-client,
non-server-managed container RDF is refused; advertised access/metadata documents and
`.acl`/`.acr` descendants are excluded from copying, and describedby metadata is dropped.
Source access auxiliaries are deleted after their protected data; placements that cannot
satisfy that order are refused. The backend's container allow-list is private, so pod-access
mirrors it using public `listAll`/`readRdf` calls with their existing response bounds. Resource bytes stream without
whole-tree buffering. Unlike the backend's private exact-URL helper, public `create` takes
decoded names: names whose encoding cannot be reproduced exactly are refused before writes.

Inherited grants follow the destination ancestors; they are neither copied nor reported as
dropped, and can change. Unsupported own grants refuse before writes. With `acceptReset: true`,
expressible own grants are staged and unexpressible grants appear in
`dropped: [{ url, grant, reason }]`, naming original URLs. `preserved` is false exactly when
`dropped` is nonempty. Unreadable or unrepresentable source policies always refuse.
`reapplied` lists destination URLs whose own ACL/ACR selection was installed and verified;
items without own access documents retain inheritance and are omitted. Empty own ACP
selections still create and verify an own document; empty WAC selections refuse caller lockout.

A `MovePreservingAccessError` is a non-retryable `StorageError('conflict')`, with `from` and
`to` naming both roots and the original failure in `cause`:

- `step: 'reapply'`: staging, verification or cancellation failed before deletion. Sources
  are untouched; destination copies were conditionally removed bottom-up. `url` is `from`.
- `step: 'rollback-failed'`: best-effort cleanup failed; `url` is `to`. An `AggregateError`
  retains the staging and cleanup causes. Content-bearing residuals already have verified
  own access, or inheritance when the source had no own document. An access-installation
  failure can leave only an empty placeholder for that item.
- `step: 'source-delete'`: deletion has started and failed or was cancelled. The destination
  with verified access is retained in full; some source items may remain. `url` is `to`.
  No data is recreated, no move-back is attempted, and no destination cleanup runs.

Cleanup ignores the caller's spent abort signal and never deletes a resource without its
last acknowledged strong write validator, or a container without verifying it is empty.
These operations are not transactional: concurrent ancestor changes and races between the
last access check and deletion cannot be made atomic through the public APIs. No retries
are automatic. Native moves retain the existing storage backend path unchanged.

### Read-only evidence for individual Solid resources

<!-- AUTHORED-BY GPT-6.3 Astra -->
Use `verifyStorageOwner(file, { publicFetch, signal })` from `@jeswr/pod-access/requests-solid`
before offering to open a link with an account. Pass a guarded, unauthenticated transport
(with DNS checks in Node). The function uses only public HTTPS, refuses redirects, and
returns `{ storageRoot, owner }` or `undefined` on uncertainty. It checks the nearest
server-established storage and the exact WebID's `pim:storage`. If the server omits an
owner it checks that storage's conventional CSS profile. Compare both values to the
expected addresses. This does not authenticate a document or a person.

In a trusted session use `readPolicyEvidence(url, { fetch, storageRoot, owner, model, acpDialect, signal })`
from the same entry point. Its GET and HEAD requests require canonical addresses and strong
resource and policy validators. It accepts a narrow Turtle subset at a single advertised
`.acl` or `.acr`. For ACP pass `acpDialect: "css"` only from trusted deployment configuration.
Its ancestor walk requires read access through the origin root, even above a path-based
storage. WAC stops at the nearest existing policy. Ambiguous links, unknown rules, shared
Control, self-management by others and shared defaults refuse the check.

The result adds `etag`, `control`, `policyEtag` (null on verified absence), `model`,
`sources`, `sealed` and `securing` to the raw modes. Compare the complete resource and
member rights to the intended audience. A seal alone proves no such match. Use the
opaque version only for the same role walk with kind `resource`. Recheck after every
change. Neither reader writes, approves a request or changes existing role behaviour.

### Solid access requests

<!-- AUTHORED-BY Claude Opus 5.5 -->
Unreadable members: `denyUnreadable({ id }, listOptions)` records the owner's denial of an inbox
member that `listRequests()` reports as `unreadable`, and later listings leave it out. It refuses
before any write unless `id` is a listed member of the owner's inbox inside `storage` and still
can't be read as a request (readable requests go through `decide()`). The denial is a create-only
record in the sealed `settings/access-records/` folder, named from the records key and the member
URL; the member is not changed, nobody is notified, and repeating the call returns the same
`{ status: "denied", recordUrl }`. A listing that can't check the records keeps the item listed.
Where the storage can't keep a private record it rejects, and `recordsRefused(error)` is true. It
never deletes: the item can be an invitation or a message. The suite then hides it on the device.

Requester side: `request(req, options)` (see **Sending a request** below) is the one sender. With
a session `fetch` it reads storage discovery on the first target's origin and uses the session
only inside the targets' described storage root; everything else goes through `publicFetch` or
is refused with `no-inbox`.

```ts
import { listRequests, previewDecision, decide, accessModel } from "@jeswr/pod-access/requests-solid";

const options = { fetch: authenticatedFetch, webId, storage };
const requests = await listRequests(options);
const request = requests.find((entry) => entry.status === "pending");
if (request) {
  const decision = {
    approve: true,
    role: "viewer" as const,
    dataTypes: request.dataTypes,
    expiresAt: new Date("2027-01-01T00:00:00Z"),
  };
  const preview = await previewDecision(request, decision, options);
  // Show preview.targets (url, dataTypes, role, modes) and preview.model for consent.
  const result = await decide(request, decision, { ...options, expected: preview });
  // result.status, grantUrl, receiptUrl, notified, expiryEnforced, choices
}
// Deny: await deny(request, options). It returns { status: "denied", receiptUrl?, notified }.
// Detect: await accessModel({ fetch: authenticatedFetch, storage, target? }).
```

**Requests for one file or folder.** A request that declares no `accm:dataClass` and whose target
lies inside the owner's `storage` asks for exactly that resource. It is listed under `resources`
(and in `dataTypes`, with its own `modesByType`), resolves to itself and never through the Type
Index, and every rule below applies to it unchanged. A request that declares any class keeps the
class meaning: a resource named beside the class is shown, never granted. Beyond the refusals for
every approval, such a request can never share a place that says who the owner is or who may open
their things, anything in one, or a folder that holds one: the WebID document, the inbox holding the
request, whatever the profile and its preferences file link to (`ldp:inbox`, Type Indexes,
preferences, `rdfs:seeAlso`), and the suite's own `groups/`, `profile/`, `inbox/`, `inbox-<id>/`,
`agent/`, `private/pkg/`, `wallet/`, `access-manager/`, `integrations/connections.json` and folders
that start with a dot. A target that no longer exists
(404 or 410) is refused with `RequestTargetMissingError` (`target` names it), in the preview and
again before anything is written. A folder's role covers everything inside it, now and later: say so
to the owner (`target.url` ends in `/`). A grant is for an address, so whatever the owner later keeps
at that address is what the requester reads. Show the owner the file's name as *they* store it, never
text from the request.

**Never editable from a request.** Whatever is asked for, by address or as a kind of data, and
whatever an app adds to it, an approval refuses to give Editor on a document that controls access or
identity, wherever it is kept (`RequestControlDocumentError`): a group of people (`vcard:Group`,
`foaf:Group`, or an untyped subject with `vcard:hasMember`), a Type Index, a profile, access rules, or
RDF that doesn't parse. For a folder every document inside is looked at, up to 500 files and folders;
more is refused. The people a tracker assigns tasks to (`wf:assigneeGroup`) and things with a type of
their own, such as chat rooms, are not groups here. This is checked when the owner approves. An editor
of a folder can still add such a document later, so never point `acl:agentGroup` at a folder that
others can edit.

**Mixed requests.** A request that declares no class and names both a resource in the storage and
something else (`isMixedRequest`) is listed with everything it names and never approved
(`MixedRequestError`), only denied.

**Denying where nothing can be approved.** `deny(request, options)` is `decide()` with
`approve: false`, except where the storage can keep no private record of a decision, so that no
approval works either: an access model this can't write, rules above the storage that its owner can't
read (a server whose root all its people share), or a records folder open to others. There it deletes
the request (`If-Match`) and tells the requester; the result has no `receiptUrl`. A server that is
only failing (5xx, 429) keeps the request. A request that says approving had started is deleted only
when there is no records folder at all.

An app may need more than the file itself to open it (a document's folder, a note's pictures).
`options.companions(resource, role)` returns those as `{ url, role }[]`, from the owner's own code.
Each passes the same checks as the resource, never gets a wider role than it, is listed in the
preview and pinned with it, and is written to the grant and receipt, so revoking covers it. Ones that
no longer exist are left out, and at most 100 targets are shared. It is not called when a recorded
approval is resumed. `options.resourceName`, the owner's own name for the file, is sent to the
requester with an approval and never with a denial.

`listRequests({ fetch, webId, storage, inbox?, profile?, publicFetch?, signal?, onTruncated? })` discovers
`ldp:inbox` unless supplied. A WebID profile inside `storage` is read with `fetch`; one hosted
elsewhere is read only through `publicFetch` (never the session), and is skipped without it. It reads the newest 100 inbox members, by the `dct:modified` dates
in the inbox's listing (the server's order where it gives none), and at most 256 KiB per document (4 MiB
for the listing), including streamed responses. When there are more, `onTruncated(listed, read)` says
so: tell the owner. A malformed, oversized,
missing, or non-request member becomes `{ id, status: "unreadable" }`; containers and ACLs are skipped.
Other statuses are `pending`, `approving`, `approved`, and `denied`. Entries carry `requester`,
notification-local `requesterName?`, `purpose?` (IRI or label), `message?` (the requester's
`dct:description` note), `dataTypes`, `modes`
(`read`, `write`, `append` across the entire offer), `modesByType` (only the rules targeting each
type, including known aliases), `requestedDuration?`, `expiresAt?`, `created?`, `decidedAt?`,
and `recorded?`. Foreign dates and durations retain lexical strings. An ODRL expiry
without a zone makes the offer unreadable. Listing never dereferences requesters or purposes.

Each readable entry also has `declaredDataTypes` (only explicit `accm:dataClass` values),
`targets` (original ODRL targets other than those classes, comparing known vocabulary aliases),
and `modesByTarget` (recognized modes on each original target IRI, including class IRIs).
Repeated targets and modes appear once. Multiple distinct ODRL policies in one notification
make it unreadable, as do multiple or non-IRI targets or actions on a single permission.
These fields are optional in the type for older stored entries.
Class-only offers have empty `targets`. Without declarations, `declaredDataTypes` is empty
and `dataTypes` falls back to the original targets. Each fallback target gets only its own
modes. Read on A and Write on B stay separate in `modesByType` and in the decision key.
In mixed offers only declared classes enter `dataTypes`. Use `modesByTarget` to display
the individual rules, `modesByType` for class permissions and `previewDecision` for the
actual resolved grants. A Write rule
on an explicit document cannot elevate a class with only Read. A class with no rule of
its own receives no modes. Approving only such classes fails before any write. No URL listed
beside a class is granted. The mixed-offer fix changes the decision key for in-flight
approvals where a resource permission previously widened a declared class. Those
approvals cannot resume under the narrower key. Existing grants are unchanged.

**Auditing approvals made under the old rule.** Before that fix, a request that declared
classes spread every rule on another target (an explicit document or an undeclared class)
onto each declared class, so a Read-only class with a Write on a document was approved as
Editor on every registered instance, and a class with no rule of its own still received
the document's modes. `auditClassApprovals({ fetch, webId, storage, signal? })` finds these
approvals. It only reads: it never seals the records folder, writes or notifies, and it
rejects unless the records folder is owner-only as `decide()` requires. It returns
`{ findings, truncated }`, one `ApprovalAuditFinding` per approving or approved decision
record (at most `MAX_AUDIT_RECORDS`, 300; `truncated` when there are more). Each record is
matched to its request by recomputing the record's address under the old and the current
projection (a record stamped with its projection, below, is instead checked from what it says it was
asked, whatever became of the request since), so `legacy: true` means it was pinned under the old rule. Each target reports
`grantedRole`, the `allowedRole` its classes' own rules give (null for none), the
`excessModes`, the requester's `currentModes` from the roles layer, and `status`:
`widened` (excess still held, or current access unreadable), `narrowed` (excess no longer
held) or `unaffected`; a record that names no requester leaves every target `widened` with
`currentModes: null`. `narrowTo` proposes the narrowest direct role that keeps every other
verified, unrevoked, completed (`approved`, not `approving`) approval for the same requester
on that URL (null: none needed); it does not consider shares made outside access requests,
and still counts an approval whose access the owner removed outside History. A record that does not validate,
whose request is gone, unreadable or changed, or a legacy record without per-target class
provenance is `unverifiable` with a `reason`: all its granted modes count as excess. Unstamped records
keep the granted modes, their classes and the decision time, but not what each class asked (nor
which projection produced it), so the old-or-current match and `allowedRole` rest on the request
as it reads at audit time. The audit therefore trusts a request only while nobody but the owner
holds Write, Append or Control on it, Write or Control on its container (which could delete and
recreate it), or Control at any scope in an ACL the access walk reads, and no ACL on that walk
holds an `acl:` rule without `rdf:type acl:Authorization`; otherwise, or when that access cannot
be read, the record is `unverifiable` with `reason: 'request-writable'`. Access today says nothing
about the past: a request the owner deleted and an agent with Append on the inbox re-created at
the same URL reads as owner-only. So the request must also be no newer than the decision: its
`Last-Modified` must not be later than the decision record's own `Last-Modified` (both server
times; `decide()` writes the record after the request's Approved status). A later, missing or
unparsable time makes the record `unverifiable` with `reason: 'request-changed'`, including a
request the owner edited after deciding and an approval still `approving` whose request has moved
to Approving. The remaining assumption is that the server's timestamps are honest and monotonic. A grant or receipt
record that cannot be read makes only its own approval `unverifiable` (`grant-unreadable`). Grant
and receipt records marked revoked are reported (`revoked: true`) and add nothing to
`narrowTo`. The audit changes no access. Applying a narrowing (with `removeGrant` and
`addGrant` from `./roles`) is an owner decision the audit leaves to the app.

A pending or Approving entry carries `recorded: RecordedChoices` (`{ dataTypes, grantedTypes,
role?, expiresAt? }`) when the owner's own records already pin an approval of it, for example one
another tab started and did not finish. `dataTypes` are the owner's chosen types, sorted (the
request's own when none were chosen); `grantedTypes` are those that were granted a mode (name these
when saying what was shared); `role` is present only when the owner chose one; `expiresAt` is absent
for access until revoked. The lookup reads only, on WAC and CSS ACP records alike: it writes nothing
(not even sealing the records folder), runs at most four record lookups at once, attaches nothing
while the records folder is missing, unsealed, shared or lacking the owner's full control, and
leaves out a record that can't be read, names another request or doesn't validate. Cancellation
propagates. Passing the recorded `dataTypes`, `role` and `expiresAt` back to `decide` (or
`previewDecision`) resumes that approval; `decide` validates the record again before using it.
Discovery/listing failures and cancellation propagate; an individual bad notification does not.

`decide(entry, { approve, role?, expiresAt?, dataTypes? }, options)` re-reads `entry.id`.
`dataTypes` must be a nonempty requested subset, and each approved type grants only its own
`modesByType` entry on its own targets, granted as a sharing role: a target whose requested
modes include Write is granted Editor (Read, Write, Append), otherwise Viewer (Read); an
append-only request is refused before any write. `role: "viewer"` narrows to requested Read, and no
approval ever grants Control. The owner Type Index resolves classes
to registered instances and bounded, recursively listed instance-container members. Unknown classes
and off-storage targets fail before the Approving CAS, and so do targets an approval may never
share: the storage root itself (with or without its trailing slash), anything under
`<storage>settings/` (Type Indexes, preferences, the access records), and access-control or
metadata documents (`.acl`, `.acr`, `.meta`). Targets are compared by their
decoded path, case-insensitively, never as raw strings, so dot segments, case or encoding cannot
hide a refused path. A target with a query, a fragment, an empty path segment (`//`), or a
percent-encoding a server may decode into another name (an unreserved character, `%`, `/`, `\`, a
control character, or invalid UTF-8), or a segment ending in a dot or space or containing `::`
(names Windows backends alias to another file), is refused outright; ordinary encoded names such as
`John%20Smith.ttl` or `caf%C3%A9.ttl` stay shareable. A requested type that grants no mode (it has no permission of its own, or
`role: "viewer"` drops its only mode) is left out of the approval rather than blocking it. `options.typeIndex` accepts an owner-controlled
dataset or in-storage index URL; otherwise discovery reads profile public/private links and
`pim:preferencesFile` → private index. All authenticated discovered URLs stay in `storage`, with
redirects refused. Options also accept `publicFetch?`, `now?: () => Date`, and `signal?`.

Approval resolves once, then CASes Pending → Approving with a pinned snapshot and deterministic
SHA-256 grant ID. The grant ID is derived from the owner's decision record (below), whose address
names the requester, so identical requests from different requesters never share a grant or receipt
ID; a denial receipt is named the same way. It creates the ODRL grant and DPV receipt under `settings/access-records/` using
`If-None-Match: *`, grants each role with `addGrant` from `./roles`, then CASes to Approved. The
role layer is additive (it never downgrades an existing role), writes conditionally, materialises a
missing own ACL/ACR keeping the owner's Control, and refuses a legacy `acl:defaultForNew` ancestor on
CSS. Each grant is planned (without writing) before anything is recorded, so a refusal the role
layer can foresee (`owner-lockout`, `unsupported`, an unknown ACL construct) stops the decision while
the request is still pending. A refusal that only appears later (for example a `conflict` from a
concurrent edit) is rethrown unchanged and never retried; the approval stays Approving and can be
retried, and a lost race against another approver that finished reports the approval. Initial CAS races throw `RequestConflictError` with
the re-read winner's status. Explicitly retrying resumes the pinned decision without resolving
again or rolling back access documents. A retry may omit `dataTypes` to keep the pinned subset.
It must repeat the recorded `role` and `expiresAt`, including their absence: adding or omitting
either is a mismatch. Legacy records that stored only `chosen.viewer` infer the applied role
from their pinned modes; omit `role` or repeat that inferred role to resume them. An explicit
different role is refused with the recorded role in the error. Different choices fail with an error saying an earlier approval is still
finishing, rather than silently granting something other than what the owner just chose.
A pinned snapshot is refused as invalid unless its chosen and granted data types are sorted, unique
strings, the chosen ones are all requested, every granted one was chosen, and its end date is exactly
the instant `decide` wrote. Completed decisions are idempotent; reversing
approval/denial is rejected. Denial receipt writes can also be retried. Requester-supplied grant/receipt
references never select write locations.

Approval results include `choices: { dataTypes, role, targetRoles, targetDataTypes?, expiresAt? }`: the types actually granted,
the strongest applied role, the exact role per target URL in `targetRoles`, and the recorded expiry as
a `Date`. Use `targetDataTypes` to associate the granted classes with each target's role.
Legacy records can lack this mapping. Completed-decision replays report these recorded values even if the caller supplies
different choices. Denials omit `choices`.

`previewDecision(entry, decision, options): Promise<DecisionPreview>` runs the same resolution,
recovery, records-privacy and grant preflight as `decide`, using only GET/HEAD. It never creates
or seals a records folder, mints a key, updates the request, grants access or sends notifications.
Read/preflight refusals are thrown unchanged. `DecisionPreview` is JSON-serialisable and includes
`requestId`, `webId`, `storage`, `requester`, `approve`, `model`, `dataTypes`, `targets`, and optional
ISO `expiresAt` and `purpose`. Every `DecisionTarget` in `targets` has `url`, `role`, `modes` and
its source `dataTypes`. Several classes can resolve to one URL; that target gets their combined
role. Only legacy pinned records omit target `dataTypes`, because they never saved that provenance;
they are not re-resolved against today's Type Index. Denials have empty targets and data types.

Pass the displayed preview as `options.expected` to `decide`. The shared path checks the resolved
target set, roles, modes, source classes, model, recipient and receipt metadata before any writes.
A changed container listing or registration refuses with exported `DecisionPreviewConflictError`;
show a fresh preview and obtain consent again. The comparison also applies to a concurrent winning
pin and to resumed/completed decisions; recovery previews show the pinned grants. JSON round trips
and set ordering are supported. Exported types are `DecisionPreview`, `DecisionTarget`,
`RequestDecision`, `DecideOptions` and `DecisionResult`. A preview does not lock the server: later
transport failures, conditional-write conflicts and concurrent policy edits can still refuse a write.

Finishing a half-applied approval refuses with exported `ApprovalRevokedError` when its grant
record or receipt says it was revoked; the check runs before the first target and before each
later one. A finish racing a revoke can still re-apply one target: revoke again afterwards.

**WAC/ACP roles do not enforce expiry.** An explicit decision `expiresAt` is receipt metadata, persisted in
the recovery snapshot. It does not expire or automatically revoke WAC/ACP access; results always report
`expiryEnforced: false`. Requested expiry is displayed but never silently adopted. Purpose is DPV
metadata too; this client does not enforce purposes or authenticate the claimed requester identity.

After committing, requester inbox discovery and ActivityStreams `Accept`/`Reject` delivery are best
effort and happen only when the caller passes an unauthenticated `publicFetch` (forced to
`credentials: "omit"` and `redirect: "error"`); global fetch is never used, since an application
may have patched it with authentication. Requester profile and inbox URLs must be public HTTPS:
IP literals, single-label names, trailing dots, empty labels and local-name hosts (`.local`, `.lan`,
`.home.arpa`, `.internal`, `.localhost`, `.intranet`, `.corp`, `.home`) are refused. That check reads
only the URL: a public name can still resolve to a private address. On a server (Node), pass a DNS-checking fetch
such as `createGuardedFetch()` from `@jeswr/guarded-fetch` as `publicFetch`; in a browser, where
names cannot be resolved, the URL check is the only guard. Failures and a missing `publicFetch`
return `notified: false` without rollback. The activity carries `as:published`, and `as:target` when the
request was for one resource, since the requester can't read their request back.

Grant records, consent receipts and each approval's pinned decision live in
`<storage>settings/access-records/`. Before writing there, `decide` creates the folder with an
owner-only ACL (WAC) or ACR (CSS ACP), or checks that its existing access document allows only
the owner and gives them Read, Write and Control over the folder and its contents; a shared folder
stops the decision. A folder that exists without its own access document is made private only while
it lists as empty, because anything already in it may have been written by someone else: its new
access document is marked unverified, and the mark is removed (with a conditional write) only once
the folder still lists as empty. A crash or a failed check
leaves the mark, so later calls check again and keep refusing while anything is inside; a folder
that cannot be listed is refused. (A server that lists the folder's own ACL/ACR as a member is fine.)

When the mark is removed, `decide` also stores a random **records key** on the ACL/ACR document
subject. Only the owner can read that access document, and the key is created only after the folder
is known to be private, so nobody else can predict where a decision record lives, and nothing written before the folder was
sealed (or slipped in while it was being sealed) can sit at one. A key found next to the unverified
mark is not trusted and is replaced. A private folder with no key (sealed before keys existed, or
whose key went missing) gets one only while it holds nothing but its ACL/ACR; if it holds other files,
`decide` refuses ("The access records folder has records this version can't read; move them out of
settings/access-records/ first") rather than silently orphaning them. Looking up a decision creates
nothing on a pod that has no records folder access document yet.

Each decision is a **decision record** in that folder, named from the records key, the request URL,
its requester, what it asks for and a generation number. A record says `approving` (the decision is
pinned: targets, modes, expiry and the owner's own choices), `approved` or `denied`. Approval first
pins its decision in a create-only `approving` record, then moves the request to Approving, and
marks the record `approved` once the request is Approved. A retry resumes only from an `approving`
record (even when the crash came before the request changed state, so the Type Index is not read
again): a notification that claims to be Approving or Approved without one was written by the
requester, so `decide` refuses to approve it (it can still be denied). Denying a request whose
approval was pinned but never reached Approving turns that record into `denied`, so it can never be
resumed. A half-applied approval (request Approving, record `approving`) that the owner has since
revoked, so its grant record carries `revokedAt` or its receipt says consent was withdrawn, can be
denied: `decide` then settles the record as `denied` and writes no access. Resuming such an approval throws the exported `ApprovalRevokedError`. Without a revocation
`decide` still refuses to deny an approval that is being applied. A finished record only matches a request in the same state, so when a new request arrives
at a reused notification URL, even an identical one, it is decided afresh under the next generation
and never reuses the old decision. A pinned decision must name this requester, stay within the role
its request maps to, and pass the same target checks as a new one. After 32 decisions at one
request URL, `decide` refuses that URL.

An approval's pinned snapshot is stamped with `projection` (`PROJECTION_VERSION`, the rule that read
the request) and `asked` (the modes read per type). A stamp from an unknown rule, or modes that differ
from the request's, make the record invalid. Records from before the stamp have neither and are read
as before.

One limit follows from the request status being requester-authored. If a new notification at a
reused URL, asking for the same thing as an earlier approved one, itself claims `approved`, it
matches the earlier `approved` record: `decide` returns that earlier grant and grants nothing new.
The owner also cannot record a denial for that notification, since denying a finished approval is
refused; remove the notification (and revoke the earlier grant if it should end) instead.

Every document the pipeline writes back (including the requester-authored request during CAS) is
serialised with regenerated blank-node labels, validated language tags and no named graphs, so a
foreign JSON-LD label or tag cannot inject Turtle.

<!-- AUTHORED-BY Claude Opus 5.5 -->
**Sending a request.** `request(req, { publicFetch?, fetch?, inbox?, now?, signal? })` is the
only code path that builds and POSTs an access request to the owner's LDN inbox, in the shape
`listRequests` reads back: an ODRL `Offer` (also typed `as:Offer`, with `as:actor`) whose subject
is the created document itself (`<>`), one permission per data class or target and mode with the
requester as assignee, `accm:dataClass` per class, `accm:status accm:Pending`, `dct:created`,
optional `dct:description` (`message`) and optional `foaf:name` for the requester.
`req` is `{ owner?, requester, requesterName?, dataTypes?, targets?, modes, purpose?, message?,
expiresAt? }`. `modes` must include read or write (append alone can't be approved); `targets`
are resource URLs without query or fragment, written in their normalised form (dot segments
resolved, host lower-cased), the form every scope check sees. A purpose IRI becomes an ODRL
`purpose eq` constraint on every permission (the approval binds it; before this sender it was a
`dpv:hasPurpose` NamedNode), other purpose text `dpv:hasPurpose`; text is trimmed, blank text is left out, and
purpose and `requesterName` are capped at `MAX_PURPOSE_LENGTH` (500), `message` at
`MAX_REQUEST_TEXT` (1000). `expiresAt` must be in the future and becomes `dateTime lteq`. At most
`MAX_REQUEST_TARGETS` (100) classes plus targets. Everything, including a given `inbox`, is
validated before any I/O. The inbox is `inbox`, else the single NamedNode `ldp:inbox` of the
owner's profile (`owner`, else the targets' storage description's `solid:owner`), and must be a
container without query or fragment. Community Solid Server names no owner, and links no storage from
a refusal: then `<root>profile/card#me` is read through `publicFetch` only, and is believed only when
that profile itself names exactly that root as its `pim:storage`. The root is never assumed: it is the
nearest folder above the first target, at most three deep, that the server types `pim:Storage` to
anybody. Each folder on the way, and `<root>profile/`, must be shown not to be another storage, by
being readable without that type or, when hidden, by having no `.well-known/solid` description on a
server whose root has one. On a host that people share by path, somebody can be called "profile", so
anything unclear is refused with `no-inbox`: ask the person to contact the owner themselves. Its inbox is reached without the
session. Transport: the session `fetch` (optional) reads storage
discovery only on the first target's origin, and reads the profile and POSTs only inside the
targets' storage root as its storage description establishes it (an ancestor advertising
`rel="type"` pim:Storage within the description walk, never an assumed origin root; every target
must lie in that root, else the session and the described owner are both ignored), so another
pod on a shared origin gets no credentials. A discovered inbox and its owner's profile use the
session only when the owner is the storage description's `solid:owner` (no `owner` given, or one
equal to it); a caller-supplied `owner` the storage doesn't name reaches its profile and inbox
only through `publicFetch`, so a third-party profile can't steer the session into a container in
the storage. A caller-supplied `inbox` is trusted as given. Anything elsewhere goes only through `publicFetch`
(forced to `credentials: "omit"` and `redirect: "error"`, public HTTPS only; the inbox must
accept public Append, as Solid inboxes do), and without it the call refuses. The suite's WAC
sharing adapter passes no `publicFetch`. Failures throw `AccessRequestError` with `code`:
`invalid` (validation), `no-inbox` (discovery, or an unreachable owner or inbox), `forbidden`
(inbox 401/403) or `failed`; only `failed` can follow a write attempt, and an abort rethrows the
abort. The result is `{ inbox, url? }`: `url` is the server's `Location` only when it resolves
inside that inbox as a member (not the inbox, its slashless alias or the inbox with a query);
any other Location is dropped, never followed. `requestTurtle(req, now)`
returns the same body (and throws the same `invalid` errors) for apps that deliver it themselves.
`requestAccess` (single target, session) was folded into `request()`: pass
`{ requester: webId, targets: [target], modes, ... }` with `{ fetch, publicFetch? }`.

<!-- AUTHORED-BY Claude Opus 5.5 -->
**Breaking changes in `request()` (PR #851; record them in the first changeset or major-version
note when npm publishing starts).** Callers of the earlier `request()`/`requestTurtle()` must
expect: an inbox that is not a container (slashless URL) is refused with `no-inbox`; append-only
`modes` are refused with `invalid` (a request must ask for read or write); targets with a query
or fragment are refused with `invalid`, and targets are sent in normalised form; every failure
is now an `AccessRequestError` with a `code` (`invalid`, `no-inbox`, `forbidden`, `failed`)
instead of a `TypeError`, `RangeError` or plain `Error`, and an abort rethrows the abort; a
purpose IRI is sent as an ODRL `purpose eq` constraint instead of a `dpv:hasPurpose` NamedNode;
and `requestAccess`, `RequestAccessOptions` and `RequestAccessResult` are removed.

**Purpose on role rows.** `readGrantsWithReceipts(url, { ...rolesOptions, storage, signal? })`
returns `readGrants(url)` (same `version`) plus `truncated`, with `purpose` and `expiresAt`
(receipt metadata, not enforced) on a direct WebID row only when a live receipt in
`settings/access-records/` covers it: the `grant-<64 hex>.ttl` record is not revoked, grants that
recipient modes on exactly `url` that map (as in `roleFor`) to the row's current role, and its
`receipt-` twin points back at it (`accm:grantRef`), names the same recipient, says
`dpv:ConsentGiven` and is not revoked. A role changed since the approval therefore shows no
purpose. The ACL does not record which grant record produced an entry, so access revoked by hand
in the ACL (not through the record) and later re-shared by hand **with the same role** still shows
the old receipt's purpose and end date; revoke through the records (`accm:revokedAt`) to avoid
that. The annotation is display only and never changes access. The newest receipt (by `dct:created`, then URL) wins. Reads are
bounded: at most `MAX_RECORD_READS` (1000) grant records, at most `MAX_RECEIPT_RECORDS` (200)
live records for the resource (revoked and unrelated records do not count), six at a time,
256 KiB each, no redirects, direct children only. `truncated` is true when a cap was hit or the
folder could not be read; failures leave rows unannotated. Annotated rows carry purpose/expiry,
which WAC/ACP `setGrants` refuses, so pass plain `readGrants` rows back when editing.

`accessModel({ fetch, storage, target?, signal? })` returns `wac`, `acp`, or `unknown`. Both `acl` and ACP
`accessControl` links are checked against the advertised RDF. ACP servers such as ESS also advertise their access control
resources with `rel="acl"` (ESS as `?ext=acr`), so an `acl` link alone is not taken as WAC: the
advertised document is read with the roles layer's detection (its RDF vocabulary and ACP type
links, walking to the nearest existing ancestor) to tell the two apart. Only an existing, non-empty
access document decides: a missing or empty one never counts as WAC. No access link, no deciding
document, or documents that mix models (both vocabularies, or ancestors of different models) are
`unknown`; any other discovery failure propagates. Decisions accept WAC and the roles layer's CSS
ACP subset. Unknown/mixed models, storage/target model disagreement, and unsupported ACP dialects/shapes throw typed `UnsupportedAccessModelError`
with model `unknown` or `acp`. Grants pin the verified target model through `./roles`; the layer
rechecks discovery before its conditional write and refuses a model change. Recovery also pins the
model recorded by the original approval (older records are WAC).

CSS ACP uses `acl:*` modes and resource Control to protect its ACR. The request API uses this same
CSS default as `./roles`; it does not infer ESS semantics from editable RDF. ESS `?ext=acr`
endpoints are detected as ACP but refused because the roles writer cannot write query-addressed
ACRs. `acp:*` modes and the ESS `access`/`memberAccess` management forms are also unsupported here.

For ACP records, verification reads raw ACRs through the roles layer's bounded discovery, without
flattening policies into roles. Every reachable control, policy and matcher must be defined inside
that ACR; unknown structure and predicates fail closed. Applicable allow policies must restrict every possible
recipient to the owner; owner-only `anyOf` and additional `allOf` client/issuer constraints are safe.
Public/authenticated/other agents are refused, including readers of the ACR itself. Deny policies
are retained, and denials that could remove owner access refuse sealing. Unconditional owner Read,
Write and Control must cover both folder and members. The folder's own `accessControl` and
`memberAccessControl`, and any controls governing its ACR, are privacy-checked. Ancestors contribute
`memberAccessControl`; direct Read, Append or Write of an ancestor via `accessControl` does not
share the records folder ([ACP resolution](https://solidproject.org/TR/acp#resolved-access-control)).
Control in any ancestor resource or ACR-self policy must still be owner-only: another controller
could rewrite that ancestor's ACR to add inherited access to the records folder and its key.
ACR-self Write and Append must also be owner-only because they can change that ACR's policies.

ACP inheritance is additive, so the proof walks every ancestor through the **origin root**, including
ancestors above a path-based `storage` root. Only initial missing folders (HEAD 404) are skipped to
their nearest existing ancestor, when `settings/` or the records folder has not been created yet.
After the first existing resource, any ancestor 404 refuses the proof. The public roles API
continues to refuse missing resources.
Every existing ancestor must advertise readable access rules; 401/403, server errors or a missing
access link refuse because the server's parent access rules cannot be checked.
The owner must be able to read every ancestor's rules. This holds for single-pod servers and
subdomain pods (`storage` equals the origin root), but not necessarily for path-based multi-pod
servers. For example, on `https://host/alice/`, an owner who cannot read the server's `https://host/.acr`
sees "The server's root access rules are unreadable at https://host/" and approval/preview stops.
The client cannot prove that server-wide policies exclude other readers or controllers, so it
refuses even when Alice's own ACR is private. An own private ACR cannot cancel inherited public access. Shared roles discovery keeps its
existing default of skipping ancestors without access links; strict discovery is specific to this proof.
These ancestor reads (HEAD and GET only) go through the caller's session fetch, so the owner's
credentials reach same-origin resources above a path-based `storage` root; every other request in
the approval pipeline stays inside `storage`. A session fetch confined to `storage` makes ACP
approval and preview refuse rather than skip those ancestors.

A missing own ACR follows the WAC sealing protocol: check emptiness, create an owner-only ACR
with the unverified mark using `If-None-Match: *`, then re-read privacy and emptiness before minting
the key. The mark and key are changed together using `If-Match`; unrelated RDF is preserved.
An interrupted check leaves the mark, and a crash after sealing keeps the secret key. A key next
to the mark is replaced; existing records without a key are refused. Nothing written before
privacy was established can predict a key-derived record name. These checks and conditional writes
cannot atomically lock ancestor ACRs together with the folder ACR; deployments must keep the
owner's settings and governing access documents owner-controlled.

Inbox children and `settings/access-records/` must be owner-write-only; public Append to the inbox
is fine. A deterministic hash is an idempotency key, not an authenticity proof for requester-writable
snapshots. Resume only as an explicit user-confirmed decision, never an automatic inbox sweep.

For public profile reads, reuse `publicHttpsUrl(url)` (returns the validated URL or throws) and
`publicTransport(publicFetch, signal?)`. Supply an explicit pristine unauthenticated fetch;
the wrapper forces omitted credentials and refused redirects, rejects 3xx responses, and bounds
successful response bodies to `MAX_NOTIFICATION_BYTES` (256 KiB), even without Content-Length.
It does not remove caller-provided authentication headers or undo a fetch that adds credentials;
never supply those headers or an authenticated fetch. The URL check has the DNS limitation above.
`requireStrongEtag(etag)` throws for missing, weak or malformed validators before a conditional
update. `roleFor(modes)` returns `editor` for Write, otherwise `viewer` for Read, and refuses
append-only/empty modes. It is the same mapping used by decisions, including merged targets.

The subpath exports frozen `ACCM`, `DPV`, `ODRL`, `ACL`, `LDP` and supporting vocabulary constants,
`MAX_MEMBERS`, `MAX_NOTIFICATION_BYTES`, `deriveGrantId`, public option/result types, and canonical/legacy
accm helpers. RDF uses `@jeswr/fetch-rdf`, typed accessors/RDF factories, and `n3.Writer`.
Access Manager imports shared vocabulary and
canonicalisation; its UI-specific request/approval interfaces remain deprecated compatibility code.

`ensurePrivateContainerAccess(session, target, { created, storage, acpDialect? })` from
`./roles` returns a `checkOwnerOnly` verdict for a private app container. `target` must be a
container (ending in `/`) below the storage root. Only when `created` is true, meaning the
caller just created the container and has written nothing into it, does it provision an
owner-only manager grant for the container and its members. Any other container is only
verified, never rewritten, so a folder someone shared on purpose keeps its collaborators
and is refused. Verification reads the effective WAC or ACP policy through `checkOwnerOnly`:
owner grants inherited from ACP member policies are accepted, any other inherited or untyped
rule refuses. `acpDialect` is a trusted assertion and defaults to CSS; ESS pods fail closed
without it. Members that already carry their own ACL/ACR keep it, so callers should only
create new member names inside the container. `verifyPrivateDemoAccess(session, target,
owner)` checks the isolated demo backend; real storage cannot pass that demo check.

## Known limitation: `ReadResult.allow` under reactive authentication

With reactive authentication a resource that anonymous requests can read is answered to an
unauthenticated request, whose `WAC-Allow` `user` group is the anonymous caller's (`user` equals
`public`). `@jeswr/storage-client` reports that view as `allow: null` (unknown) unless `user`
grants a mode beyond `public` or grants every mode, so `effective()` returns `null` there and
share/revoke defer to the server instead of refusing. A server that omits the `public` group
gives no way to tell the anonymous view apart, so its `user` modes are taken as the requester's.
The move-destination Control guard in `./roles` (`movePreservingAccess`) reads the same `allow`,
so it refuses only an identified requester without Control. Discovery of the
access link in `share`/`revoke` also uses the same possibly anonymous HEAD; a server that
advertises it only to agents with Control would be `unsupported` on a public resource.

The real-server regression lane is opt-in: from `tools/storage-conformance`, run
`pnpm run test:registration` (starts Community Solid Server on a loopback port). It is not part
of the gate.
