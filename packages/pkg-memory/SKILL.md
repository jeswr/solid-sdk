---
name: pkg-memory
description: Use when building, serializing, parsing or classifying PKG nanopublications and the twelve typed memory fact templates (including the payment-card template that never stores a card number), enforcing purpose policies, or storing memory through PodPort.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# PKG nanopublications

Use `createFactAssertion` for structured facts, `buildNanopublications` for batches,
`serializeNanopublications` for TriG, and `parseNanopublications` to read it back.
Snapshot the template once before dispatch so a getter cannot switch branches.
Merge parsed values with `mergeNanopublications(a, b)`, never by concatenating TriG: it
refuses (fixed error, no values) shared graphs whose copies differ, graphs one input's
nanopubs read but only the other supplies (a reused batch ID), and private envelope
graphs claimed by two nanopubs; it drops graphs no nanopub reads, compares shared blank
graphs by bounded neighbourhood refinement (no canonical labelling; tied blanks, over
1024 blanks or long chains are refused), relabels blanks per input and unions `affected`, adding
nanopubs named by either input's `skippedTargets` (unreadable updates).
Validate untrusted parser output with `validateAssertionTerms(quads)` (linear); never
canonicalize untrusted records to validate them. `readNamedGraph` indexes subjects and
objects.
For imported exports, use `parseNanopublicationsTolerant(text, { baseIRI? })` for an
explicit `Promise<TolerantNanopublications>` return type. The existing
`parseNanopublications(text, { invalid: "skip", baseIRI? })` overload stays compatible.
Both add a value-free `skipped: [{ id, errorClass }]` report (an unsafe head IRI is
shown as `urn:pkg:skipped:<n>`), `affected: string[]` and `skippedTargets: string[]` (derived like `affected`, not serialized; capped, see
`skippedTargetsOverflow`),
and retain only whole valid envelopes and batch graphs needed by kept nanopubs,
including typed `pkg:correspondenceBatch` context on retractions. Envelopes whose
graph names include skipped IDs are dropped transitively (`SharedGraphWithSkipped`)
to prevent incomplete heads surviving sharing. Falsy or non-Error validation names
are reported as `Error`. Malformed metadata skips that nanopub as
`MALFORMED_METADATA` (its update IRIs still count). Default calls remain atomic;
syntax errors, an empty file and the head cap still throw. Do not widen the literal parity set during
projection work. Use `createNanopubProvenanceReader(value)` for per-projection batch
source graph caching, with no cache surviving into another read.
The owner WebID is mandatory; never default to a real person's identity.
Shipped demo code imports the fictional build options and in-memory port from
`@jeswr/pkg-memory/demo`; `./testing` re-exports them for tests only.

RDF writes use `@rdfjs/wrapper`, reads use graph-scoped typed accessors, parsing uses
`@jeswr/fetch-rdf`, and serialization uses `@jeswr/rdf-serialize`. Keep assertion
canonicalization compatible with RDFlib 7's builder; RDFC-1.0 labels are different.

Use only fictional `example.org` identities in fixtures. The five synthetic claims
and Python-generated expected outputs in `test/fixtures` replace private pilot data.
Supply source digests explicitly; this data-model package never reads source files.

Use `classifyNanopublications` for derived belief views; acting on a fact also
requires Current validity. Preserve graph-scoped provenance when assertions are
shared. Past/revised claims stay in history; Mentioned is never an inference input.
Keep `affected` through filtering/projection: it contains retained nanopub IDs
targeted by IRI revision/contradiction objects in skipped head/provenance/pubinfo
graphs. Contradictions always count; revisions naming kept envelopes affect only those
envelopes, otherwise their assertion targets. Never read literals as update targets.
Past claims never change; `definitely` drops to `might`; non-past affected claims get
`affectedBySkipped: true`; a UI can say “a later update to this could not be read”.
This context is not persisted in RDF and is lost when only retained graphs are serialized.

The `paymentCard` template stores only the brand, the last four ASCII digits, the
expiry month (`gYearMonth`) and an optional billing-address IRI. It never stores a
full card number (PAN) or security code. The card is a blank node, so there is no
caller-chosen id. Extra keys are refused. A billing-address IRI with a query, a
fragment, or more than four digits once percent-decoded and NFKC-normalised is
refused, so mint a slug for the address entity. Each field is read once into a snapshot, so getters and proxies cannot
swap values after the check. Refusals never echo the value. Ask the user for the
full number each time a form needs it. The template does not scan other templates
or Turtle bodies; run `containsCardNumber` on untrusted text (percent-decoded
first) before storing it. `findCardNumbers` returns original UTF-16 spans, including astral decimal digits,
for every Luhn-valid 12–19 digit window not starting with 0 at every offset. It covers up to 19 digits
after a match and merges overlapping/adjacent spans. All Unicode decimal scripts
and the existing NFKC digit forms remain supported. Whitespace, any punctuation,
invisible format characters, combining marks and `+ = ~ |` separate digit groups
(fail closed: some phone lists, dates and versions are redacted). Use
`redactCardNumbers(text, marker = CARD_REDACTION)` for `{text, count}`; solid-mcp
uses this same detector. Never add a second detector in a consumer.

Use `observation` for measurements/lab results, `immunization` for vaccine
administration records and `encounter` for clinical visits. Their snapshots reject
unknown keys and card numbers in text, numeric values (expanded to fixed-point),
and decimal lexical forms, with fixed refusal messages. Clinical
times accept only `date` or timezone-bearing `dateTime`, never year 0000. A date-only
encounter bound is compared directly with another date: require end >= start.
Only mixed date/dateTime comparisons widen the date's full calendar day by ±14
hours because its timezone is unknown; refuse an end earlier than the earliest
possible start across those ranges. Supplied `HealthCode` concepts require both a code (`core:value`)
and system (`core:inScheme`), satisfying health + Core shapes. A vaccine product
may omit coding; supplied coding requires both fields. Vaccines use
`health:medication`, providers use `health:careProvider` without an Organization
type assertion, and occurrence/encounter intervals use `core:atTime`. Lot/batch
numbers and encounter types are vocabulary gaps and are not accepted. Measurements
also accept `{ decimal: "1.10" }` to preserve validated decimal scale. Read only
own properties and validate snapshots before writing RDF; programming errors must
surface. Inherited template headers are refused; throwing dispatch getters or proxies
produce a fixed `Invalid fact template` error. Entity IRIs must be unchanged HTTP(S),
distinct from each other and the owner. NFKC-normalize the owner and every supplied
IRI before percent-decoding and after each of at most four decoding rounds, then
refuse residual percent signs and scan for card numbers. This includes escapes
introduced by Unicode percent signs or hex characters. Preserve the original IRI
in RDF. Exempt only Verhoeff-valid SNOMED CT
concept codes (6–18 ASCII digits, no leading zero, partition `00` or `10`) and
exact `http://snomed.info/id/<id>` code or concept/product IRIs under an
`http://snomed.info/` system. Partition `10` requires at least 11 digits, including
an item identifier and seven-digit namespace. Refuse all non-concept partitions
and malformed codes under a SNOMED system, including short codes. A supplied
SNOMED concept/product IRI must carry the same SCTID as its code (digits or exact
SNOMED IRI). No exemption applies to other identifier roles or
systems, including `https://dmd.nhs.uk`; the SNOMED UK drug extension follows the
SNOMED rule. No concept/namespace registry lookup is performed. Residual false
acceptance is approximately 1 in 500 Luhn-valid 12–18 digit candidates
(Verhoeff 1/10 × concept partitions 2/100), or 1 in 5,000 arbitrary candidates
including Luhn, assuming near-independent uniform digits. An adversary can
construct a passing number; this is not a security bound. Nineteen-digit ids
receive no exemption. Keep `kind` and clinical datatypes closed enums.
The builder adds `pd:MedicalHealth` for exact named-node `rdf:type` values in the
exported frozen `CLINICAL_TYPES` array: canonical/legacy health Condition,
MedicationStatement, MedicinalProduct, Observation, Immunization and Encounter;
FHIR AllergyIntolerance and Observation; schema.org MedicalCondition, Drug and
Observation. This includes every class matched by MCP `health_query`. Literal
types and look-alikes do not match. Apply the tag even when the caller omits
categories or supplies another category. Preserve the assertion graph and retain
any caller-supplied categories. Consumers should reuse the exported inventory.
See the README for the remaining shape-driven property mappings.

Use `purposeFilter(policy, purpose, clientId)` on every personal-data read. It
requires an ODRL permit for every category and denies uncategorized data and
outstanding duties. `isSpecialCategory` uses a local list; it does not fetch DPV
or infer arbitrary subclasses. The two purpose tokens are ServiceProvision and
Personalisation. Never expose rejected values in a denial message.

Use `NanopubStore` for one-resource-per-nanopub persistence over the structural
PodPort seam. Its default-policy writer preserves owner edits. Require `head(url)`
for private writes. On WAC require the unique, unanchored server-advertised
`{ acl }` even on 404 and provision it before writing private data. Never guess
an ACL path. Failed discovery, off-pod links and unproven access fail closed with
`Memory protection unavailable`. Before replacing an existing ACL, use the shared
`validateDedicatedWacAcl` typed rule checks: all authorizations must be scoped only
to the target, including `defaultForNew`. Shared, unscoped, malformed and unknown
rules refuse replacement; preserve unrelated grants by leaving the ACL untouched.
Read strong ETags and use `If-Match` / `If-None-Match: *` for ACL writes.
Test ports must supply explicit evidence for their access model.
Use `WacDiscoveryOptions.allowAclUrl` in NanopubStore's second constructor argument
and discoverWacAcl's third argument when the caller has a protected ACL area.
False or thrown predicate results fail closed before ACL access, without fallback;
the store retains `Memory protection unavailable`. Do not hard-code consumer paths
in pkg-memory. solid-mcp supplies a predicate derived from the memory layout so
every accepted ACL lies inside its generic-tool boundary; other in-pod ACLs are
refused. The consumer also protects its in-pod WebID profile from generic tools
while retaining policy-enforced Contact reads and internal discovery.
TriG rejection (HTTP 415) or rewriting permits only the same bytes stored as
octet-stream. Strong ETags are required for replacements. Never use a Turtle or
flattened-graph fallback. Retraction appends a revising nanopub; it does not edit
or delete the original. Use the exported memory PodPort for offline tests.

New templates write canonical `https://jeswr.org/ns/sectors/health#` and
`https://jeswr.org/ns/core#` terms. Keep supplied assertion graphs and the
reference parser's implicit legacy prefixes unchanged: they are hash inputs.
For new Turtle bodies, declare canonical prefixes explicitly. Read legacy and
mixed graphs without rewriting the terms or their content-derived identifiers.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
`ensureOwnerOnlyContainer` preserves existing ancestors, protects each missing
folder and checks the destination. Use `discoverPrivateAccess` for file access.
Only a failed WAC discovery with ACP evidence or a silent 404 may consult
`WacDiscoveryOptions.acpAudience(target, owner)`. Require exactly `"private"`.
Never write an ACR or fall back after an ACL lookup, validation or write fails.
Check new ACP folders, the lock, the policy and each nanopub after creation.
Preserve `wacAllow` on reads. Check the GET as well as the HEAD for evidence
of public access. Check again before retrying rejected TriG or accepting a
policy created concurrently. On lost privacy, preserve the
disclosure warning. Only a strong creation receipt authorizes conditional
cleanup of a new file. Verify removal with a redirect-free 404. A later GET's
ETag belongs to the version read, which could be someone else's.

For category inventories, import the frozen `SPECIAL_CATEGORIES` list instead of copying it.
Browser code must use `@jeswr/pkg-memory/categories`; the root entry includes Node modules.
The policy's private membership set is built from the same list and cannot be mutated by callers.

`MemoryMandate`, `DEFAULT_MEMORY_SCOPE`, `memoryCategory` and `scopeAdmits` are
shared recall primitives. The default is a frozen array containing only the full
DPV-PD Preference IRI. `memoryCategory` expands `pd:` names and rejects other
namespaces or invalid local names with TypeError. `scopeAdmits(scope, categories)`
requires a nonempty category list and exact membership for every category after
CURIE expansion. Undefined scope selects the default; an empty scope grants
nothing. No wildcard or subclass inference occurs. These helpers do not verify
a mandate or evaluate purpose policy; the host must do both before recall.

Reuse `ownerOnlyWacAcl(target, owner, aclUrl, inherit?)` when provisioning owner-only
WAC rules outside NanopubStore. Discover first, validate existing ACL dedication,
serialize with the Writer and persist conditionally. For read trust checks use
`validateOwnerOnlyWacAcl(dataset, target, owner, inherited?)`: mutations by other
agents, classes, groups or origins deny; read-only grants are allowed. Inherited
checks consider default/defaultForNew; unknown and named-graph ACLs deny.
