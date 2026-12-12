<!-- AUTHORED-BY Codex GPT-6.3-Astra -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# LWS access grants, requests and roles

LWS uses available AccessGrantService/AccessRequestService feature endpoints advertising
`lws:AccessProfile`. Request services work independently of grant discovery; grant operations
also require `odrl-grants`. Require an explicit canonical `storageId` (description.id), which
can differ from storage.root, and an `identity: () => string | null` callback for effective().
Use only storage.create/read/listAll/delete. Every service, target, member and Location must
pass storage.isWithinStorage. Never guess endpoints or reach into backends.

Build with @jeswr/solid-odrl policyToJsonLd and project its permissions into the LWS
AccessGrant/AccessRequest envelope with the fixed LWS context and application/lws+json.
Read maps to read; write maps only to modify; append maps to create; explicit delete maps to
delete. The builder's add-only append is deliberately converted to LWS create. Control,
inheritance, authenticated and group selectors are unsupported. Solid rejects delete mode.
Purpose maps to eq and expiry to inclusive dateTime lteq. Never drop an unknown restriction:
reject context overrides, unknown fields, unsupported matchers/operators and malformed records.
No remote JSON-LD context loading. Read only timezone-qualified dateTimes representable by Date.

AccessRequest extends AccessGrant with target and optional inbox; server resource URLs become ids.
Listing can project multiple entries from one envelope. Revoke resolves ids/selectors through
the grant listing and conditionally deletes each record with its own safe ETag. Validate all
selected records before any deletion; refuse envelopes spanning other resources, or co-agents
for agent/public selector revocation. Preserve public/modify/create/delete distinctions and
snapshot mutable inputs before the first await. No retry or automatic request approval.

The factory overload taking a definite `storageId` returns `AccessClientWithListings`.
Keep `requests()` strict. Its opt-in
`requests({ allowPartial: true })` reports complete envelopes and `LwsReadEvidence`
(`partial`, `issues`, `truncated`). `listLwsRequests` always includes the same evidence.
Tolerant request listings read up to 100 members. Tolerant grant listings keep up to
100 decoded records matching the resource or its comments container, counting each
envelope once. Use the same scope for filtering, projection and versioning. Bound the
grant scan at 1,000 distinct service members since relevance requires reading each
record. Both listings cap issues at 100, including records of unknown relevance.
Set `partial` and `truncated` if any limit prevents a complete listing.
Report bad records, containers, duplicates, unsafe or self-referencing members and late
page errors. Never echo an unsafe URL. Failure to open the service still rejects.
`readLwsGrants(url, { ...options, allowPartial: true })` returns known roles and unshown
agents with the same evidence. A partial result leaves access unknown, even when empty.
Its version must never match a complete snapshot. Keep defaults, effective access,
revocation and all grant and approval planning on the strict decoder.

LWS roles (`./roles`): `readLwsGrants`/`setLwsGrants` map viewer=read, editor=read+modify+create
(chatroom read+create), commenter=read plus create on the comments container; manager is
unsupported. Never round Delete or partial actions up to a role or delete them silently; revoke
before share; refuse deleting records that span other resources or agents; L4: an agent leaving
the selection also loses its Append-only comments grants, but comments-only agents (no role on
the resource) are kept and reported, and only changing agents are examined (an unchanged role
reports extra comments access in `kept`, never replans it). `readLwsGrants().unshown` names the
same agents at read time (`comments-only`, `unprojected`), so a UI can show them before any write. Never grant on the storage's own
access services (`reserved-target`, slash and slashless), on non-canonical targets
(`isCanonicalTarget`, `non-canonical`: also path parameters and Windows aliases; endpoints are
compared via `endpointPrefix`), or to agent classes (reuse `agentUrl`, http and https).
Compare both endpoints and targets with whole `~` path segments removed, including
encoded spellings, even for direct `share`. Never rewrite the I/O URL. Apply the same
reservation to comments containers, request listing and decisions.
`listLwsRequests` is tolerant and capped (the request service is attacker-writable: bad records
and containers are `unreadable`, never a thrown listing; `truncated` past MAX_LWS_REQUESTS);
`decideLwsRequest(entry, …)` reads only that record and must re-check the listed `version` and refuse `conflict` on any change, never
grant beyond the request (role, actions, expiry; never Delete/Control/public), report written
grants on a part-way failure (`partial-approval`), and return agent plus effective expiry.
`dismissLwsRequest` deletes by URL+ETag without decoding; `readLwsRequest(id)` reaches one
request past the cap. `kind` with several decide targets throws; use `kinds`.
