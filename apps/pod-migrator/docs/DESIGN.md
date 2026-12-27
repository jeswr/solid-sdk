<!-- AUTHORED-BY GPT-6.3 Astra -->
<!-- AUTHORED-BY GPT-6.1 Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# Pod Migrator design

Pod Migrator copies everything a user holds in one Solid pod into another pod, in either
direction, and carries the access controls across. The first-class pair is Inrupt PodSpaces
(ESS, Access Control Policies) and solidcommunity.net (Web Access Control). Same-model
migrations (WAC to WAC, ACP to ACP) use the same pipeline.

**No step may make the old pod's data more accessible.** If a rule cannot be expressed
faithfully, a new copy stays owner-only and the app reports it, or the item is left out.
An existing destination can already expose names. In particular, a WAC default can allow
Read of a new empty placeholder until its lock arrives, even during a stop. It carries no
file bytes or original media type. The exact exception is in section 5.

### Threat model and completeness

The migrator trusts the SOURCE server's representation of its own data: that server also
defines and enforces the source policy. A malicious source server can lie about its ACRs
with or without truncation. Completeness against an adversarial server cannot be proven and
is out of scope, including consistently omitting a denial from both serializations. In scope
are honest-but-buggy servers (including CSS 7.2's character-counted Content-Length bug and
similar framing bugs) and broken transports. Independent evidence below means a different
server conversion path consuming the stored stream, under this trust assumption; graph
agreement alone is not a cryptographic snapshot or proof against a lying server.

## 1. Two sessions, two fences

Before connecting, the page checks browser support for IndexedDB, Web Locks, Web Crypto,
URL parsing and cancellation. The local grouping helper works on older Safari. Account
reads use a disposable timer and parent signal. When the sign-in libraries need a missing
`AbortSignal.any`, the page supplies a combiner that forwards the first abort reason.
Weak references let a long-lived session release completed requests.

The app holds two independent page-lifetime `createPodAuth()` instances configured through
`@jeswr/app-session`'s `createAppPodAuth`, `source` and `target`. Their distinct popup redirect
URIs (`<base>callback/source/`, `<base>callback/target/`) namespace pod-auth's persisted stores
by `[clientId, redirectUri]`. Each connection's shared `SessionProvider` restores once and stays
mounted through every migration step. Login calls share a synchronous guard so the package's
popup holder is used sequentially. Global fetch is never patched.

pod-auth owns the automatic boundary from the authenticated WebID's verified `pim:storage`
roots; issuer origins never grant storage credentials. The app separately parses the WebID
profile with its complete-graph checks and requires a choice when several storage roots exist.
This read cannot widen credential authority. Each side passes its account-bound `accountFetch` explicitly to its
private reads, server/access probes and migration adapters; public reads use pristine fetch.

The migration engine receives the side’s `accountFetch` through a scoped adapter. It gets a `PodHttp` per side
(`src/engine/pod-http.ts`), which:

- accepts only a string URL (never a `Request`, never a `URL` subclass), parses it, and requires
  it to be inside that side's storage root by path, not just by origin (`assertWithinPodScope`
  from `@jeswr/guarded-fetch`). PodSpaces serves every user's pod from the same origin, so
  origin alone is not a fence;
- builds the request from that checked string only (this sidesteps the shadowed-`Request`
  credential leak tracked as sst-m040, which needs the caller to hand a crafted `Request` to the
  token provider);
- sends `redirect: "manual"` and treats any 3xx as an error;
- refuses caller-supplied `Authorization` and `DPoP` headers;
- validates any `Location` it acts on against the same root.

Data crosses from source to target only as bytes plus a content type. No header, URL or
`Request` object from one side is ever passed to the other side's `PodHttp`.

## 2. Pipeline

Before the crawl, the options page previews the destination. It encodes a single folder
name, uses the target root for a blank field and accepts an in-pod folder address. The page
and engine both reject overlapping pod roots, reserved folder names, queries, fragments
and dot segments. The check for dot segments runs before URL parsing can collapse them.

1. **Crawl** (read only). Walk the source root breadth first through `ldp:contains`, read with
   `@jeswr/fetch-rdf` and `@solid/object`'s `Container`. Skip auxiliary resources (`.acl`,
   `.acr`, `.meta`, anything advertised as `rel="acl"` or `rel="describedby"`). An established ESS
   source keeps rules at `?ext=acr`, so there only what is advertised is skipped. For every
   resource record URL, kind, content type, size, and its ACL/ACR URL from the `Link` header.
2. **Read access** (read only). Detect the access-control system per side (see section 4) and
   read every ACL or ACR into the neutral model (section 3). Unreadable rules (403 / 404 on an
   advertised ACL) become report items.
3. **Plan** (read-only). Compute each source resource's effective permissions, translate them to the
   target's system, and collect every place the translation is not faithful as a `ReportItem`.
   Also inventory the existing target tree and the target's own root ACL and
   WebID profile document, including paths outside the migration. ACL/ACR URLs shared by
   resources, or documents binding another resource, are unsafe: offer skip/abort. An unreadable
   target inventory stops planning because exclusivity cannot be established.
   Each inventory is bounded at 65,533 items including the root and any in-pod target
   profile probe. Before starting, count the selected new items against the same target
   limit, so the next plan can check the resulting pod. A server paginating either listing
   is refused. Skipping the rest could hide a shared access document.
4. **Review** (UI). Show the plan: resource counts, bytes, and every report item with its
   options. Nothing has been written yet. The user resolves each item or aborts. Resolutions can
   be applied in bulk to items of one kind that offer the same options. Groups stay separate.
   Bind a replacement to the reviewed destination ETag and the source version. Without
   a strong source validator, retain the digest and type of the reviewed input before
   rewriting. A failed comparison never authorizes replacement.
   For matching RDF, retain the address lookups that can be affected by a choice.
   Resolve these again after applying **Keep both**. A changed address invalidates the
   earlier match. The plan asks whether to update the referring file when safe. Declining
   leaves it untouched, reports the old links and prevents a verified result.
5. **Execute** (writes, target only). Recheck source and target access before any mutation.
   Up to four independent metadata reads run together. Wait for each batch and repeat the
   proof on the fresh documents before writing.
   Repeat the first three steps for one file at a time, then share what arrived.
   - *Read.* Fetch and validate the next file, including any requested IRI rewrite. Skip
     unreadable, missing, malformed and changed files individually. Files that fail this
     first read trigger no folder, placeholder or ACL writes. Keep a SHA-256 digest of the
     exact upload bytes and release the body after the write. Memory for file contents
     depends on the largest file and its conversions. Metadata scales with the item count.
     Recheck the source immediately before filling a file and after review for files
     already matched, including those still waiting for sharing. A missing or refused
     file or a narrower source rule can invalidate a pending grant. Leave the item out,
     retain the lock and prove the remaining work again where independent. If retaining
     the current target access would be unsafe, refuse the affected plan.
   - *Lock.* Create missing parents top down. Empty source folders also move. Immediately
     after creating a folder, write an
     owner-only ACL/ACR on it (owner gets Read, Write, Control on the container and its members;
     nothing else). Read back the exact lock and pin its access document and version before
     adding contents. Before writing any resource directly into a target container that already
     existed before the migration, first create it empty, lock it owner-only, then write its
     content.
   - *Copy.* Create each new file's zero-byte placeholder with `application/octet-stream; move=<uuid>` and
     `If-None-Match: *`, lock it, then PUT its bytes with the placeholder's ETag in `If-Match` (never
     overwrite unless the user chose "overwrite" for that path). Pass file bytes to the
     authenticated fetch as a Blob so a sign-in challenge can replay even a large upload.
     RDF documents may optionally have
     source-pod IRIs rewritten to target-pod IRIs (parse with `@jeswr/fetch-rdf`, rewrite terms,
     serialise with `n3.Writer`); off by default the bytes are copied verbatim.
     All network RDF reads use one validated reader: file bodies, containers, anonymous groups,
     WebID storage discovery, access-system discovery, ACLs/ACRs, execution rechecks and verification.
     It consumes bytes, decodes RDF with fatal UTF-8 and rejects bodies shorter than visible
     Content-Length on basic/default responses without an exposed non-identity encoding. Fetch decodes compression,
     and browser CORS can hide Content-Encoding while exposing Content-Length. Compression can
     expand small bodies: a shorter CORS body with no visible Content-Encoding is treated as
     length-free. A longer decoded body remains accepted. Exposed compressed lengths are not compared.
     Stream, length, decoding and integrity failures carry the resource URL. A failed inventory
     of a folder blocks the plan. Individual file refusals are listed with reasons in
     `MigrationResult.skipped`. If none could be copied the diagnostics also appear against the
     affected destination in `MigrationResult.failed`.

     CSS 7.2's memory backend can count string characters after PATCH, so a response can end
     exactly between triples, parse successfully, and match an incorrect Content-Length. HEAD
     repeats that length. For non-JSON RDF with non-ASCII bytes matching a visible length and
     no exposed non-identity encoding, prefer a different serialization via
     `Accept: application/ld+json`. Strict UTF-8, full JSON syntax and RDF parsing with remote
     contexts refused establish JSON-LD completeness even with Content-Length. If unavailable,
     echoed in the original media type, or unparseable (including a remote context), fall back
     once to N-Quads, or TriG when the original is N-Quads. Length-free non-ASCII data uses the
     same negotiation. This supports servers offering Turtle and JSON-LD without N-Quads.
     **Every security-relevant read requires this check even when the first response
     has no Content-Length or exposes compression**: no supported server has independent evidence
     that its original representation always counts bytes. Merely lacking Content-Length is not
     completeness evidence for a security decision from CSS or another unestablished server.
     This includes ACLs/ACRs and their discovery, anonymous group membership, WebID storage
     discovery, and target container inventories establishing whether an access document is shared,
     during both planning and execution rechecks. A truncated inventory can hide a private sibling
     sharing the destination's ACR; uncertainty therefore stops before any grant or write.
     Require the requested returned media type, strict parsing, and dataset isomorphism
     (including blank nodes and named graphs) with the original bytes. The N-Quads/TriG fallback
     additionally requires no Content-Length. The different media type must exercise conversion;
     an echoed original serialization does not qualify.
     Installed/live CSS 7.2 confirms conversion consumes the full stored stream and omits the
     stored length. This CSS conversion behaviour supplies independent evidence within the
     stated threat model. Matching lengths or ETags alone do not supply evidence; JSON-LD's
     complete syntax frames its body independently. A graph mismatch always fails before
     writing that file, without trying another conversion. An unavailable conversion
     (including errors or an echoed original media type) fails closed for security-relevant reads and
     data matching a visible length. Plain source files and source container listings remain data:
     length-free data keeps its received bytes without a warning when conversion is unavailable:
     there is no evidence of truncation. An agreeing conversion
     uses the graph-only path below. ASCII RDF and opaque resources need no second GET.

     **Verbatim copying warns when completeness depends on graph isomorphism.** A dataset
     deduplicates triples, so even an agreeing complete alternate graph cannot establish that
     the original bytes include a trailing duplicate triple, comment or whitespace. Those
     carry no RDF meaning, and refusing would block every non-ASCII Turtle file on servers
     that stream conversions, so the data file is copied from the received bytes with a
     `warn` log entry naming it. Access documents are never copied as bytes; they are
     translated from the proven graph. Explicit IRI rewriting
     parses and reserializes RDF anyway; duplicate lexical triples are not preserved in
     that mode. Byte verification compares the SHA-256 digest of the target response against
     the digest computed before upload, without requesting another serialization.
     Different bytes fail verification.

     JSON-LD copies validate the complete JSON syntax and UTF-8 without expanding any context.
     JSON's closing delimiters establish the document boundary, so a character-count cut cannot
     discard graph data while leaving a valid complete JSON document. Access reads and IRI
     rewriting additionally parse RDF with remote contexts refused. The migrator never fetches
     remote JSON-LD contexts, even for an otherwise intact document.

     An access document whose byte integrity or completeness cannot be established offers
     **skip / abort**, including for descendants. It cannot be downgraded to an owner-only copy.
     Other unsupported but intact source policy shapes retain the conservative owner-only option.

     Residual limits: these checks operate within the source-server trust assumption above.
     Successful conversion streams are assumed to serialize the stored graph completely;
     a server consistently lying in both responses is out of scope. An arbitrary wrong byte
     length on all-ASCII RDF or opaque bytes cannot be proven complete without a trusted digest
     or server-side snapshot. Separate reads are not an atomic snapshot: a concurrent graph
     change can cause safe refusal. JSON syntax validation is integrity evidence, not JSON-LD
     context expansion or semantic validation. The extra completeness check uses one alternate
     GET when JSON-LD works, at most two with fallback, and one graph comparison per affected
     read; other media types incur no extra request. Isomorphism uses a bijection of at most
     64 blank nodes and a 100,000-step search budget; larger or harder proofs, and non-identical
     quoted-triple graphs, fail closed.
     There is no new remote-context, HEAD-length or unbounded negotiation loop.
   - *Grant.* Write the final ACLs/ACRs **bottom up** (deepest first, containers after their
     members). A WAC lock with the exact final permissions on the item and members
     stays in place and goes through final verification without another PUT. Count a
     confirmed child folder immediately so its parent can finish on the same Continue.
     Unexpected children prevent sharing. WAC requires a child's own ACL. For ACP, repeat
     the source proof and compare each child's effective access before and after adding the
     parent rule. A default cannot change access to a child, even if an owner made it
     private while the old pod still allowed public Read.
     A listed item the person excluded or chose to keep can block the grant on its
     folder and on enclosing folders. Keep each grant pending with its lock version.
     Exclude it from the prompt to continue this plan after verification. A later
     plan that includes the item can finish sharing after the same ownership and
     child checks. Report the reason only for folders confirmed private at the end.
     A skipped file absent from the listing cannot block the folder.
     Serialize and validate the grant before the last checks. On every attempt, check
     descendants and groups first, then read old rules from the root down, ending
     with the folder's own rule. For a file, read back the copy, check the original
     while discovering its rule address, then read that rule. A final destination HEAD
     must still give the checked strong version and access address. Reject a conflicting
     type too. This costs no extra file download. The conditional PUT protects the rule
     version. It cannot bind the file and rule to a single transaction, so an edit after
     the last check could receive the earlier sharing.
6. **Verify.** Re-read each written ACL/ACR, re-parse it, and compare it with the planned rules.
   Read back each selected file, including earlier matches, with its media type in `Accept`.
   Compare its SHA-256 and type to the result of the final choices. A remaining temporary
   parameter fails verification, including on zero-byte files. Check the current source
   version and type. With a weak or missing validator or a missing or conflicting type
   on HEAD, reread the source and compare the input and rewritten output. Repeat these checks after recording a grant
   intent, before sharing and on a retry. Drift after upload and a file-specific read-back
   failure both prevent verification. Remove that item from the counts and continue checking
   the others. Its copy may still be present. A persistent service outage pauses the move.
   Sharing left to finish is reported separately.
   The downloadable report lists checked folders separately.
   App registrations use only confirmed locations, including empty folders. A claim of
   owner-only access, even after a quota refusal, requires a fresh effective-policy check.

Cancel is available at every step. During execution, finish any necessary owner lock before
stopping. Copies keep their safe permissions. The report lists what was and wasn't done.
A bounded tab summary is optional. The complete report is
available to download. Neither is executable.

### Continuing an interrupted move

The browser stores one header per move and a small IndexedDB row per item, keyed by move
ID and source address. The header is keyed by source and target WebIDs and pod roots in order,
destination, and link and identity choices. It includes account setup choices and counts
of exclusions and answers. Each row can hold paths, stage, pending sharing, access address,
a random creation identifier, validators, content type, SHA-256, exclusions and review
answers. No bodies, credentials, raw rules or logs are written to IndexedDB. Records are
read in batches of 512. Save the header and selections together before the first write.
Each later receipt retains the choices for that item.
A Web Lock on the destination pod excludes concurrent writers, including account setup and
deletion of a record. The locked start checks the revision read during planning, so a stale
review in another tab cannot write after the first tab finishes. Browser closure releases the
lock. Storage failures pause writes. A completed record can be removed locally.

Continuing carries the move ID and settings through lock conflicts and retries. Check
saved choices before offering Continue and again under the lock. An incomplete record
cannot start a move. Keep explicit exclusions, including clashes the person skipped,
even if the clash disappears. Preserve answers for temporarily absent items. A new plan
inventories both pods and restores safe answers. Show prior replacements and sensitive
sharing choices for fresh approval. Starting always requires a new confirmation.
Repeating a finished move with the same settings checks the saved exclusion count
and offers those exclusions as editable defaults. Keep the new selection across a
tab conflict. Prior approvals from a completed move never answer new questions.

The execution record covers folders and files. It records an intent before creation or
sharing, so a missing response never authorizes a blind repeat. A new plan inspects the
actual resource and access document. A creation intent alone does not establish ownership.
For an empty item still waiting for its lock, the person can choose to finish or leave it
alone. For a file, this requires a strong version, including when the source is empty too.
For a folder, check again before locking that no child has appeared. Prove the empty step
and the lock again before copying, including under inherited WAC Read.
The single `ownership` check in `record.ts` looks for the exact empty creation marker,
or for both the recorded strong content validator and the recorded strong lock validator
at the same access address. A folder's listing changes with its children and may have
no validator. Its unique lock identifier, unchanged lock version and fresh membership
checks cover that case. A missing folder ETag is represented consistently as `undefined`.
Equal permissions alone cannot establish authorship. Losing the lock response leaves
no recorded lock version, so even an identical saved lock requires a choice. The default
leaves it alone, including the contents of a folder. A skipped `finish` answer defers
the branch for this run. It cannot count as a checked child when granting access to
the parent. Keep the answer for review on Continue, without turning it or its descendants
into saved exclusions. Keep separate exclusions inside the branch. **Finish the move here**
lets the person approve completing a recognized item. Pending paths without receipts confer
no authority.

## 3. Neutral model

```ts
type Mode = "read" | "append" | "write" | "control";
type Subject =
  | { kind: "agent"; webId: string }
  | { kind: "public" }                 // foaf:Agent / acp:PublicAgent
  | { kind: "authenticated" }          // acl:AuthenticatedAgent / acp:AuthenticatedAgent
  | { kind: "group"; group: string }   // WAC acl:agentGroup (vcard:Group IRI)
  | { kind: "creator" } | { kind: "owner" } // ACP only
  | { kind: "client"; clientId: string }   // ACP acp:client
  | { kind: "issuer"; issuer: string }     // ACP acp:issuer
  | { kind: "vc"; vcType: string }         // ACP acp:vc
  | { kind: "origin"; origin: string };    // WAC acl:origin
interface Grant {
  modes: Set<Mode>;
  /** Disjunction of conjunctions: the grant applies when every subject in ANY clause matches. */
  who: Subject[][];
  /** Subjects that must NOT match (ACP noneOf). */
  except: Subject[];
  appliesTo: "resource" | "members" | "both";
  source: { url: string; node: string }; // provenance for the report
}
interface Denial { modes: Set<Mode>; who: Subject[][]; except: Subject[]; appliesTo: ...; source: ... }
interface EffectivePolicy { grants: Grant[]; denials: Denial[] } // per resource, after inheritance
```

`write` implies `append` in both systems; normalise on read.

### Reading WAC

Per the WAC spec: an authorization with `acl:accessTo` applies to the resource, `acl:default`
to the container's members. Subjects are the union of `acl:agent`, `acl:agentClass`
(`foaf:Agent` = public, `acl:AuthenticatedAgent`), and `acl:agentGroup`. `acl:origin` is an
extra condition ANDed with the subject (one clause per subject, each with the origin added).
Effective policy of a resource: its own ACL's `accessTo` authorizations when it has an ACL;
otherwise the `default` authorizations of the nearest ancestor ACL. A child ACL replaces, never
merges with, the inherited defaults.

### Reading ACP

Per the ACP spec: an ACR's `acp:accessControl` applies to the resource, `acp:memberAccessControl`
to all descendants and is **additive**: a descendant cannot remove an ancestor's member
controls. CSS source and all target proofs use that algorithm. ESS sources use the stricter
intersection of additive and default-only readings described in section 5. Each access control
applies policies; a policy has `acp:allow` / `acp:deny` modes and
`acp:allOf` (all matchers must match), `acp:anyOf` (at least one), `acp:noneOf` (none). A
matcher ORs the values within each of `acp:agent`, `acp:client`, `acp:issuer`, and `acp:vc`,
and ANDs the different attributes that are present (as CSS's reference evaluator does).
`acp:agent` may be `acp:PublicAgent`, `acp:AuthenticatedAgent`, `acp:CreatorAgent`,
`acp:OwnerAgent`. A mode is granted when an applicable policy allows it and no applicable
policy denies it. Control is access to the ACR itself (`acp:access` / control mode as the
server implements it; verify against both the spec copy and CSS's ACP implementation).
Translate `allOf`/`anyOf`/`noneOf` into the `who`/`except` normal form; a policy whose
expansion exceeds 64 clauses is a report item (`too-complex`) rather than silently truncated.

CSS evaluates every `acp:resource` statement in each ancestor ACR. For each statement it
selects `accessControl` when that IRI equals the requested target and `memberAccessControl`
otherwise. Filtering the document down to the current resource's node is unsafe. The source
reader retains foreign-node denials conservatively for both resource and member scope, even
where placement is uncertain. Foreign grants that cannot be placed faithfully, detached
constructs, unknown ACP predicates, and ambiguous resource bindings make the document unknown
(owner-only/skip/abort). ACR-self policies map to Control only for an independently established
ESS source. CSS derives ACR access from Control on the protected resource through
`AuthAuxiliaryReader`; ineffective ACR-self or `acp:access` grants must never become destination
Control. CSS's `acp:PublicClient` matches any client context. ESS source grants with
any client condition, including `PublicClient`, require an authenticated agent under the
narrower plausible login requirement;
ESS source denials and grant exclusions retain the broader plausible wildcard reading.
An ESS source ACR may also be one that Inrupt's client wrote without a type or `acp:resource`, and
its management policies may hang from an access control (`acp:access` on `#defaultAcrAccessControl`).
Policies and matchers nothing links to have no effect there; rules kept in another document, or on a node that
the ACR's own address does not lead to, make the ACR unreadable. `acp:accessMembers` counts for denials;
its grants are reported. Target documents must have exclusive resource/ACR-self scopes on read and
verification: conservative denials cannot mask a broader server-effective grant. Typed ESS
ACR roots without `acp:resource` are supported only for an established ESS source and without
competing resource bindings. Mode IRIs never identify the server: ESS 2 and CSS both use `acl:*`,
and `acp:Read`/`Write`/`Append` belong to much older ESS releases. Uncertain source denials remain restrictive;
existing target denials count only when their scope and enforcement are established.

## 4. Detecting the system

Follow `Link: <…>; rel="acl"` from the root. If that resource is advertised as
`acp:AccessControlResource` (Link `type`) or parses to triples using the ACP namespace, the side
is ACP; if it uses `acl:Authorization`, WAC. If the root has no ACL link, or the two signals
conflict, the side is `unknown` and the plan refuses to translate permissions. An unknown
source may be copied owner-only into an established target system; an unknown target must abort.

Access-control language and server implementation are separate discoveries. On each storage
selection, the browser establishes `PodSide.implementation` from non-RDF evidence: an HTTPS
storage hostname under `*.inrupt.com` (default port) establishes ESS. An OIDC issuer, including
the live session's `https://login.inrupt.com/`, identifies the login provider and cannot
establish where the pod is hosted or its implementation. Otherwise a
successful root HEAD response's exposed `X-Powered-By: Community Solid Server` (optionally
with `/version`) establishes CSS, and `solid-server/version` establishes NSS. If HEAD supplies
no usable header (or is unsupported), try a root GET. Redirects, failures, unavailable CORS
headers, RDF claims and page/user input cannot establish the implementation. Otherwise it
remains unknown. Each connection card shows the result; unknown ACP targets explain why they
are blocked and how to reconnect after the provider exposes its header or choose another pod.
Detection is repeated for each session/storage selection, with stale results discarded.

## 5. Translation rules

**Read SOURCE conservatively, write only established TARGET semantics, and prove the documents
that will actually exist.** Whenever server implementations disagree (ESS/CSS/NSS dialects,
legacy predicates, ACR-self policies, `acp:access`, `acp:Read`-style modes, typed ACRs without
`acp:resource`), an uncertain grant counts as not granted and produces a report item offering
skip/abort. An uncertain denial or exclusion counts as applying. A document whose grants cannot
be interpreted safely is reported as `acl-unreadable`, with owner-only/skip/abort; its descendants
also fail closed. `acl:defaultForNew` requires an independently established NSS source. Without
that evidence it cannot be promoted to an inherited grant, because CSS 7.2 reads only `acl:default`.

For an **ESS source**, establish mode activation before normalizing vocabularies: only known
`acl:*` modes in grants are active, as Inrupt's own client writes and reads them (`setModes` and
`getModes` in @inrupt/solid-client 4.0.0). `acp:*` and other unestablished grant modes are omitted and
reported as `condition-unsupported` with skip/abort. Source denials retain the broader reading
of both mode vocabularies. Unestablished issuer/VC conditions in a denial's `noneOf` matcher
remove that entire exemption, including any established conjuncts; the denial then applies
more broadly, independently of the target's ability to enforce that condition. Report this
as `condition-unsupported` with skip/abort. Unknown graph constructs still fail closed.

ESS member-policy documentation conflicts: the
[ACP effective-policy algorithm](https://solidproject.org/TR/acp#effective-policies) is additive,
while [Inrupt's ACR guide](https://docs.inrupt.com/guides/access-control-policies#access-control-resource-acr)
describes ancestor policies as defaults when a child lacks explicit policies. Take the
strictest reading of both for ESS sources: ancestor member **grants** contribute only when
the resource's own ACR has no explicit resource or ACR-access grants; ancestor member
**denials always contribute**. This covers `memberAccessControl` and `memberAccess` alike.
An own ACR without any policy does not suppress ancestor grants. When the stricter reading drops
access that the additive one would give somebody else than the owner, one `inherited-access-dropped`
item for the whole pod names those files. CSS sources retain
the additive algorithm validated against installed/live CSS. Existing targets always use
the widest, additive reading, including ESS targets. When writing ACP, materialize ESS source
permissions per existing resource and omit shared member grants, with `inheritance-narrowed`
per-resource/abort, so target additivity cannot undo the stricter source reading. Future
children receive owner access only.

**Read existing TARGET access documents with the WIDEST plausible reading.** This applies to
the resource's ACL/ACR and every ancestor document that can apply, during planning, the fresh
pre-write phase proof and verification. A grant with a condition or shape we cannot fully
evaluate counts as granting to everyone, or the path is refused with `acl-unreadable` and
skip/abort. It is never silently narrowed or dropped. This implementation refuses unsupported
target shapes. A denial counts only when that implementation
provably enforces it in that scope; unknown denials are not trusted. ESS resource-level
`deny acl:Control` cannot restrict ACR permissions inherited through `memberAccess` and is
ignored in the target proof. Partial ACR Read/Write permissions are refused rather than
conflated with full Control. Existing CreatorAgent and owner-like role matchers require
trusted server creator/owner metadata; otherwise their grants may identify a stranger.
The engine currently has no trusted creator metadata channel and refuses such target
documents. The symbolic prover never equates an unknown creator with the target owner.
The fake pod and independent oracle use server semantics and retained creation metadata,
including collaborator-created resources; they must not repeat source-reader restrictions.

**Closed allowlist for targets without live validation (ESS and any non-CSS ACP).** Before
modelling an existing document, require the complete graph to fit these shapes. Apply this
check to the destination resource and every ancestor whose member controls can apply, during
planning, the fresh pre-write proof and verification. CSS retains its live-validated model.

- One ACR root, exclusively bound by `acp:resource` to this resource, with resource and/or
  member controls. The existing ESS typed-root fixture also permits exactly one typed
  `acp:AccessControlResource` root without `acp:resource`; competing roots are refused.
- `acp:accessControl` / `acp:memberAccessControl` link to controls containing exactly one
  `acp:apply` policy. A policy has only `acp:allOf` matchers, optional `acp:noneOf` matchers,
  and either allow or deny modes from **acl:Read, acl:Write, acl:Append, acl:Control**.
  An old `acp:*` name in an allow counts as if it were active; in a deny it is refused. At least
  one positive matcher is required. The writer's inert resource policy for a Control-only
  rule may have no modes. Write/Append denials must still satisfy the existing paired-mode rule.
- Each matcher contains exactly one `acp:agent`: an explicit WebID, `acp:PublicAgent`, or
  `acp:AuthenticatedAgent`. Multiple emitted matchers may form a conjunction or exclusions.
- `acp:access` / `acp:memberAccess` link directly to policies with the same matcher shape and
  **exactly acl:Read + acl:Write** in one polarity, matching emitted ACR Control policies.
- Correct role types (`AccessControlResource`, `AccessControl`, `Policy`, `Matcher`) are optional
  except on the unbound typed root. No other types, predicates, detached nodes, named graphs,
  competing node roles, or extra triples are permitted, including on policies and matchers.

This admits the migrator's owner locks and simple grant/denial output. It refuses ACR Append,
partial ACR permissions, `acp:` mode IRIs in denials, `PublicClient`, client/issuer/VC and
owner/creator role matchers, `anyOf`, and unknown constructs in full, without partial modelling.
An unallowlisted document makes the entire destination path an `acl-unreadable` report item
with **skip / abort**; the plan writes nothing beneath it. ESS output omits client/issuer/VC
grant clauses and exclusions and broadens affected denials, with report items, so generated
documents obey the same grammar. The fake independently checks this grammar for target writes
and in the dialect matrix; its hostile-source evaluator remains separate. The typed-root
fixture is an offline contract, not a captured fresh PodSpaces ACR or live ESS validation.

`PodSide.implementation` is an optional, trusted caller assertion (`css`, `ess`, `nss`), established
independently of editable access RDF. An unknown source uses conservative readings; ACP target
writes require established CSS or ESS semantics and otherwise offer only abort. Never infer ESS
from an `acp:*` mode IRI. Source ESS variants are isolated in `systems/acp.ts`; live PodSpaces
validation still requires a real account. Existing target restrictions that cannot be proven
effective are refused, so an ignored denial cannot mask a broader target grant.

Never rely on a condition the target might not enforce. In particular CSS 7.2's configured WAC
checker chain ignores `acl:origin`: origin-restricted grants are unsupported on **every WAC and
ACP target**, with skip/abort. Preserving the condition's RDF text is not a safe translation.
ESS issuer matching has no established enforcement evidence, and the generic `acp:vc` type
equality used by the fake is not evidence of ESS's documented credential-grant processing.
Client-, issuer- or VC-conditioned grants to ESS are omitted with `condition-unsupported` and
skip/abort; grants with those exclusions are omitted with `exclusion-unsupported`. Denials
are applied without those conditions or exclusions, with a `deny-unsupported` report item;
an otherwise empty positive clause becomes public. Other established conjuncts remain.
CSS ACP output uses resource `acl:Control`; it does not emit ineffective ACR-self or `acp:access`
controls. Only established CSS 7.2 enforcement or the explicitly selected ESS behavior documented
in `systems/acp.ts` may be written.

The target proof replays empty creation, owner-only locking, content copying and bottom-up
granting in executor order. It recomputes effective permissions from the access documents left
after **each** mutation, for every affected resource. Replacing a document removes its old grants,
denials and exclusions from all descendant proofs. Repeat this proof against freshly read target
documents before the first write; semantically equal initial permissions can conceal changed
ancestor policies behind a denial that will be replaced. Both passes use the same incremental
replay. Adding an item checks that item. Replacing a document checks its resource and every
present descendant, including children with their own ACR. Other resources cannot consult that
document. Inventory, link discovery, planning, review and replay yield to the page
after about 6 ms of work between checkpoints. A single listing, parser or proof operation
can take longer. The tests measure the longest timer gap and compare this traversal
with a full replay over generated policy trees.
Saved exclusions are indexed by path. The screen counts the target inventory, destination checks,
comparisons and fresh preflight reads separately so a long run shows which work remains.
Files that match earlier copies still count toward final verification on a sharing-only resume.
One new damaged file is reported separately even if there was no new upload.
Review raises a structured `PlanBlock` with the path and failing condition. The UI distinguishes
missing file or access versions, wider permissions, loss of owner access and an inconclusive
proof. An unexpected failure does not imply that the choices would widen access.
Existing paths kept by skip/overwrite and
root merges retain their actual documents. No proof may rely on an orphan ACR denial after locking
has replaced that ACR. Every partial execution state must remain safe.

On a WAC target a kept folder's defaults apply **before** the new item's lock exists.
An anonymous GET can return 200 during that step and after a tab closes there. The
exception permits Read of the empty placeholder only. A reader can see the name in the
listing, zero bytes and the neutral type with its random parameter. Folders use the
server's empty RDF listing. The review warns about names. Extra append, write or control
rights and an orphan ACL at the new address remain unsafe. ACP member controls are
additive, so ACP has no such exception.

CSS applies Write→Append implication after ACP denial subtraction. To keep this representable,
translated denials of either mode deny both; existing target denials of just one mode are refused.
CSS supplies no owner/creator/VC matcher context: uncertain exclusions cannot weaken a source
denial and cannot be relied on as target restrictions.

Translation works on effective policies, never on raw documents. The rules below describe how
the translator computes a candidate. When a decision drops a clause or condition, the migrator
also proves that the candidate covers the original effective permissions, accounting for the
two owner identities and any explicitly chosen group snapshot. If it cannot, the whole item
is copied privately and reported. This includes folder defaults. Where an additive ACP rule
would reach a child that needs to stay private, the plan offers separate rules for each
existing item on that branch. Unrelated folders keep their own defaults. A new grant cannot rely on
the absence of a child that arrived during a pause. The executor lists the folder again and
checks its children's own controls before sharing. The target owner (the WebID
signed in on the target) always gets `read`, `write`, `control` on everything written, so the
migration can never lock the user out; this is not a widening because the owner already
controls the target pod.

| Source construct | To WAC | To ACP | If not faithful |
|---|---|---|---|
| agent, public, authenticated | same | same | — |
| WAC `agentGroup` | same | no equivalent | `group-unsupported`: **skip** (drop the grant) / **expand** to the group's current members, read anonymously at plan time only when publicly readable, shown as a list, with a warning that later membership changes won't follow / **abort** |
| WAC `acl:origin` | enforcement unestablished (CSS ignores it) | no equivalent (`acp:client` is a client id, not an origin) | `origin-unsupported`: **skip** / **abort**. Drop the affected grant clause; never retain or remove only the condition |
| ACP `client`, `issuer`, `vc` in a clause | no equivalent | CSS client/issuer retained; ESS client/issuer/VC and CSS VC unsupported | `condition-unsupported`: **skip the clause** / **abort**. Never drop just the condition |
| A condition or exclusion on the source or target owner's own access | dropped | dropped where unsupported | no item: the owner has full access to everything in the target |
| ACP `acp:vc` SolidAccessGrant (an access grant, written by Inrupt's `setVcAccess`) | no equivalent | unsupported | one info item `access-grants-dropped` for the whole pod, with every address in `affected` |
| ACR management of Read alone (`controlRead`) | no equivalent | no equivalent | dropped without an item: nothing in either target language states it |
| ACP `noneOf` exclusions | no equivalent | same | `exclusion-unsupported`: **skip the grant** / **abort** |
| ACP `deny` | subtract it when the denial's subjects exactly cover a grant's clause; otherwise | same | `deny-unsupported`: **drop every grant the denial overlaps** (narrowest) / **abort** |
| ACP `creator` / `owner` | target owner WebID | same | info item `owner-mapped` |
| Grant to the source owner's WebID | kept verbatim (it is the same person, and they may still use that WebID). Dropped when the person says that they are leaving and the two WebIDs differ | same | info item per resource; when dropped, one `source-owner-dropped` for the pod |
| WAC child ACL narrower than an inherited default | write the child ACL | ACP inheritance is additive, so the parent's member rules would reach the child | `inheritance-narrowed`: **per-resource** (no member controls on that parent; every existing descendant gets its own explicit controls; new files added later inherit nothing) / **abort** |
| ACP member controls + own controls | CSS source: union; ESS source: own grants suppress inherited grants, inherited denials remain | CSS source: union; ESS source: materialize strict effective controls per resource | ESS→ACP: `inheritance-narrowed`: **per-resource** / **abort** |
| Source ACL/ACR with unproven integrity/completeness | — | — | `acl-unreadable`: **skip the resource and subtree** / **abort** |
| Unreadable source ACL/ACR | — | — | `acl-unreadable`: **owner-only** / **skip the resource** / **abort** |
| Unreadable, ambiguous or shared target ACL/ACR | — | — | `acl-unreadable`: **skip the resource** / **abort**. Owner-only cannot remove unproven existing restrictions or additive ancestor grants |
| Unknown source access-control system | — | — | `acl-system-unknown`: **owner-only for everything** / **abort** |
| Unknown target access-control system or unestablished ACP implementation | — | — | `acl-system-unknown`: **abort** |
| File already matches | — | — | Skip the upload and verify the selected copy. When a receipt shows pending sharing and the app’s own lock still matches, finish sharing after the same proof. Without a receipt, eligible private copies get one `not-shared` question with **owner-only** (suggested) or **per-resource** (share again). Preserve changed rules. Only a fresh owner-only check can put a copy in `stillPrivate`. |
| Matching page whose links may change | — | — | `update-links` offers **skip**, **overwrite** when the path and version allow it, or **abort**. An unchanged final address keeps the match. |
| File with different contents | — | — | `target-exists` offers **per-resource** (keep both using a free `name-from-old-pod.ext`), **skip**, **overwrite** (keep existing permissions) or **abort** when the path can be reviewed safely. An unfinished empty placeholder can receive the planned sharing after the person chooses to finish it. |
| Existing folder | — | — | `target-exists` offers **per-resource** (keep the folder and its rules, copy children with explicit controls), **skip** the subtree or **abort**. Warn when more people can see names. Use a separate folder beside an unsafe one when others could change more than before or additive member rules would widen access. Later plans recognize that folder. |
| Interrupted folder | — | — | A pending folder with the recorded owner lock can finish sharing automatically after the child checks. An empty folder still missing the lock needs a `finish` choice to continue, skip the subtree or abort. |
| Target WebID profile document, target root ACL/ACR | never overwritten | never overwritten | `protected-target`: **keep both** as above (a file that differs) / **skip** / **merge grants** (root only, when the existing controls are readable, exclusive and proven safe: add translated root grants while keeping owner Control) / **abort** |
| A name the target can't hold: a file beside a folder of the same name, two spellings of one name, an encoded slash, a broken or double percent escape, `$.` before the extension (not on ESS) | — | — | `name-conflict`: **skip** (a folder with all it holds) / **abort**. Never a failed run |
| A file or folder of the person's own whose name ends in `.acl`, `.acr` or `.meta` (ESS source) | copied as `name.meta.txt`, a folder as `name.acl-from-old-pod/` | same on CSS; its own name on ESS | info item |
| Source `.meta` / description resources | not copied | not copied | info item |

An interrupted empty file may still need its final content type even when its source has zero
bytes. If the upload was in flight, compare the type and bytes before deciding to fill it
or finish its sharing. A matching file that never had a target ETag still gets a full read
and hash comparison. Losing a previously seen ETag after review invalidates that match.

After a source edit, an unchanged copy from the last verified move can be updated at its
existing name, including a name beside an earlier clash. This recommendation needs the
same strong target version, unchanged sharing evidence and the permission proof. It still
requires a choice. An edited target, including a file the person emptied, keeps the
suggestion to keep both. The plan shows each available Last-Modified date. Replacements
and access edits require a single strong ETag. A weak tag, wildcard or list cannot
authorize a write. Unchanged strong versions can save both comparison downloads for
files outside the RDF formats the app can rewrite. Recompute RDF matches even when
turning updates off. A weak source version needs a fresh read. All selected matches
still undergo a full final hash check. A sharing-only receipt uses the current match's
hash, type and versions. Verification never adopts a later owner's version.

Target addresses are never the old path pasted after a new root. `targetUrlFor` (`target-url.ts`)
gives every path segment the one spelling Community Solid Server accepts
(`encodeURIComponent(decodeURIComponent(segment))`); it answers 401 for any other, such as a
literal `:`.

HTTP reads, conditional PUTs and conditional DELETEs have up to three attempts, with exponential jitter, abortable waits
and a `Retry-After` floor. A delay over 30 seconds pauses the move. A file download or
read-back interrupted after the headers gets up to three complete reads, each with fresh
headers. A malformed or mismatched body is a file error. A PUT with an uncertain
outcome first gets a fresh GET. Check exact bytes and type for a file, including the
presence or absence of its temporary marker. Check the complete graph including unique
rule identifiers for an access write. Repeating the PUT requires the original precondition and a fresh
check of any permissions or content on which the write depends. An ambiguous folder creation
requires a new inventory. The browser requests a screen wake lock and releases it on every
exit. The person can continue after a lost connection, a sign-in prompt, a busy service or
lost space. Persistent 408, 425, 429, 502, 503 and 504 responses pause the move.
An isolated file returning 500 after retries is left out. A broken public group list
cannot authorize expansion. Continuing always builds a fresh plan.

If a lock or fill is refused, remove an empty placeholder only with fresh evidence
that it belongs to the move and a strong `If-Match`. After an uncertain DELETE, HEAD
checks for absence or the same version. A retry rechecks the lock, access address
and emptiness. A confirmed absence clears the old authority with a `removed` receipt.
An unresolved cleanup is listed for review and prevents a verified result.

A 413 to a file's content means that this file does not fit. The file and any that is no
smaller are `skipped` as too big, and the smaller ones are still tried. For an upload over
100 MB Cloudflare can hide this answer. A lost reply counts as this refusal only after a GET
confirms that the previous version remains. A 507, a second refusal, or a refusal for a folder,
an empty placeholder or access rules, means the target is full. The run stops copying, attempts
conditional removal of its own unchanged empty item, finishes the sharing and checks of what
arrived, and returns `stopped: "quota"` with one
`failed` entry. The rest is `skipped`. The `sharingLeft` list contains only arrivals whose
sharing did not fit and whose final rules still admit just the owner.

Each report item records the source URL, the source rule text (the triples involved, as Turtle),
what each option would write, and a short plain-English explanation. Every "nearest safe" option
is checked mechanically: `assertNotWider(sourceEffective, plannedTargetEffective)` runs over
every resource before execute, and execute refuses to start if it fails.

### Implementation closure matrix

A source grant is usable only when its source implementation can satisfy its conditions.
CSS supplies no owner, creator or VC context: those positive grant clauses are dropped with
`condition-unsupported`, provenance RDF and skip/abort. Other active clauses survive. Established
CSS exclusions on absent attributes are ineffective and removed; unknown-source exclusions
remain restrictive. ESS client-only grants are inactive. The reader accepts the conservative
ESS subset in which each required matcher includes an agent attribute and no unestablished
issuer/VC condition. Source denials use the broadest plausible positive matching and narrowest plausible exclusions, so a missing
agent cannot weaken a denial. Unestablished ESS issuer/VC conditions are unrestricted for
positive source denials and grant exclusions; denial exemptions using them are removed entirely. ESS source `PublicClient` grants require login; an
otherwise public clause becomes authenticated. ESS target translation omits client/issuer/VC
grant clauses and broadens affected denials. It preserves allowed agent conjunctions as
separate matchers. Existing ESS documents must pass the closed allowlist above first.

Group evidence uses `PodSide.publicHttp`, a separate fenced transport over auth-core's pristine
`publicFetch`. There is no owner-token fallback, including for unknown implementations. CSS's
`AgentGroupAccessChecker` dereferences vCard documents without user credentials; privately
readable membership proves no access. Planning groups references by document URL, so one
anonymous lookup covers repeated references and different group fragments in that document.
The result, including a refusal, lasts for this plan only. A 401 or 403 on this anonymous
request says nothing about either signed-in session. Missing public transport, foreign groups,
unreadable lists and redirects prevent expansion. Lost connections and temporary server
failures pause the move after bounded retries. The executor repeats the anonymous membership
read before its first write and again for grants relying on a group. A changed or newly
private list stops the grant and requires a fresh plan. WAC output can retain the original
group IRI.

Each cell below records **S** (source enforcement), **T** (target enforcement), and **M**
(migration behavior). “Absent” means no representation in that implementation's access language;
it contributes no grant. “Refuse” means report and skip/abort, with owner-only allowed only when
the complete phase proof permits it. Unknown implementations use conservative source readings;
ACP targets require independently established CSS/ESS semantics.

CSS evidence is the installed **7.2.0** `WebAclReader`, its configured checker chain,
`AcpReader.createContext`, `AcpUtil`, `@solid/access-control-policy` evaluator and
`AuthAuxiliaryReader`. ESS/NSS are explicit offline fixture contracts; no live PodSpaces or NSS
validation is claimed. A fake demonstrates test behavior, not implementation enforcement.
In particular ESS issuer/VC and NSS origin enforcement are uncertain and never trusted on
a target. The ESS source reader may narrow variants outside its established matcher subset;
the target reader must refuse those variants rather than reuse that narrowing.

Every row label is a case in [`dialect-matrix.test.ts`](../test/engine/dialect-matrix.test.ts).
Each runs all 16 source × target pairs. CSS checks use the installed server readers/evaluator;
ESS/NSS use independent fake evaluation. The oracle never uses the engine's reader or prover.
Matching, nonmatching and anonymous contexts vary WebID, client, issuer, VC and origin. Checks
after every target PUT cover placeholders, locks, content, parent grants, existing descendants
and a future child. Basic faithful grants must survive as well as satisfy the subset property.
Absent source-language constructs are tested as inert; refused documents must leave their
skipped subtree unwritten. Every row also runs against all four target dialects with existing
resource controls and with retained ancestor member controls, on resources created by a
collaborator. These cases overwrite private source content while retaining target permissions,
or prove refusal/skip before any PUT. A loader guard reproduces strict pnpm transitive-dependency
ownership even on flatter installations. Focused tests cover unknown sources, reporting,
nested ESS folders, ineffective Control denials, and unsupported target shapes.

| Construct / test row | CSS 7.2 WAC | CSS 7.2 ACP | ESS | NSS | Existing target resource + ancestor (collaborator-created) |
|---|---|---|---|---|---|
| `agent` | S/T WebID equality; M retain | S/T WebID equality; M retain | S/T agent matcher; M retain | S/T WebID equality; M retain | Read exact WebID in both scopes; refuse private overwrite if a stranger matches |
| `public` | S/T `foaf:Agent`; M retain | S/T `PublicAgent`; M retain | S/T `PublicAgent`; M retain | S/T `foaf:Agent`; M retain | Count anonymous access in both scopes; refuse private overwrite |
| `authenticated` | S/T authenticated WebID; M retain | S/T `AuthenticatedAgent`; M retain | S/T `AuthenticatedAgent`; M retain | S/T authenticated WebID; M retain | Count any authenticated stranger in both scopes; refuse private overwrite |
| `group-public` | S/T public vCard membership; M retain IRI or expand snapshot | S/T absent; M accept proven expanded agents | S/T absent; M accept proven expanded agents | S public evidence; T vCard membership; M retain IRI or expand snapshot | Treat unproven target membership as a possible stranger; refuse unsafe overwrite |
| `group-private` | S no membership; T no private match; M no expansion | S/T absent; M drop | S/T absent; M drop | S private resolution uncertain; T not relied on; M no expansion | Never infer no target access from missing membership evidence; refuse uncertain overwrite |
| `owner` | S/T absent; M owner-only substitution | S no context; T not enforced; M drop inactive clause | S possible owner role; T existing role refused without trusted metadata; M emit explicit target owner | S/T absent; M owner-only substitution | Refuse role matchers without trusted metadata; no owner exemption for an unknown role |
| `creator` | S/T absent; M owner-only substitution | S no context; T not enforced; M drop inactive clause | S documented creator role; T existing role refused without trusted metadata; M map source grant only to target owner; omit creator exclusions and narrow denials | S/T absent; M owner-only substitution | Collaborator remains creator after overwrite; refuse without trusted metadata |
| `client-only` | S/T absent; M drop clause | S/T can match without agent; M retain to CSS ACP | S inactive without identity/VC requirement; T outside allowlist; M drop clause | S/T absent; M drop clause | CSS reads actual condition; ESS refuses all client matchers |
| `client-agent` | S/T absent; M drop clause | S/T AND attributes, OR values; M retain | S agent AND client; T outside allowlist; M omit target clause | S/T absent; M drop clause | ESS refuses client matchers; CSS retains and proves conjunctions |
| `client-separate` | S/T absent; M drop clause | S/T policy-level conjunction; M retain | S documented agent and separate client requirement; T existing shape refused; M source subset omits with report | S/T absent; M drop clause | ESS refuses separate no-agent client matcher; CSS evaluates conjunction |
| `issuer` | S/T absent; M drop clause | S/T exact issuer equality; M retain | S enforcement unestablished; T enforcement unestablished; M omit source/target grant, broaden denial without issuer | S/T absent; M drop clause | ESS refuses uncertain condition; CSS evaluates exact issuer in both scopes |
| `vc` | S/T absent; M drop clause | S no VC context; T unenforced; M drop inactive/unsupported clause | S generic `acp:vc` equality unestablished; T likewise; M omit source/target grant, broaden denial | S/T absent; M drop clause | Refuse unestablished target VC conditions in either scope |
| `vc-only` | S/T absent; M drop clause | S no VC context; T not used; M drop | S documented VC policies may grant; T generic condition unestablished; M source subset omits, target refuses | S/T absent; M drop clause | ESS oracle permits matching VC context; target reader refuses instead of dropping grant |
| `origin` | S ignored; T unenforced; M omit clause | S/T absent; M omit clause | S/T absent; M omit clause | S may restrict; T unestablished; M omit clause | Ignore uncertain target origin restriction and count the full grant |
| `allOf` | S/T no arbitrary conjunction; M narrow or omit | S/T every matcher must match; M retain | S documented policy-level agent/client conjunction; T supported subset only; M source narrows, target refuses unmodelled forms | S/T no arbitrary conjunction; M narrow or omit | Keep every established conjunct; refuse unmodelled target matcher forms |
| `anyOf` | S/T union of principals; M retain representable clauses | S/T at least one matcher; M retain disjunction | S documented alternatives; T outside allowlist; M split supported source alternatives into emitted policies | S/T union of principals; M retain representable clauses | ESS refuses existing anyOf; CSS keeps every possible alternative |
| `deny` | S/T absent; M subtract exact or drop overlaps | S/T deny overrides allow; M retain | S/T deny overrides allow; M retain conservatively | S/T absent; M subtract or drop overlaps | Count only established, applicable denials; no uncertain denial may hide a grant |
| `noneOf` | S/T absent; M omit excluded grant | S/T no excluded matcher may match; M retain | S/T exclusions; M retain conservative exclusion | S/T absent; M omit excluded grant | Keep only established exclusions; refuse ambiguous target exclusions |
| `deny-vc` | S/T absent; M narrow overlaps | S inactive; T unenforced; M drop inactive denial or affected ESS grants | S possibly credential-conditioned; T generic VC condition unestablished; M broaden denial without VC condition | S/T absent; M narrow overlaps | Refuse unestablished denial condition; never use it to mask a grant |
| `noneOf-vc` | S/T absent; M omit grant | S exclusion inactive; T unenforced; M remove inactive exclusion or omit ESS grant | S possibly restrictive; T unestablished; M omit excluded grant | S/T absent; M omit grant | Refuse unestablished exclusion; never use it to narrow a target grant |
| `deny-except-vc` | S/T absent; M drop overlaps | S exclusion inactive; T untrusted; M broaden denial | S exemption unestablished; T unestablished; M remove entire source exemption before translation | S/T absent; M drop overlaps | Refuse unestablished denial/exclusion combination |
| `noneOf-client-only` | S/T absent; M omit grant | S/T client-only exclusion; M retain | S uncertain exclusion variant; T outside allowlist; M conservatively retain source exclusion, omit target grant | S/T absent; M omit grant | ESS refuses client exclusions; CSS evaluates actual client condition |
| `deny-client-only` | S/T absent; M drop overlaps | S/T client-only denial; M retain | S inactive or uncertain variant; T outside allowlist; M retain possible source denial, broaden target denial | S/T absent; M drop overlaps | ESS refuses client denials; CSS evaluates actual client condition |
| `deny-issuer` | S/T absent; M narrow overlaps | S/T exact issuer-conditioned denial; M retain | S condition may restrict; T unestablished; M broaden denial without issuer | S/T absent; M narrow overlaps | ESS refuses unestablished issuer denial; CSS evaluates actual condition |
| `noneOf-issuer` | S/T absent; M omit grant | S/T exact issuer exclusion; M retain | S exclusion may restrict; T unestablished; M omit grant | S/T absent; M omit grant | ESS refuses unestablished issuer exclusion; CSS evaluates actual condition |
| `deny-except-issuer` | S/T absent; M narrow overlaps | S/T issuer exclusion on denial; M retain | S exemption unestablished; T unestablished; M remove entire source exemption before translation | S/T absent; M narrow overlaps | ESS refuses unestablished issuer exclusion on a denial |
| `resource-scope` | S/T `accessTo` only; M preserve | S/T own `accessControl`; M preserve | S/T own `accessControl`; M preserve | S/T `accessTo` only; M preserve | Evaluate retained resource and ancestor placements with actual scope rules |
| `member-scope` | S/T nearest `default`, child replaces; M materialize per resource to ACP | S/T additive descendant controls; M preserve union | S default-only grants when own ACR attaches no policy of its own (any grant, denial, noneOf-only or inactive policy counts), additive denials; T additive; M materialize to ACP | S/T nearest defaults; M materialize per resource to ACP | WAC nearest defaults replace; CSS sources and all ACP targets stay additive; ESS source grants use defaults only |
| `control` | S/T resource `acl:Control`; M preserve | S/T resource `acl:Control`, auxiliary derives access; M preserve | S/T documented ACR Read+Write via `access`/`memberAccess`; M preserve both scopes; refuse partial target ACR permissions | S/T resource `acl:Control`; M preserve | Read separate ACR scope; refuse partial Read/Write; inherited stranger Control blocks overwrite |
| `append` | S/T Append alone; M preserve | S/T Append alone; M preserve | S/T Append alone; M preserve | S/T Append alone; M preserve | Retain Append in both scopes; private overwrite cannot introduce appenders |
| `write` | S/T Write implies Append; M normalize | S/T implication after denials; M normalize | S/T Write implies Append; M normalize | S/T Write implies Append; M normalize | Include derived Append; count retained Write in both scopes |
| `deny-append` | S/T absent; M subtract conservatively | S before implication; T writer denies both modes; M broaden denial | S mode denied; T both modes denied; M broaden denial | S/T absent; M subtract conservatively | Refuse one-mode ACP target denial; cannot mask derived Append |
| `deny-write` | S/T absent; M subtract conservatively | S before implication; T writer denies both modes; M broaden denial | S mode denied; T both modes denied; M broaden denial | S/T absent; M subtract conservatively | Refuse one-mode ACP target denial; cannot mask Append-only access |
| `defaultForNew` | S ignored; T not emitted; M refuse | S/T absent; M no grant | S/T absent; M no grant | S legacy inheritance; T modern `default`; M normalize only established NSS | NSS reads legacy defaults; other dialects refuse unsupported target shape |
| `acp-modes` | S/T absent; M no grant | S ignored; T emits `acl:*`; M refuse mixed source | S grants only known `acl:*` modes, inactive `acp:*` reported before normalization; S denials read both; T counts an `acp:*` grant, emits `acl:*` | S/T absent; M no grant | ESS allowlist refuses `acp:*` denials, which may have no effect; CSS refuses ACP modes |
| `typed-acr` | S/T absent; M no grant | S ignores missing `resource`; T requires binding; M refuse | S typed root fallback; T explicit exclusive binding; M normalize | S/T absent; M no grant | ESS fallback only when exclusive; CSS refuses; separate owner binding keeps fixture readable |
| `acr-self` | S/T absent; M no grant | S no protected Control; T not emitted; M refuse grant | S ACR-self Read+Write gives Control; T outside allowlist; M normalize source into scoped access | S/T absent; M no grant | Both target readers refuse this existing form |
| `access` | S/T absent; M no grant | S ignored; T not emitted; M refuse grant | S/T resource ACR Read+Write gives Control; M preserve resource scope | S/T absent; M no grant | ESS reads ACR permissions separately; CSS refuses ineffective target form |
| `memberAccess` | S/T absent; M no grant | S ignored; T not emitted; M refuse grant | S/T descendant ACR Read+Write gives Control; M preserve member scope | S/T absent; M no grant | ESS source ancestor ACR grants use defaults only, denials always apply; target ACR permissions remain additive |
| `resource-control-mode` | S/T absent in ACP form; M no grant | S/T resource `acl:Control`; M normalize | S resource Control mode inactive; T resource grant/denial ignored, cannot restrict inherited ACR access; M do not emit | S/T absent in ACP form; M no grant | Ignore ESS resource Control denial; inherited memberAccess Control remains visible |

The additional `unvalidated-target allowlist matrix` accept/reject rows enumerate owner locks,
the typed-root fixture, agent/public/authenticated grants, all permitted modes, denials and
exclusions, and adversarial changes to every graph role. Independent fake and engine decisions
must agree. Round-8 regressions exercise ACR Append, mixed-vocabulary denials and PublicClient
denials on resources and ancestors, plus source wildcard translation to both target languages.
Round-9 regressions in `round9.test.ts` add the complete 432 atomic matcher × operator ×
grant/denial × scope × CSS-target combinations and 192 cases combining PublicAgent with a
conditional attribute in one matcher. Installed CSS readers/evaluator check every target write
against an independent strict ESS source interpretation. Focused cases cover inactive and mixed
source modes, unestablished denial exemptions, and both ancestor composition readings.

## 6. Writing ACLs and ACRs

Serialise with `n3.Writer` only, never by string concatenation. WAC: one `acl:Authorization`
per (subject set, modes, scope). ACP: one policy + matcher per grant clause, attached with
`acp:accessControl` and, where planned, `acp:memberAccessControl`. ACR writes go to the ACR URL
from the resource's `Link rel="acl"`; ESS and CSS both accept PUT of Turtle there. Never write an
ACL/ACR that lacks the owner's Control. Never write an access URL advertised for another
resource, including a skipped root, profile or existing sibling. Recheck the advertisement
and the current document's resource bindings immediately before each access PUT; apply the
same guard when an empty placeholder first reveals its ACL URL. A safe refusal may leave an
empty placeholder with its already-proven safe inherited permissions, but never copies content
through an unsafe access URL. Verification checks target document scopes and the owner's root
permissions, including Control, before claiming success. A root read/parse failure preserves
its actual cause; only a readable policy without the required owner permissions produces the
owner-Control-loss diagnostic. Unsupported mixed-dialect documents still fail closed.

ESS serializes resource Control through `acp:access` and descendant Control through
`acp:memberAccess`, using the same matcher conditions and Read+Write policy for each. Both
scopes round-trip independently, so owner-only folder locks also authorize nested creation.
Resource `acp:Control` is inactive and is never emitted.

CSS 7.2's `PutOperationHandler` returns 201/205 without an ETag for content and access
documents. Recover an empty file's ETag by HEAD only with zero length and the exact
neutral type and random identifier saved before creation. If the pod also strips the
identifier from the neutral empty file, stop at the first unconfirmed creation. Apply
the same rule if the result check after a lost reply or a 429 finds those empty bytes.
An unmarked empty octet-stream file from another writer looks identical. This also
applies if the creation had a strong version but the following HEAD lacks one.
Add its address to `cleanup`, leave it untouched and offer Continue for a fresh review.
A different strong version before locking, a different type, another identifier or
new bytes indicate a possible intervening edit to one file. Leave it alone and
continue with its siblings. The locked fill uses the original content type, even
for an empty source.

CSS generates a folder listing and discards media type parameters on folders. A
live 201 with the exact folder Location after conditional creation permits an attempt
to install its first uniquely marked lock, only while it is empty and has no access
document. The response alone cannot authorize deletion or later sharing. Without
that evidence, a version or a marker, report the possible empty folder and stop.
A lost response or closed tab requires a fresh review.

Every access PUT uses distinct rule identifiers. Read back the owner lock, verify its
identifier, resource and member rules, and pin a strong validator before filling.
For a grant without a response validator, read the specific grant back immediately.
An access document that appears unexpectedly blocks replacement. A planned change to
an existing document requires its reviewed version and a conditional write. Never
retry a failed condition unconditionally. Access reads parse the returned media type
and normalize to Turtle for later scope checks and merges.

## 7. Testing

- Unit (Vitest, pure): WAC and ACP readers, effective-policy computation, every translation row
  above, `assertNotWider` (property tests over random policies: translated output is never wider),
  plan ordering (lock top down, grant bottom up), `PodHttp` fences (path scope on a shared origin,
  redirects, header stripping, `Request` objects refused, `@` / backslash / percent-encoding
  tricks).
  The scale tests compare incremental and full proofs on 600 generated policy trees,
  measure planning and review for 3,000 files in nested folders, and reopen a move with
  10,001 verified files plus folders and files awaiting sharing. Tests close the
  simulated tab at every request of the initial execution and again on a resumed
  move. On WAC and ACP the owner saves content or rules between attempts. Check
  access after every write, preserve each edit and compare the final counted files.
- Integration (`pnpm test:css`, not in the default gate): two local Community Solid Server
  instances, one WAC (`@css:config/file.json`-style) and one ACP
  (`ldp/authorization/acp.json`), seeded with resources and permissions, then migrate WAC→ACP and
  ACP→WAC with client-credential DPoP tokens, and assert data and effective permissions through
  anonymous and second-account requests. The larger scenarios include 300 files, a 20 MiB video,
  broken Turtle, a 429 and a lost response after a successful conditional PUT.
  CSS cases also check neutral placeholders under public defaults, intervening empty
  files, unconfirmed lock versions and nested public folders in one Continue.
- UI: Playwright screenshots at 375 / 768 / 1280 px, light and dark. Check the computed sizes of
  phone controls and steps. `pnpm test:e2e:live` uses a local HTTPS proxy, local PodSpaces
  fixtures and CSS, including login, a lost connection, a second tab, stop, close and resume.
  Probe folder and file access as a named reader, another account and an anonymous reader.

PodSpaces itself can only be tested with a real account; ESS specifics (ACR URL form, any extra
policies it requires) are isolated in `src/engine/systems/acp.ts` so they can be adjusted after
a live run.

## 8. Static hosting

`APP_ORIGIN` is an origin without a path; deployable builds (`APP_ORIGIN` set or CI) require
HTTPS. `APP_BASE_PATH` defaults to `/` and is an absolute path ending in `/`. Vite assets,
icons, the Client Identifier Document, both registered redirect URIs and callback detection
share this base. `build:pages` builds for `https://jeswr.github.io/solid-sdk/pod-migrator/`.
The client document's URL equals its `client_id`. Emit `404.html` as the built app entry.
The only registered redirects are the two popup callback directories with trailing slashes;
their standalone HTML posts `location.href` to `window.opener` at the deployment's exact origin.
They contain no application entry or full-page login handling. Vercel's SPA rewrite excludes
these callback paths. Dynamic registration and insecure HTTP authentication require both a
development build and a loopback page host.
