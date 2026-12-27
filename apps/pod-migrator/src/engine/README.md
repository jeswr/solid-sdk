<!-- AUTHORED-BY GPT-6.3 Astra -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# Migration engine safety notes

The offline WAC/ACP readers, writers, translation, policy model, inheritance and access proof
implementation live in `@jeswr/pod-access`. Local policy/translation/system modules preserve the
engine imports through compatibility exports. HTTP, review, planning and execution stay here.

The public contract is `index.ts`. `planMigration` performs reads only. `finalizePlan` requires
an explicit valid choice for every decision item and proves the resulting access policies do
not widen access. Executable plans carry a private snapshot, are bound to the original two
sessions, and are single-use. Downloaded JSON is a report, not a resumable executable plan.

The offline CSS 7.2 and `@solid/access-control-policy` implementations resolve ambiguities in
DESIGN.md as follows. These notes are colocated with the engine and reflected in the design document.

- ACP matcher values are ORed within one attribute; different attributes are ANDed. The design's
  statement that all matcher attributes are alternatives would widen access. The reader preserves
  the intersections. Clause expansion is bounded at 64. Conjunctive `noneOf` expressions that the
  neutral model cannot represent produce a `too-complex` decision, with owner-only/skip/abort.
- **Reading SOURCE:** take the most restrictive plausible interpretation across server dialects.
  An uncertain grant is not granted and produces a report with skip/abort (an uninterpretable
  document offers owner-only/skip/abort); an uncertain denial or exclusion counts as applying.
  This includes ESS/CSS/NSS differences, legacy `acl:defaultForNew`, ACR-self policies,
  `acp:access`, ACP-namespace modes and typed ACRs without `acp:resource`.
  ESS grant modes are established before vocabulary normalization: only known `acp:*`
  modes activate; inactive `acl:*` or other modes are reported with skip/abort. Denials
  retain both vocabularies. ESS denial exemptions requiring unestablished issuer/VC
  enforcement are removed in the source reader, independently of target support.
  Conflicting ESS member-policy documentation is intersected: explicit own grants
  suppress ancestor member grants, while ancestor denials always apply. CSS sources
  and every target proof retain additive ACP semantics. ESS→ACP materializes controls
  per resource with an inheritance-narrowed decision, so target member grants cannot
  undo that strict source reading.
- **Reading existing TARGET:** take the widest plausible permissions on the resource and every
  applicable ancestor, during planning, the fresh phase proof and verification. An unsupported
  grant shape refuses the path with skip/abort; it never silently loses a possible grant.
  Separate ESS agent/client matchers, VC-only policies, unestablished issuer/VC conditions and
  unknown conditions are refused. Existing owner/creator role matchers require trusted metadata;
  there is no trusted creator channel yet, so these documents are refused. A creator is never
  automatically the target owner. Only provably applicable target denials may restrict the proof.
  Non-CSS ACP targets use the closed allowlist in DESIGN.md: emitted owner locks and simple
  agent/public/authenticated policies with ACP-only modes; ACR access requires Read+Write.
  Client/issuer/VC matchers, extra triples and unvalidated forms refuse the complete path.
  ESS source PublicClient grants require authentication; denials keep the broader reading.
  ESS resource Control denials are ignored: they cannot restrict inherited `memberAccess` ACR
  permissions. Partial ACR permissions are refused rather than conflated with full Control.
- CSS 7.2 uses ACL mode IRIs and resource Control. Its configured `AuthAuxiliaryReader` derives
  ACR access from that Control; ACR-self Read/Write and `acp:access` do not grant resource Control.
  ESS source forms are accepted only with independently established ESS semantics, documented in
  `systems/acp.ts`. `PodSide.implementation` is a trusted caller assertion, never inferred from
  editable RDF or mode IRIs. ACP target writes without established CSS/ESS semantics abort.
  The browser establishes ESS from the selected HTTPS `*.inrupt.com` storage host;
  an identity provider's issuer cannot identify the storage implementation. CSS/NSS require an exposed root
  `X-Powered-By` header. Login/page input and RDF claims cannot set implementation. Unknown
  sources retain conservative readings; unknown ACP targets explain the refusal and abort.
  Live PodSpaces behavior still needs account testing. Its ACP-namespace modes, typed ACR
  roots and ACR-self/`acp:access` Control handling remain isolated in `systems/acp.ts`.
  ESS folder locks use `acp:memberAccess` for descendant Control as well as `acp:access`
  for resource Control. Resource Control mode grants are inactive on ESS.
- **Writing TARGET:** never rely on a condition the target might not enforce. CSS 7.2's configured
  WAC checker chain ignores `acl:origin`, so origin-restricted grants are unsupported on every
  WAC and ACP target: skip the affected clause or abort, never preserve or remove only its origin.
  CSS ignores `acl:defaultForNew`; it is accepted only for an established NSS source. Writers
  emit `acl:default`, and CSS ACP output uses resource Control without ineffective ACR-self or
  `acp:access` grants. Target reads reject ambiguous denials and role matchers rather than relying
  on them to mask actual grants. Only CSS 7.2 source-established enforcement or the explicitly
  selected ESS behavior in `systems/acp.ts` may be emitted.
- CSS applies Write→Append implication after ACP denial subtraction. Source denials remain
  conservative; output denials of either Write or Append cover both. Existing target denials
  of just one are refused because their derived Append behavior needs a richer neutral model.
  CSS supplies no owner/creator/VC matcher context; uncertain exclusions cannot weaken a
  source denial, and cannot be trusted as target restrictions.
  Source grant clauses requiring absent CSS context are dropped and reported, while active
  alternatives survive. Source ESS grants use a conservative agent-matcher subset; target
  documents must fit the closed allowlist. ESS client, issuer and generic VC target conditions
  are outside it; affected target clauses are omitted with a report. Source issuer/VC grants
  also lack established enforcement and are omitted. Target grant
  exclusions using those conditions omit the whole grant; target denials remove the condition
  or exclusion and apply unconditionally with respect to it. CSS VC restrictions cause the
  affected grant or possibly denied modes to be omitted.
- CSS selects policies from every `acp:resource` statement, choosing access controls for
  matching IRIs and member controls otherwise. Foreign-node denials are conservatively retained;
  unplaceable grants and unknown/detached constructs fail closed. Target scopes must be exclusive
  during parsing and verification, preventing an ineffective denial from masking a broader grant.
- Target inventory includes existing siblings and the profile even when review skips them. Shared
  access URLs and foreign resource bindings are refused before ACL PUTs, including newly created
  placeholders. Final verification proves the owner retains root access including Control.
  Inventory listings require fail-closed completeness evidence: a truncated listing must never
  hide a sibling sharing the destination's access document. Both planning and execution enforce this.
  Root read/parse refusals preserve their underlying diagnostic; they do not claim Control loss.
- A WAC 404 means that an own ACL is absent, so the nearest ancestor's defaults apply. ACP 404s
  contribute no own controls. A 403, parsing failure, or failed request makes the policy unknown;
  it never causes permissive inheritance. Uncertainty propagates conservatively to descendants.
- Creating an empty resource before locking it can already expose access through its parent or
  a pre-existing orphan ACL. The engine proves the initial target permissions safe before creation
  and requires that the target owner retains control. In WAC, inherited Read alone is accepted for
  that empty moment, as it shows only the name. Other unsafe target inheritance is refused;
  owner-only output cannot remove additive ACP ancestor grants. Unknown target systems must abort.
- Create new files with `If-None-Match: *`, zero bytes and `application/octet-stream; move=<uuid>`.
  Check the exact marker before recovering a missing creation ETag. Lock before sending
  the original type and bytes under `If-Match`. An existing file requires a replacement
  choice bound to the reviewed destination ETag and the reviewed input version or digest.
  Keep its existing rules. A stale comparison or failed condition blocks replacement.
- Grants are installed deepest first. WAC-to-ACP uses explicit controls on existing resources and
  owner-only member controls, with a `per-resource` decision; future children receive no shared
  grants. Other model pairs retain safely translated member controls. Finalization also proves
  the effect of all generated ACP ancestor controls together.
- **Planning against TARGET:** replay the actual access documents after each creation, lock,
  copy and bottom-up grant, checking every affected resource. Replaced documents contribute none
  of their old denials or exclusions. Retained skip/overwrite documents and root merges keep
  their actual policies. Repeat the phase proof on fresh target documents before writing;
  unchanged initial permissions alone cannot expose a root change masked by a replaced denial.
- Root merging preserves original RDF, including unrelated triples and existing member controls;
  it adds only resource grants under distinct rule identifiers and requires the reviewed ACL ETag.
  Target WebID documents and advertised auxiliary resources are protected. Encoded auxiliary
  suffixes and encoded profile path aliases receive the same protection as their decoded forms.
- Owner/creator grants map to the target owner. Source-owner grants remain verbatim. Owner roles
  in grant exclusions and denial subjects retain the source owner's identity. Uncertain
  owner/creator/VC exclusions on source denials are removed to keep those denials restrictive.
  The original creator identity
  cannot be established from an ACR alone: creator exclusions drop the grant, and creator denials
  remove every possibly denied mode. Denials always exempt the target owner on the target side.
- Group expansion uses only a publicly readable, in-fence membership snapshot and warns that
  future membership changes do not follow. `PodSide.publicHttp` must wrap auth-core's
  `publicFetch`; it has no authenticated fallback. Both transports omit browser cookies.
  CSS dereferences groups anonymously, so owner-readable private membership cannot activate
  sharing. Planning uses one lookup per list document even when access is refused.
  A private, unreadable or foreign group cannot be expanded. A lost connection pauses
  the move. The anonymous snapshot is rechecked before execution and again before
  using the membership to open a copy.
- RDF rewriting (`rewrite.ts`) is opt-in. Named nodes and `xsd:anyURI` literals are mapped; other text stays untouched.
  Rewritten data uses TriG so named graphs survive. Default copying preserves the source bytes.
  If completeness depends on graph agreement with a converted representation, default copying
  warns: graphs cannot prove preservation of duplicate triples or other lexical bytes. Explicit
  rewriting may use that semantic proof without warning. Length-free non-ASCII RDF data also
  requests a conversion: disagreement refuses before writes; unavailable or echoed conversions
  leave the received bytes accepted without warning, including source container listings.
  Every security-relevant network read (ACLs/ACRs and access-system discovery, anonymous group
  snapshots and rechecks, WebID storage discovery, and target inventories) requires an agreeing
  independent conversion for Unicode RDF even when the first response lacks Content-Length.
  Prefer JSON-LD: strict UTF-8, full JSON syntax and RDF parsing with remote contexts refused
  make it self-framing, with or without Content-Length. Unavailable, echoed or unparseable
  JSON-LD falls back once to length-free N-Quads (TriG for N-Quads originals). A valid but
  disagreeing graph always refuses without fallback. JSON-LD success needs only one extra GET,
  supporting Turtle/JSON-LD servers without N-Quads; the fallback bounds this to two.
  Local generated policies and serializations of already validated graphs use `parseRdf` directly.
  A short CORS body with hidden Content-Encoding is treated as length-free because compression can expand it;
  basic/default responses with reliable lengths still reject short bodies. Target verification
  compares SHA-256 over the returned bytes with the pre-upload digest and needs no conversion. These checks trust
  the source server's account of its own data; a server lying in both representations is outside
  the [documented threat model](../../docs/DESIGN.md#threat-model-and-completeness).
  Partial representations and redirects are refused. No remote JSON-LD contexts are fetched.

Before the first write the executor rechecks relevant source and target controls, group snapshots,
content validators, and root-merge validators. Independent metadata reads run in batches of up
to four, with a single read per shared ancestor. The proof waits for every batch. File contents
are still read, copied and released one file at a time. It checks the source version and destination
permissions again after saving the content intent and before each attempt to fill the file.
It checks source permissions and the file again before opening each copy and on retries.
Safe reads and conditional PUTs and DELETEs have up to three attempts, with jitter and
`Retry-After`. A lost write reply triggers a GET for a PUT or a HEAD for a DELETE.
Recheck the original precondition and permissions before repeating the write. Only
an unchanged empty item belonging to this move is eligible for removal. Report any
unconfirmed cleanup. Network loss, sign-in loss, sustained gateway errors, rate limits
and exhausted space pause for a fresh plan. A single file returning 500 is left out.

`ownership` in `record.ts` checks the empty item's exact creation identifier or both
recorded versions of the content and lock. Folder listings can change as children arrive.
Check the folder's marked lock, version and actual children before sharing. A rule graph
alone gives no authority. A CSS PUT without an ETag requires immediate read-back to pin
the version. If a new empty file also loses its marker, stop at that item and report
its address for inspection. Final verification cannot adopt an owner's later save.

Strong validators can avoid comparison downloads for files outside the RDF formats.
RDF matches depend on the selected addresses and link and WebID options. An address
change invalidates an affected match and requires a choice before updating it. The
final check hashes every counted file, including matches. Check the current source
version too, rereading weakly validated files. A sharing-only receipt uses the current
digest and media type. A temporary type parameter prevents verification even for zero bytes.
If a translation decision loses effective permissions the new copy is owner-only. This is
checked against inherited permissions too. The executor rechecks the children of a shared
folder and verifies the bytes of files awaiting a grant, including on a resumed move.
An ACP parent cannot change a child's current effective permissions. Confirm children
inside out so a single Continue can finish every level of a known branch. A listed child
that the person left out or kept can keep a folder private without another Continue.
Before every grant attempt, check a folder's old rule after the children. For a file,
check its destination version and access link again after the source checks. Even on
one pod the content and rule are separate resources. An outside edit in the gap
between the final check and the conditional rule write can still receive that sharing.
Cancellation stops subsequent requests after the current safe unit, finishing an owner-only lock
when necessary. No rollback broadens or restores old permissions. The app provides a `MoveJournal`
backed by IndexedDB. It commits choices and exclusions together, retains them in each
item's receipt, and pauses on storage failure. Continue requires the same move and complete
choices even after another tab held the lock. Repeating a finished move offers its
saved exclusions as editable defaults.
A fresh plan reads the receipts under the destination's Web Lock, which is held during
execution too. Replacements that keep existing access do not create pending grants. Small
direct engine calls without a journal keep one final compatibility record in tab storage.

The in-memory LDP tests default to CSS 7.2 semantics: origin ignored, defaultForNew ignored,
ACL mode IRIs used verbatim, and ACR access derived from resource Control. Explicit `ess`/`nss`
fixture options exercise the alternative mode, ACR-self/`acp:access`, typed-root and legacy WAC
semantics where relevant. WAC nearest-ACL replacement and ACP additive inheritance with deny
precedence are evaluated independently of the engine's readers and proof code. Tests check anonymous and
stranger access after each write, ownership, stale plans, path/redirect fences, conditional
writes, cancellation, every translation construct, RDF rewriting, and read-back verification.
The engine coverage gate requires 100% lines, branches, functions, and statements.
The design's implementation matrix is backed by 640 source-dialect × target-dialect cases
and 320 existing-target cases (resource/ancestor controls, collaborator-created resources),
with installed CSS readers/evaluator as the CSS oracle and explicit ESS/NSS fixtures.
The fake retains creator metadata, handles policy-level ESS client conditions and VC-only
policies, and does not apply resource Control denials to separate ACR permissions. Unestablished
ESS issuer conditions are ignored by the oracle; a fake cannot establish target enforcement.
