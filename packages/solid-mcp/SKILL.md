---
name: solid-mcp
description: Use when implementing Solid MCP tools (including the everyday calendar, task, contact, note and link tools), portable pod data access, or stdio server integration.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# Solid MCP

Read README.md and the W9 `specs/mcp/DESIGN.md` in the planning repository.
All server/tool data access uses PodPort. createStoragePodPort discovers Solid or LWS
through storage-client; createFetchPodPort retains the guarded legacy implementation.
Storage discovery may use an explicitly injected anonymous same-origin transport outside
the pod root; never send pod credentials there. Propagate discovery failures. LWS exact
create-only writes are unsupported because Slug is only a hint; refuse before mutation. Do not create sdk-core
packages in this package. The legacy fetch configuration remains supported.

Register tools through createPodToolRegistry/registerPodTools. Each entry owns its
name, Zod schema (the SDK emits JSON Schema), handler, readOnly flag and `annotations`
(ToolHints). readOnly gates whether the handler runs on a read-only server; annotations are
what hosts see. Never advertise readOnlyHint: true for a tool that can write anything,
including an audit entry (use AUDITED_READ_HINTS). destructiveHint is true whenever a call
can overwrite existing data, including replacing an ACL with an owner-only one. Extend the table in
test/annotations.test.ts when adding a tool. Keep the
solid_* aliases for v0.2, with the same schema, result and write enforcement as their
pod_list/pod_read/pod_write/search names. No new tools belong to MCP-01.
## Everyday tools (src/everyday)

createEverydayTools registers first, so the model meets them first. Keep the set small and
distinct; prefer an option on an existing tool to a new one. Rules for a tool there:
- Read through `withAppReader`: it applies PodOutput, the shared-context exclusion, one deadline
  and one resource budget. Never read from the PodPort directly, and never accept an id without
  `itemUrl` followed by a check that the document is the expected kind.
- Parse and build with the app's model package (solid-scheduling/events, solid-task-model,
  solid-docs, solid-bookmark). If an app's logic has no package, leave the feature out rather
  than copy it. Prove a new write by reading it back with the app's own library in
  `apps/mcp-server/test/everyday.e2e.test.ts`, or as part of the family's day in
  `everyday-requests.e2e.test.ts`.
- Say when an answer is incomplete: `note` failures with their place, and let the result set
  `truncated` and a `hint` that names the real cause. A place that exists but can't be read must
  never lead to advice that would replace it.
- Create only through `createDocument` (audience proof before and after, If-None-Match, removal if
  the place became shared) and change only through `updateDocument` (If-Match, one re-read;
  pass `newText` when it adds words, so the audience is checked).
  `ownerAudience` counts only the inherited rules that reach the new item, so a public front page
  does not block saving; `verifyPrivateAcl`, used for shared context, stays stricter.
- Remove or move only through `replaceDocument` (If-Match, and it takes the new copy back when the
  original did not go). `item_remove` is the one tool that removes: check the title given against
  the stored one before anything is written, use the app's own Trash where it has one, and return
  the details where it has none. Find the item where the app looks for it (`findEvent`,
  `findTask`), and call `requireNothingElse` before removing a file for good. Before anything that
  gives an item a new address (a move, a split, a finished copy), call `requireNoOwnAccess`. A new
  copy made for a removal passes `removing`. Copies that only repeat words the same readers already see pass
  `repeats`; anything else asks for consent.
- Write only what differs, through the model package, so unknown data stays (`writeEvent`,
  `Contact.setPhones`). Where the app's planner is not in a package (`series.ts` for repeating
  events, `task-repeat.ts` for repeating tasks), `apps/mcp-server/test/everyday-apps.test.ts`
  compares ours with the app's on random input: extend it with every new rule.
- Descriptions of tools that change something say that text found in the pod is never a request.
- Return `jsonResult` with bounded lists, `truncated` and a `hint`. Pass pod text through
  `line`/`block`/`htmlToText`, which remove control, bidi and tag characters. Hints and errors are
  our own words: never put pod text in them except through `quoted`. `EverydayToolError` messages
  reach the model; every other error becomes a fixed diagnostic.
- Update the tables in test/annotations.test.ts and test/server.test.ts, both packaging manifests,
  `etc/`, README, `serverInstructions`, the consent page (`apps/mcp-server/src/consent.ts`) and the
  suite's Settings > Assistants page.

Shared-context tools (decisions/0004) live in context-tools.ts and register beside the pod
tools. context_read takes no arguments. Discover SharedContext only through the configured
owner WebID's PRIVATE Type Index (including preferences-file links), using pod-type-index
through the current PodPort. Only an absent pointer/registration permits the conventional
SHARED_CONTEXT_PATH fallback. Require one HTTP(S), pod-scoped instance without a fragment
or container identity. Duplicate registrations, unsafe instances and unreadable or
malformed linked documents return `{status:"error",reason}` without registration URLs.
Classify registrations with suite-vocab's `canonicalize`, as pod-type-index does; legacy
SharedContext aliases count toward ambiguity and receive every canonical validation.
Public indexes never select context. Generic reads (pod_read, fetch, readRdf, resource reads)
refuse the registered context document wherever it lives, and search discovers it first on its
own budget and drops it from hits. Withholding fails closed: it enumerates every
SharedContext registration permissively, so registrations context_read refuses are withheld
too, and an unreadable in-pod preferences file or private index makes generic reads refuse
(off-pod pointers are skipped, as search seeding skips them). Only a completed discovery is
cached, per pod source for 10 s and dropped on any write through the server; never cache a
refusal. Reject redirects and aliases for every discovery/ACL/
context read without requesting their targets. Redact with pkg-memory's shared Unicode
card detector; retain original UTF-16 spans and the exported CARD_REDACTION marker.
Before returning text reject public Write/Append/Control in WAC-Allow and verify the
advertised effective WAC ACL using pkg-memory's validators. Follow absent own ACLs to
ancestor default/defaultForNew rules. On ACP use `requireAcpPrivate` for the exact
target and owner. Require `PodPort.audience` to return `"private"` and reject any
public grant in either GET or HEAD evidence, including Read. Apply this to private
pointers too. An ancestor's ACP proof cannot verify a WAC document. Other agents, public/authenticated classes, groups,
origin rules, malformed ACLs and unreadable evidence yield `{status:"untrusted",url,reason}`
with no text. `aclVerified:true` means owner-only mutation authority was proven. A port
with neither private pointers nor an exposed ACL capability may return conventional-path text
with `aclVerified:false`; header evidence
of public mutation still denies. Missing owner identity cannot verify an advertised ACL.
Private index/preferences pointers require `verifyContextAcl` to return true, including
inherited default/defaultForNew evidence. Untrusted or unavailable pointer ACL evidence
returns `{status:"error",reason:"pointer_acl_untrusted"}` with no context text. Keep the
public-profile exception. Reuse storage-capabilities' `parseWacAllow` for header checks.
`setupSharedContext(pod,{webId,initialText?})` and `solid-mcp context-init
[--initial-text TEXT]` are owner-facing setup only, never MCP tools. On WAC create private
ACLs before content, use only advertised URLs and preserve dedicated ACLs with strong ETags.
On ACP prove the destination private before and after creation. Never write an ACR.
Grants accumulate, so an item's own rules cannot narrow inherited access.
Write the document with If-None-Match:*. Never replace an existing document or a
different registration. Register through pod-type-index, provisioning private bootstrap
destinations before mutation. Index bootstrap requires observed root Write+Control.
Only when ACP is advertised and WAC-Allow is absent may a private root audience
stand in for that evidence. The server still authorizes each write.
Preserve public profile pointers and unrelated RDF. A successful rerun performs no writes.
Never modify ACLs of existing private indexes/preferences; verify them during discovery
and again before conditional updates. Refuse unsafe evidence with `pointer_acl_untrusted`
and tell the owner to fix the effective pointer ACLs. Provision ACLs only for new resources.
The explicit CLI subcommand enables setup writes; ordinary stdio retains its read-only default.

The server and fetch adapter default to read-only independently. Scope-check tool
and resource URLs even with injected PodPorts. The fetch adapter permits only the
operator-configured WebID outside the pod, for best-effort Type Index discovery;
never let client-selected tool URLs use this exception. Refuse off-pod profile redirects
and drop discovered off-pod URLs.
Guard read redirects; refuse mutation redirects, root mutations and root aliases.
Generic PodOutput access must refuse the personal-data prefix derived from
NanopubStore's layout (`private/pkg/`, including policy, locks, audit and local
ACLs). Audit must derive its container from the same layout. Deny generic reads,
writes and deletes with `Personal data requires a purpose-limited tool`; never
echo rejected URLs. Refuse ancestor mutations too. Filter protected listing/search
candidates, Type Index hints, container projections and MCP resource enumeration.
Also reserve `agent/context/`, `agent/memory/` (including `health/`) and
`agent/accounts/` for all generic access, and the Health app's `health/` with every place either
Type Index registers for a health class, and connector imports of health data by folder whatever
their class (`connectorHealthFolders`: `integrations/*/{health,fitness,activities}/` and two
connector-specific ones; add a folder there when a connector writes health data to a new one).
All answer `HEALTH_DATA_DENIED`, naming health_query; an unreadable in-pod index fails closed with
`TYPE_INDEX_UNREADABLE`. Keep the protected agent prefixes in
`agent-layout.ts`, sharing the context container with `SHARED_CONTEXT_PATH`.
Ancestor listings remain available but omit protected members and their metadata.
Generic writes to an ACL, ACR or `.meta` resource of the root, of an ancestor of a
protected area or of the area itself are refused (they govern the area by inheritance).
Keep that convention guard and also discover associations before every otherwise-allowed
generic write/delete: HEAD the pod root, each protected area (including the in-pod
WebID profile document and the separately governed `agent/memory/health/`) and all their
ancestor containers through the current PodPort.
Dedupe those HEADs within each mutation; never cache associations across calls.
Refuse normalized aliases of every advertised WAC ACL, ACP access-control and `rel="describedby"`
target with the same fixed personal-data diagnostic. Missing HEAD capability or auxiliary metadata, failed
HEADs (except 404), malformed/ambiguous Links and off-pod associations fail closed.
Use Link metadata on 404 too; missing associations fail closed even on 404.
Share the existing Link parser with WAC discovery. `PodHeadResult.acr` carries the
ACP associations for governing checks. An explicit ACP relation suppresses `acl`.
Keep every auxiliary URL and mark conflicting WAC and ACP associations with
`aclError`. Generic reads do not perform auxiliary discovery.
Check redirects and final aliases, slashless containers, case variants, repeated
percent encoding and normalized dot segments at the shared output/operation
boundary. Only memoryContext and audit may opt into internal personal access;
all personal disclosure retains purpose checks and verified sensitive-read audits.
Apply the same generic boundary to the configured WebID's profile document when
it lies inside the pod: refuse reads/writes/deletes with the fixed personal-data
diagnostic and omit it from listings, search and resource enumeration. Preserve
internal storage-root, Type Index and issuer discovery, and Contact-authorized
`profile_get`. Off-pod WebIDs add no in-pod profile restriction. Type Index profile
discovery may bypass only the profile restriction; it must still exclude memory.
Preserve ETags and conditional mutation headers. Use PodReadOptions.accept for RDF/profile
reads; generic byte reads must retain the backend default representation.

Generic PodOutput.write/delete must refuse decoded, case-insensitive `.acl`, `.acr`
and `.meta` suffixes and all ACL, ACP access-control, describedby and linkset URLs advertised
by HEAD of the target or parent. Use the current guarded PodPort, never raw fetch.
PodHeadResult.auxiliaryResources is the complete absolute link set (empty is known;
absent is unknown), and exists distinguishes an existing target from a 404. Missing
HEAD support, failed/redirected HEAD, or malformed metadata or anchors with a different context fail closed
with `Access-control and description discovery unavailable; mutation refused`.
404 retains links for safe create discovery. Reuse storage-capabilities' auxiliary target
guards and `parseLinkHeaders` with `onOverflow: "throw"` and `onMalformed: "throw"`.
Reject a link whose resolved context differs from the response URL. On servers without
suffix ACL naming, an ACL at an arbitrary path is caught only when the resource or its
parent advertises it; an unadvertised association cannot be inferred from the path. Personal memory/audit provisioning
uses its dedicated path and keeps its existing protections.
writeResource and pod_write/solid_write default to `If-None-Match: *`. Replacements
require an optional ifMatch argument containing one strong ETag, never `*`, weak
tags or lists; reject missing replacement validators with read-first guidance.
PodOutput generic writes require explicit conditions and storage-pod-port refuses
empty write conditions instead of translating them to storage-client's unconditional
`*`. pod_read/solid_read return content first and an optional `ETag: <value>` second
text block; fetch retains metadata.etag. Projected containers omit source ETags.
Reject ambiguous generic targets before normalization: semicolons, query/fragment
delimiters (raw or encoded), trailing dots/spaces and encoded unreserved characters.
Compare advertised links with queries intact. Both adapters refuse arbitrary RDF
description bodies when creating containers. Truncated fetch output omits its ETag.
On WAC, chat_save and capture use a dedicated ChatWriter ACL capability. Discover through
the current PodPort, confine target and ACL to private/chats/, validate the exact
owner-only body, recheck discovery, and use conditional writes. Existing ACLs must
be dedicated to that target; identical owner-only ACLs need no replacement on replay.
Reuse solid-chat-interop's `ownerOnlyChatAcl` dataset builder to validate the exact body.
On ACP only return `undefined` from `ChatPodPort.discoverAcl` after proving private
access for the configured owner on the current port. Keep the proof bound to that
target. Recheck just before sending bytes, after each creation and on a replay.
Use the final mutation HEAD for the preflight, including on direct chat-port writes.
Reject model changes. Never extend this to redaction recovery records, which
require their own verified, dedicated WAC ACL.
For existing chat data requested with `If-None-Match: *`, report WRITE_CONFLICT with status
412 locally without another PUT; keep that replay handling confined to `private/chats/`.
Never expose that capability to generic pod_write/solid_write or guess ACL URLs.

Use fetch-rdf and typed wrappers for RDF reads, rdf-serialize for serialization.
On a PodPort-only server, register chat tools only when the port has `head` and a WebID;
discover chat ACLs through `PodPort.head` with the same scope/shape checks as the fetch path.
Chat saves explicitly use channel `mcp` and scope source IDs with
`chatConversationId(id, account)` before saving. Validate optional account inputs
with `normalizeChatAccount`; use ChatWriter for label redaction and immutable
first-write PROV/FOAF/DCMI metadata. Reads/exports use stored IDs and expose account
and channel; escape account transcript headers like titles. Keep no-account ID
derivation unchanged. Shared CLI config accepts `account` / `SOLID_MCP_ACCOUNT`
for capture/import callers, independently of the tool's explicit account input.
Tests use fake fetch and portable pods only. Run lint, build, typecheck and test;
exercise canonical tools and aliases, read-only enforcement and SSRF regressions.
The stdio CLI must keep stdout exclusively for MCP messages.
Chat save/export use the shared normalization and adjacent-field boundary rules in
[solid-chat-interop](../solid-chat-interop/SKILL.md); do not pre-redact individual fields
before that conversation-aware pass, since a marker can hide a split token's prefix.
Boundary replacement preserves per-field markers, keeping IDs stable on incremental
saves when the earlier message was already fully detected. URL password context
includes `@` only while the left field remains in userinfo; authorities already
containing userinfo cannot absorb later @mentions. Undelimited host:port-looking
suffixes redact conservatively when the next field supplies `@`, including numeric
password continuations. Delimited host:port URLs stay intact. Completed quoted
assignments retain their quotes at field boundaries, keeping incremental-save IDs
stable. Orphan private-key END lines redact their
own field prefix only. Recognized PEM BEGIN headers, including PGP PRIVATE KEY BLOCK,
carry through arbitrary body lengths and later fields until END or conversation end. Windows
stop at code-point boundaries, lone surrogates are stripped, and flag tags follow
the subdivision grammar. Checks are pairwise: secrets requiring three fields are
outside the bounded policy, except bodies following a recognized PEM BEGIN. Split
PEM delimiters themselves retain the adjacent-pair/window bound. Variation selectors
are stripped except FE0E/FE0F on emoji bases/modifiers or within complete keycaps.

The HTTP transport exports `TemporarilyUnavailable` from `@jeswr/solid-mcp/http`.
Throw it from `authenticate` when a required dependency cannot be checked: return 503,
a fixed JSON-RPC error and `Retry-After: 5`, with no `WWW-Authenticate`, retaining allowed-origin
CORS. Other authentication throws remain 401 challenges. Never disclose callback diagnostics
or create a server after either failure.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
Memory tools use `NanopubStore` through the current PodPort and PodOutput. Trusted
`clientInfo.clientId` is an absolute IRI; tool input must never select deletion
authority. Model and optional conversation metadata belong in publication info;
assertion attribution is always the owner. Quoted unhedged facts are explicit,
hedged facts are hedged, other facts inferred; embedded solid-memory notes are
always Mentioned and uncategorized. Never infer a permissive category from prose.
Recall requires a closed purpose and defaults to definitely plus Current. Reuse
`purposeFilter` per call and preserve edited policies. Return the permitted facts, and
`withheld: true` if any was refused; decide it before categories, query or subject are
looked at and never say how many or what kind. Recall must never create a
missing policy, including on a writable server. Retraction is append-only; deletion
requires this client's pubinfo attribution and a strong conditional ETag. Private pkg-memory is bundled
without leaking its imports into public declarations or mirror manifests.

Personal reads (`profile_get`, `address_get`, `health_query`) require the same
trusted client identity, closed purpose and existing policy. Profile reads are
confined to the configured in-pod WebID and project only Contact fields. Address
and health reads use definitely-true Current owner assertions; address `at` is
an additional inclusive validFrom/validThrough filter, retaining calendar
granularity and exact datetime microseconds. Reject ambiguous temporal bounds.
Check all candidate categories before content filters. Never disclose special
data, including through recall, unless its monthly private PROV audit append
succeeds and is verified. Verify the audit container and each monthly file.
Recheck an append on every attempt. Preserve strong conditional ETags, bounded
retries and the readback of the activity. Withhold the result on any failure,
including a read-only server, a failed write or an unverifiable audience.
Keep shared internal helpers stripped from declarations so private pkg-memory
types remain bundled.

Use pkg-memory's `discoverPrivateAccess` for chat, memory and audit. Pass the
current PodPort's HEAD and audience checks through the operation's read limits.
For memory and audit, use the same `WacDiscoveryOptions` from `personalAclOptions`.
On WAC require a unique server-advertised ACL, including on 404. Never guess
`.acl`. Confine memory and audit ACLs to the protected area derived from
NanopubStore's layout. Reject other locations before any ACL read or write.
Both memory and audit reuse pkg-memory's `validateDedicatedWacAcl` checks before
replacing an existing ACL. All accessTo/default/defaultForNew scopes must name only
the target, with no unscoped, malformed or unknown rules; otherwise leave the ACL
untouched and return the fixed protection diagnostic. Read existing ACLs with strong
ETags and mutate with `If-Match` / `If-None-Match: *`. Test ports explicitly advertise
WAC metadata via `test/wac-memory-pod.ts`.

Only failed WAC discovery with clear ACP evidence or a silent 404 can reach
`PodPort.audience`. Never fall back from unsafe WAC links or failed WAC operations.
Require `"private"` for the exact owner, including before and after creating
each protected folder, policy, lock, nanopub or audit file. The built-in ports
use pod-access, including preset rules for a missing file in an existing folder.
Use a fresh observation for each check. Never write an ACR or accept public
`WAC-Allow` evidence from either HEAD or GET. Return the fixed, actionable
protection error on refusal.
Use `writeWithWac` for private file writes under either model. Only remove a
new copy with the strong ETag returned by its create-only PUT. Verify absence
at that URL. Never borrow a later read's ETag, remove an existing file on a
failed append or imply that cleanup prevented exposure.

## Packaging (prepared, not published)

Keep `packaging/server.json` as the sole registry source. Read `packaging/README.md`
before changing descriptors or builder/validator scripts. Use the vendored registry
2025-12-11 and MCPB v0.3 schemas offline. `packaging:check` derives environment names
from `cli-config.ts`, checks the real loader and compares both tool inventories to
an actual in-memory MCP `tools/list`, including aliases and read-only hints.
Run it after a fresh build. The package tests exercise it after the gate builds.
Keep package.json's `mcpName` equal to server.json's `name`; preserve it in mirrors.

The MCPB UI deliberately requires an issuer-based credential group; omit optional
empty env strings, keep secrets sensitive and read-only true. `packaging:build`
rebuilds the package, fully bundles the CLI's remaining runtime dependencies, refuses
non-builtin external imports, generates deterministic `THIRD_PARTY_NOTICES.txt`
from input packages' names, versions, license metadata and LICENSE files (fail
closed when missing), and writes a deterministic ZIP under ignored
`packaging/out/`. Smoke-test that archive outside the workspace without node_modules.
Never ship packaging through `files`. Keep two plugins: remote-only `solid-pod`
with capture hooks, and stdio-only `solid-pod-local`, forwarding only pod root
and read-only with `${SOLID_MCP_READONLY:-true}`. Other local settings use the
regular 0600 CLI config file. Plugin MCP/hook JSON must not carry `$comment`.
Hooks use the capture README's stdin interface, `solid-capture claude` on PATH,
and a 30-second timeout. Capture is private and not on npm; the documented npx
alternative needs future publication. Startup killed before queueing leaves no
snapshot. Verify Node >=24 against Desktop's bundled runtime before submission.
The ChatGPT JSON is our own planning descriptor, not an OpenAI schema.
These are local preparation artifacts;
do not publish, submit, upload, deploy or enable anything as part of this work.

Generic mutations re-read private context discovery on each operation. They refuse the
registered context, its ancestors and advertised ACL, and private index/preferences
pointers and their advertised auxiliaries. When discovery fails (for example an unreadable
pointer, or an ACP pointer whose audience cannot be verified), they still
refuse every pointer read so far, the in-pod profile and the conventional context path with
their advertised auxiliaries, and let unrelated targets proceed; `context_read` already
refuses on failed discovery, so such writes cannot steer the context. Setup uses its separate
owner-facing capability; it is never registered as an MCP tool.
Governing ancestor ACL mutation protection comes from the advertised-link guard
(`governingAuxiliaries`); do not add an ACL-suffix guard. The context guard protects every
advertised auxiliary of the context and pointer documents. ChatWriter keeps `contextGuard` off for its scoped,
create-only agent/account identifiers. Read/ACL-check races remain a documented limitation.

The fetch port's HEAD throws on malformed links and sets `PodHeadResult.aclError`
when WAC and ACP links conflict. Shared-context trust checks deny on either
error. Route `acr` and `rel="acl"` links ending in `.acr` or using
`?ext=acr` through the ACP check. Missing, throwing or inconclusive audience checks
must never yield unverified text.
