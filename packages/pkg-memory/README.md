<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/pkg-memory

> Experimental — AI-agent-generated. Private workspace package; not published.

Build and read personal knowledge nanopublications with UUIDv5 identifiers,
shared canonical assertion graphs, epistemic and validity statuses, DPV categories,
and Web Annotation quote evidence. Requires Node >=24.

```ts
import {
  buildNanopublications, createFactAssertion,
  serializeNanopublications, parseNanopublications,
} from "@jeswr/pkg-memory";

const owner = "https://example.org/people/avery#me";
const result = await buildNanopublications({
  batch_id: "example-001",
  worker: { agent_id: "https://example.org/agents/client", agent_label: "Example client" },
  sources: [{ id: "chat", kind: "document", url: "https://example.org/chats/one" }],
  claims: [{
    id: "email", epistemic: "SelfReportedExplicit", categories: ["pd:EmailAddress"],
    assertion: createFactAssertion(owner, { template: "email", value: "avery@example.org" }),
    evidence: [{ source: "chat", quote: "My email is avery@example.org." }],
  }],
}, { owner });
const trig = await serializeNanopublications(result);
const parsed = await parseNanopublications(trig);
```

`createFactAssertion` supports `address`, `email`, `phone`, `preference`,
`condition`, `allergy`, `medication`, `relationship`, `paymentCard`, `observation`,
`immunization`, and `encounter`. Use its discriminated
`Fact` type for the value fields. Residence, clinical, product and role identifiers
are explicit entity IRIs. Nested preferences, codes and dose schedules use blank
nodes, canonically skolemized on build. Temporal bounds retain their declared
`date`, `dateTime`, `gYearMonth`, or `gYear` precision.
Template dispatch reads the template once, so a getter cannot change the selected branch.

`paymentCard` records a blank-node `schema:PaymentCard` that the owner
`schema:owns`, with `schema:brand`, the last four digits as a
`schema:PropertyValue` (`propertyID` "last4"), `schema:validThrough` as an
`xsd:gYearMonth` and an optional `schema:address`. It has no field for a full
card number, a security code or a card id, and refuses any extra key. A billing
address IRI may have no query or fragment and at most four digits in all, counted
after percent-decoding and NFKC normalisation. That leaves room for a house
number but not a useful share of a card number; it also refuses UUID and IP
address IRIs, so mint a slug for the address entity or leave it out. One fact
cannot reveal more than its last four digits; splitting a number across many
facts or other templates is outside what this template can check. Each field is read once, so a getter or proxy cannot
change a value after it is checked.

`observation` records a measurement or lab result as `health:Observation`, with
an explicit entity `id`, a `code: HealthCode`, exactly one numeric or string
`value`, an `effective: HealthTemporalValue`, optional UCUM `unitCode` and optional
`kind` (`measurement` or `lab`, stored as `schema:category`). Finite numbers use the
package's canonical `xsd:decimal` spelling, expanding exponent notation. To retain
clinical scale, pass `value: { decimal: "1.10" }`: the lexical form is validated
against the package's decimal policy (optional minus, no leading zeroes except
zero itself, optional fractional digits, no exponent or whitespace) and kept
verbatim. Plain strings remain `xsd:string`. `health:hasCode` links the explicitly
identified `health:CodeableConcept`, also typed `core:Identifier` as the ontology
defines it. Both `HealthCode.code` (`core:value`) and `system` (`core:inScheme`)
are required by the combined health and Core shapes. The system is typed
`core:IdentifierScheme`; optional `display` becomes `schema:name`.

`immunization` records `health:Immunization` with an explicit `id`, `vaccine` and
`occurrence: HealthTemporalValue`. The shape requires `health:medication` to
reference a `health:MedicinalProduct`, so `vaccine.id` identifies that product.
Its optional `display` becomes `schema:name`; when coding is supplied, both
`code` and `system` are required and a nested blank-node `health:CodeableConcept`
is linked through `core:identifiedBy`. An uncoded vaccine product is accepted.
Occurrence uses `core:atTime` because the health profile has no occurrence property.

`encounter` records `health:Encounter` with an explicit `id`, a required
`period: { start: HealthTemporalValue; end?: HealthTemporalValue }` and optional
`serviceProvider` IRI. The period is an OWL-Time interval linked through
`core:atTime`, with `time:hasBeginning` and optional `time:hasEnd` instants; these
describe occurrence, not assertion validity. The provider is linked through
`health:careProvider`, without asserting a Core Organization whose required
identifier this template cannot supply. The template does not assume that a
custodial provider also performed the encounter (`health:recordedBy`, a SHOULD).

Vocabulary gaps: the health ontology and alignments define no lot/batch-number
predicate and no encounter-type predicate. The templates therefore omit and
reject `lotNumber` and encounter `type`; `schema:lotNumber` is not a schema.org
term and `schema:additionalType` requires a class IRI rather than a coded instance.

All three health templates mirror `condition`'s entry-to-owner `health:patient`
link, with no reverse link. They explicitly type the owner as `core:Person`
and time nodes as `time:TemporalEntity`, satisfying MUST class constraints
without an ontology reasoner. `HealthTemporalValue` accepts only `date` and
`dateTime`; dates use `time:inXSDDate`, date-times `time:inXSDDateTime`. Year 0000
is refused and every date-time must carry `Z` or a valid ±hh:mm timezone.
Date-times retain the package's microsecond normalization. Encounter endpoints
are compared as UTC instants at that precision. When both endpoints are dates,
their calendar values are compared directly: the end must be on or after the start.
For mixed date/dateTime endpoints, a date-only bound denotes the whole calendar
day with no timezone. Following XSD's indeterminate comparison, its possible UTC
range is widened by ±14 hours: from 10:00Z on the preceding day through
13:59:59.999999Z on the following day. The earliest possible start and latest
possible end are compared; only an interval reversed throughout these ranges is
refused. For example, a start of `2026-01-02` and an end of
`2026-01-01T20:00:00+10:00` are accepted at the earliest-start boundary.
Nested times and vaccine codes are blank nodes, skolemized on build.

Every input field is read once from its own properties into a snapshot; inherited
fields are ignored. Unknown keys, wrong types, invalid times, non-finite numbers
and detected card numbers in text or decimal values are refused. Numbers are
scanned after expansion to fixed-point decimal; `{ decimal }` lexical forms are
scanned before validation. This includes Luhn-valid 12–19 digit windows across
the decimal point or other separators, so some large clinical values are refused.
The `kind` and temporal datatype fields use closed enums. Entity IRIs must be unchanged
HTTP(S) IRIs accepted by `safeHttpIri`; all entity, concept, vaccine, coding-system
and provider identifiers must differ from each other and from the owner. The owner
and all supplied IRIs are NFKC-normalized before percent-decoding and after each
of at most four decoding rounds, then scanned for card numbers. Malformed or
residual percent escapes in the normalized text are refused, including escapes
introduced by fullwidth or small percent signs and fullwidth hex characters.
The original IRI is retained in the RDF. The sole exemption is clinical
coding under an `http://snomed.info/` system: a Verhoeff-valid SNOMED CT concept
identifier (6–18 ASCII digits, no leading zero, partition `00` or `10`), either
as digits or an exact `http://snomed.info/id/<id>` code or concept/product IRI.
Extension concepts (`10`) require at least 11 digits to fit an item identifier,
the seven-digit namespace, partition and check digit. Description, relationship,
subset and map partitions are refused. Codes under a SNOMED system must meet
these concept rules even when too short to trigger the card detector. Whenever a
supplied concept/product IRI is in `http://snomed.info/id/`, its SCTID must match
the supplied code's SCTID, whether the code is digits or an exact SNOMED IRI.
Other identifier roles and coding systems receive no exemption. This includes dm+d's
`https://dmd.nhs.uk` system; a SNOMED UK drug-extension system under
`http://snomed.info/` follows the SNOMED rule. This is a structural check without
an assigned-concept or namespace registry lookup. Residual false acceptance is
roughly 1 in 500 Luhn-valid 12–18 digit candidates (Verhoeff: 1/10; concept
partitions: 2/100), or about 1 in 5,000 arbitrary candidates when also counting
Luhn, assuming approximately independent, uniformly distributed digits. These
estimates are not an adversarial bound: a deliberately constructed number can
pass all checks. Nineteen-digit identifiers never receive the exemption.
Snapshot refusals use fixed
messages (`Invalid observation`, `Invalid immunization`, `Invalid encounter`);
inherited health-template headers are refused, and an unreadable template getter
or proxy produces `Invalid fact template` without exposing its thrown value.
Programming errors during graph construction surface unchanged. Tests resolve the
vocabulary through its package, compose the health and imported Core shapes using
the fixture gate's local `owl:imports` traversal, assert zero MUST Violations for
complete and minimal variants, and check the Encounter `recordedBy` SHOULD Warning.

`buildNanopublications` always adds `pd:MedicalHealth` to the provenance categories
of assertions explicitly typed with any class in the exported, frozen
`CLINICAL_TYPES` array: Condition, MedicationStatement, MedicinalProduct,
Observation, Immunization and Encounter in the canonical or legacy health
namespace; FHIR AllergyIntolerance and Observation; and schema.org MedicalCondition,
Drug and Observation. This covers every class currently matched by MCP's
`health_query` and the clinical record/product classes emitted by the templates.
Only exact named-node `rdf:type` values match; look-alikes and literal type values
do not. Caller-supplied categories are retained; omitting or mislabelling them
cannot bypass special-category authorization for these classes. Assertion contents
and their identifiers remain unchanged. Consumers can import `CLINICAL_TYPES` to
share this class inventory. Behaviour change: an agent-memory mandate whose
memoryScope names only `pd:Health` no longer recalls clinical facts; it must also
name `pd:MedicalHealth` (pinned in agent-memory's recall tests).

`findCardNumbers` and `containsCardNumber` expose the detector. It flags every
Luhn-valid window of 12 to 19 digits that does not start with 0, in linear time.
Digits can be any Unicode decimal digit or a character that NFKC folds to one
(circled, superscript, parenthesised or full-stop digits). Groups can be split
by whitespace, any punctuation, invisible format characters, combining marks or
`+ = ~ |`. Percent-decode IRIs before scanning them. Ideographic numerals are not
covered.
`redactCardNumbers(text, marker?)` replaces each merged span with `CARD_REDACTION`
("[card number removed]") or the given marker and returns `{ text, count }`; it
uses the same detector, so it over-redacts rather than under-redacts.

`findCardNumbers(text)` returns merged spans into the original UTF-16 string, including
astral digits. It checks every start with incremental Luhn prefix sums and covers up to
19 digits after a match, including overlapping and adjacent matches.
`redactCardNumbers(text, marker = CARD_REDACTION)` returns `{text, count}`, preserving
everything outside those spans; `CARD_REDACTION` is `[card number removed]`.
solid-mcp uses this same implementation for context redaction.

The batch contract follows `np_builder.py` (snake-case source fields). Claims can
supply a default-graph RDF/JS dataset or a Turtle assertion body using the reference
prefixes (`me:` resolves to the required owner WebID). Turtle bodies are RDF syntax;
use typed templates for untrusted structured tool values. Source hashes are supplied
by the caller; the model performs no filesystem reads or network requests.
Document and email source dates use the same RDFlib date-literal normalization
as assertions, including dropping timezone suffixes without shifting the date.

`claims: []` is valid: the builder returns an empty `nanopubs` list alongside the
batch's worker, activity, source, entity and `skipped_sensitive` audit graphs.
These metadata-only results can be serialized as TriG. `parseNanopublications`
continues to require at least one nanopub head; use an RDF parser to read an
audit-only dataset.

Literal datatypes are limited to `xsd:string` (including plain strings),
`rdf:langString`, `xsd:integer`, `xsd:decimal`, `xsd:boolean`, `xsd:dateTime`,
`xsd:date`, `xsd:gYear` and `xsd:gYearMonth`. The four temporal types retain their
RDFlib 7.1.4 normalization. Other allowed types require canonical lexical forms
and are never coerced. Strings retain their contents; language strings retain
their contents and tag spelling. Integers use `0` or an optional minus sign with
unpadded nonzero digits. Decimals use unpadded fixed-point notation, retaining
fractional scale and signed zero (`2.00`, `-0`, `-0.00` are supported). Booleans
use exactly `true` or `false`. Whitespace, plus signs, integer negative zero,
exponents, shorthand fractions, `1`/`0` booleans and invalid scalar values throw
the exported `UnsupportedLiteralLexicalFormError` (a `TypeError` whose `datatype`
property is always one of the supported scalar datatype IRIs, never the rejected value). These are RDFlib's stable scalar spellings, including its decimal
scale, rather than coercions of additional lexical forms.

All other literal datatypes, including derived integer
types, floating-point types, `xsd:time`, `xsd:duration`, `xsd:token`, binary types
and custom datatypes, throw the exported `UnsupportedLiteralDatatypeError`
(a `TypeError` with a fixed message; the rejected datatype IRI is not carried).

Literals containing U+2028, U+2029, U+0085, U+000B, U+000C or U+001C–U+001E
throw the exported `UnsupportedLiteralCharacterError` (a `TypeError` whose numeric
`codePoint` is always one of these eight separators). These characters are rejected before normalization
or hashing because Python's line splitting changes the reference hash input.
Ordinary newlines, carriage returns and tabs remain supported. Literal validation
applies to raw RDF/JS assertions, Turtle parsing, templates, batch metadata, TriG
parsing and serialization, including caller-modified datasets. Serialization also
checks every subject, predicate, object, graph name and literal datatype against
the builder's IRI and language-tag guards before invoking the Writer.
Blank-node labels must satisfy Turtle/TriG's `BLANK_NODE_LABEL` grammar;
unsupported labels throw the exported `UnsupportedBlankNodeLabelError`
(`TypeError`) before assertion hashing, building or serialization. Labels are
validated without rewriting references, including blank-node graph names in
caller-modified datasets.

Nanopub, activity, message-fallback and annotation IDs use the reference UUIDv5
namespace and name construction. Assertion IDs hash RDFlib 7's canonical N-Triples;
its blank-node labels differ from RDFC-1.0. Language-tag spelling is preserved
through hashing, graph storage and TriG parsing: `EN-US`, `en-US` and `en-us`
produce the reference's distinct assertion IDs when used individually.
Within each graph, otherwise identical language statements deduplicate ignoring
tag case, retaining the first statement's spelling and reference assertion ID.
Generation time is injectable. Parsing keeps each nanopub's provenance separate,
even when assertions are shared, and
rejects malformed skeletons, missing graphs, duplicate scalar fields and unknown
statuses. It returns graph identifiers, statuses, evidence, attribution, categories,
revision links and a complete dataset; it does not infer template inputs from RDF.

This is not the KG SHACL validator. The model preserves the builder's optional
evidence/category fields; consumers enforce their own provenance requirements.
No owner identity or data access is implicit.

`classifyNanopublications(result)` returns a derived view with `belief` equal to
`definitely`, `might`, `mentioned`, or `past`, distinct-nanopub `corroboration`
counts, and `replacedBy` nanopub IDs. Past validity, provenance invalidation and
explicit revisions take precedence regardless of extraction/publication order.
Current Documented facts are definite; current
explicit/summary facts need no unresolved contradiction in either direction.
Other live claims are `might`, except `Mentioned`. Retired contradictory claims
do not block current explicit facts. The source dataset is never modified.
Consumers acting on a fact must additionally require `validity === "Current"`.

`purposeFilter(policy, purpose, clientId)` returns an array-filter predicate over
nanopub metadata. Purpose is the closed `ServiceProvision | Personalisation` enum;
each category is an ODRL read target, evaluated against that DPV purpose and the
client ID. Every category must be permitted; missing categories, unmatched rules
and outstanding duties deny. Both full category IRIs and `pd:` names are supported.
Policies declaring profiles or delegation deny on every read, including direct
calls: this filter cannot interpret profile semantics or verify delegation authority.
Temporal constraints accept at most three fractional second digits, matching
the evaluator's millisecond precision; finer declared precision denies the read.
`createDefaultPolicy(id, owner)` permits contact/address/preferences for these
purposes, including contact data used for scheduling; health/genetics/mental
health/finance deny for all clients until the owner edits the policy. The spec
does not name a category for other scheduling data, so none is invented.
`isSpecialCategory(category)` recognizes the local DPV-PD special-category list,
including health and biometric descendants; financial data is separately denied
by the default policy. No vocabulary fetching or implicit subclass inference
occurs. Unknown categories require an explicit policy permit.

Offline fixtures contain only fictional identities. See
[test/fixtures/README.md](test/fixtures/README.md) for the independent Python oracle.
`@jeswr/pkg-memory/testing` exposes fixed fictional build options for consumer tests.
Shipped demo code imports the same fictional options and in-memory port from
`@jeswr/pkg-memory/demo`, which `./testing` re-exports, so applications never import a
`/testing` entry point.

The parity contract is checked against the five synthetic Python facts and the
committed canonicalization edge cases. RDFlib 7.1.4 itself can choose different
canonical IDs across runs on some highly symmetric regular blank-node graphs;
byte parity on those graphs is not a stable reference contract. Templates use
plain-string literals (RDF/JS merges plain strings and explicit `xsd:string`).

Belief tests cover the KG §4.1 status matrix and the independent synthetic builder
oracle. The supplied snapshot omits `pipeline/queries/*.rq` and the private pilot;
exact query/pilot parity has not been verified.

`new NanopubStore(pod)` accepts the structural MCP `PodPort` interface without a
runtime dependency on the MCP server. `put(result)` splits batches into one
`/private/pkg/mcp/<uuid>.trig` resource per nanopub, retaining its four graphs and
shared batch source/entity graphs. Writes are create-only; malformed input is
rejected before mutations. A blank node shared across resources must occur in a
common assertion, sources, or entities graph in every resource that uses it.
Structural refinement across those common graphs must distinguish every shared
blank node without tie-breaking search. Unresolved ties, including symmetric
authors, reject before any Pod write, including single-resource puts whose graphs
may recur in later calls. Listing older or externally written copies with such
ties also rejects. Symmetry confined to private graphs in one resource remains
supported. Each put also checks incoming resources against existing copies,
using only their common graphs, before any Pod write. It validates the joint
correspondence against the accumulated collection and rejects mergers of nodes
that were stored independently, regardless of insertion order. A batch's extra
graphs cannot resolve an ambiguity shared with a different stored batch.
Other cross-resource sharing (such as evidence targets used only in separate
provenance graphs) rejects before any Pod write; local cross-graph sharing remains
supported.

Private writes require `PodPort.head(url)` on each protected container, policy,
lock and nanopublication. Existing ancestor containers keep their access rules.

- **WAC.** Supply the unique unanchored `rel="acl"` URL in `acl`, including
  on HTTP 404. The store installs owner-only rules before writing content.
  It can replace an orphan ACL only if every authorization names this target
  alone, including legacy `acl:defaultForNew` scopes. A shared, malformed or
  unknown ACL stops the write. Replacements need a strong read ETag and
  `If-Match`. Creation uses `If-None-Match: *`. No ACL path is guessed.
- **ACP.** Pass `acpAudience(target, owner)` in the store options. It must
  answer `"private"` only when the exact owner alone has access, checking
  inherited grants for a new member and effective grants once it exists.
  Return `"shared"` or `"unverifiable"` otherwise. The store checks again
  after creation. It never writes an ACR because a new grant cannot narrow
  access inherited from a parent. Without the callback, ACP writes are refused.

`discoverPrivateAccess` tries `discoverWacAcl` first. It can select ACP for
an advertised ACR or a missing member whose 404 has no access link. A failed
HEAD, conflicting links, a public or malformed `WAC-Allow` on ACP, or a failed
WAC provisioning step cannot be bypassed. Pass through `wacAllow` from both
HEAD and GET. A conflicting readback stops the operation even if the rules
look private. If the store reports
`Memory protection unavailable`, check access to the destination and its
parents and make sure the port can read their rules.

When a post-write check fails, the store reports possible disclosure. It tries
to remove a new file using only a strong ETag returned by the write and checks
for a 404 at that URL. It never substitutes the ETag of a later GET. A server
such as Community Solid Server can omit a PUT ETag. Check the file and access
rules before retrying when removal could not be confirmed.

`new NanopubStore(pod, { allowAclUrl })` and
`discoverWacAcl(pod, target, { allowAclUrl })` accept an optional predicate for
the caller's protected ACL area. A false result or thrown error refuses discovery
before reading or writing the advertised ACL, with no guessed fallback. Store
operations return `Memory protection unavailable`; direct discovery returns
`WAC protection unavailable`. Callers exposing generic pod tools must use this
option to keep every accepted ACL inside their generic-tool exclusion boundary.
solid-mcp derives that boundary from this store's layout (`private/pkg/`) and
refuses ACLs advertised elsewhere in the pod, including `permissions/`.

An empty `/private/pkg/mcp/.write-lock`, created with `If-None-Match: *` after
container protection, coordinates puts across store instances and processes.
The store protects the lock before each acquisition and checks a new ACP lock
again before continuing. On WAC, a dedicated orphan ACL can be replaced.
The writer revalidates the collection while holding the lock, then writes its
resources and releases the lock using its strong creation ETag. A competing put
fails with HTTP 412 and can retry after the writer finishes. Lock acquisition,
validation and release failures propagate. A missing/weak lock ETag or an
interrupted writer leaves the lock in place; subsequent puts fail closed until
the owner recovers it. There is no automatic lock expiry or takeover.

The store tries `application/trig` and reads the representation back. An HTTP 415
or changed bytes/media type triggers the sole fallback, `application/octet-stream`,
with exactly the original TriG bytes. Replacing rewritten TriG requires the
strong creation ETag to match the read-back ETag. A failed byte-preservation
check is an error. Authentication, conflict and other failures do not trigger
fallback. The MCP server's `personal-acp.e2e.test.ts` exercises memory against
local Community Solid Server under WAC and ACP.

`get(id)` verifies the stored media type and nanopub identity. `list()` loads only
immediate UUID resources and ignores nested or off-container listing entries.
It validates the complete collection's correspondence before returning, including
externally written resources and regardless of listing order.
Listing and put validation reject stored resources containing graphs outside
their head, assertion, provenance, publication-info and declared batch source/entity
graphs (including correspondence batches). Undeclared graphs reject even when
their contents match another resource; default and blank-node graphs also reject.
Repeated graphs must match exactly up to blank-node labels, including literal
lexical forms, datatypes and language tags; assertion value normalization does
not apply to this comparison.
`retract(id, { batchId, clientId, generatedAt? })` appends a new Retracted nanopub
with `prov:wasRevisionOf` and `prov:invalidatedAtTime`; original bytes remain
unchanged, and the withdrawal reuses the original assertion graph and IRI,
including skolemized nodes. Later classification recognizes the withdrawal across resources.
For assertions with blank nodes, the withdrawal also retains the original batch's
source/entity graphs and any inherited correspondence context. Envelope-level
`pkg:correspondenceBatch` string values identify these batches for splitting,
matching and listing, so jointly distinguished nodes remain retractable without
changing the assertion or the withdrawal's new batch identity.
The withdrawal's provenance also identifies the revised nanopub envelope. That
target takes precedence over the shared assertion revision link, so a later batch
can reassert identical facts as Current without changing assertion deduplication.
Assertion-only revisions retain their existing assertion-wide semantics.
`writeDefaultPolicy()` writes `/private/pkg/mcp-policy.ttl` only if absent and
preserves owner edits, including concurrent first-run creation. Consumers apply
the purpose predicate to their reads and own the special-category read audit.
Existing policies must use the evaluator's supported core ODRL terms. The store
rejects unsupported fields (including profiles and delegation), malformed duties
or constraints, ambiguous scalar fields, and additional policy graphs before
returning a policy for authorization. Restrictions are never silently discarded.

For offline storage tests, `@jeswr/pkg-memory/testing` exports
`createMemoryPodPort({ root, webId })` with byte copies, ETags, and conditional
write/delete behavior. This generic port advertises no access-control model.
Storage fixtures must explicitly add access metadata. A WAC fixture can use
`{ ...port, async head(target) { return { acl: target + ".acl" }; } }` for a
test server that actually associates those ACL URLs with its resources.

New typed facts use `https://jeswr.org/ns/sectors/health#` and
`https://jeswr.org/ns/core#`. Parsing, hashing and reserializing supplied assertion
graphs preserve their IRIs, including legacy and mixed data, because rewriting an
assertion would invalidate its content-derived identifier. The reference builder's
implicit `health:` and `core:` prefixes in `parseAssertion` stay legacy for the
same reason. Use typed templates or explicitly declare canonical prefixes when
authoring new Turtle assertions. Existing Python fixture identifiers remain valid.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
`ensureOwnerOnlyContainer(pod, containerUrl, options?)` validates the pod root,
owner and descendant container. It preserves existing ancestors and protects
each missing folder before proceeding to its children. On WAC the target gets
an owner-only Read/Write/Control ACL with an inheritable default. On ACP the
same `acpAudience` option is required. The caller must still protect each file
because a resource can have grants of its own.

`SPECIAL_CATEGORIES` is the frozen, readonly inventory behind `isSpecialCategory`.
Browser consumers can import it from `@jeswr/pkg-memory/categories`, which has no Node
or RDF imports. The root entry also exports it; financial data remains separate.

`MemoryMandate`, `DEFAULT_MEMORY_SCOPE`, `memoryCategory` and `scopeAdmits` are
shared recall primitives. The default is a frozen array containing only the full
DPV-PD Preference IRI. `memoryCategory` expands `pd:` names and rejects other
namespaces or invalid local names with TypeError. `scopeAdmits(scope, categories)`
requires a nonempty category list and exact membership for every category after
CURIE expansion. Undefined scope selects the default; an empty scope grants
nothing. No wildcard or subclass inference occurs. These helpers do not verify
a mandate or evaluate purpose policy; the host must do both before recall.
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
`readNanopubProvenance(value, np)` is a read-only, graph-scoped projection of
publication time, agent/label, batch, attribution, referenced source metadata and
evidence. It resolves message evidence through the batch sources graph to its parent
conversation, retaining the message IRI, quote, locator, dateSent and sender. Source
records expose kind, title, threadId, model, created and URL where available. Unused
batch sources are excluded; absent metadata stays optional, and ambiguous/wrongly
typed scalar fields throw a fixed error without values. Direct non-message evidence
has no persisted per-evidence timestamp/speaker; these stay absent. This does not
change builder output, parser behavior or hashing. `NanopubStore.ownerWebId` exposes
the explicit construction-time owner identity without I/O for owner-checked consumers.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

Tolerant import is opt-in: `parseNanopublicationsTolerant(text, { baseIRI? })`
returns `Promise<TolerantNanopublications>` without overload ambiguity. The compatible
`parseNanopublications(text, { invalid: "skip", baseIRI? })` overload remains available.
Both return the usual dataset/nanopubs plus `skipped: [{ id, errorClass }]` and
`affected: string[]`. Existing calls,
including the string baseIRI overload, retain atomic behaviour. Each complete
head/assertion/provenance/pubinfo envelope is validated once per graph; invalid shared
assertions drop every user. Referenced batch source/entity graphs must also validate,
including retraction context declared by `pkg:correspondenceBatch`, read with the
same typed helper as the store. A nanopub with malformed metadata (a duplicated or
missing head link, a head without the nanopub type, an unknown status, a malformed
evidence annotation or correspondence declaration) is skipped with the exported fixed
class `MALFORMED_METADATA` (`"MalformedMetadata"`); its IRI update links are still read.
Only graphs referenced by retained nanopubs survive, including their batch graphs.
Envelopes referencing a skipped nanopub ID as any graph name are also dropped with
`SharedGraphWithSkipped`, transitively. No skipped head survives via sharing, so a
nonempty retained result round-trips through the atomic serializer/parser.
All-skipped input returns an empty dataset and nanopub list. Malformed TriG, absent
heads and more heads than the cap still throw. Reports contain only nanopub IDs and error
class names, never rejected values, datatypes or diagnostic messages. The
validation error name defaults to `Error` for a non-Error throw or a falsy Error name.
The supported literal parity set is unchanged (double/dateTimeStamp remain excluded).

For each skipped envelope, only IRI objects of `prov:wasRevisionOf` and
`pkg:contradicts` in its head/provenance/pubinfo graphs are collected; literals and
blank nodes never supply targets. Contradiction targets always count. Revision
targets resolve like `classifyNanopublications`: when a skipped nanopub names kept
envelopes, only those envelopes count; otherwise its assertion targets (including
the store's retraction links) resolve to every retained nanopub carrying that
assertion. `affected` lists each retained ID once. `classifyNanopublications`
never changes a `past` claim (a readable retraction or replacement is final), lowers
`definitely` to `might`, keeps `might` and `mentioned`, and sets
`affectedBySkipped: true` on every non-past affected claim, so a skipped update can
never revive an old fact as definite. Consumers can display “a later update to this could not be read”. Preserve
the optional `Nanopublications.affected` field through filtering/projection. It is
derived context and is not serialized into RDF; serializing only retained graphs
loses it. All-skipped input has an empty `affected` list.

Tolerant results also carry `skippedTargets: string[]`: every safe IRI that a skipped
envelope's updates pointed at, matched or not (unsafe IRIs cannot name a retained
nanopub and are dropped). `mergeNanopublications` unions both inputs' lists and marks
every merged nanopub they name, so a retraction skipped in one export still lowers the
matching fact held by another. Keep `skippedTargets` beside `affected`: like `affected`
it is derived context, not serialized into RDF, so it is lost by serializing and parsing
again or by copying fields by name. The list holds at most `MAX_SKIPPED_TARGETS`
(10,000) IRIs; above that it is truncated, `skippedTargetsOverflow: true` is set and
every retained nanopub counts as affected, in the parse and in any merge. A merge caps the
union the same way: when it exceeds the maximum it is truncated (smallest first) and the
overflow flag set. A merge applies the list to every nanopub of both inputs, including
assertion-wide targets that a single parse applied only to the envelope it named, so
`merge(a, a)` can mark more than `a.affected` did; this errs toward "might". It holds IRIs
from skipped graphs, so treat it as untrusted data.

Reports never echo a rejected IRI: a skipped head whose own IRI fails validation is
listed as `urn:pkg:skipped:<n>`, using the next index that no head in the file already
uses, so reported IDs stay unique.
Error messages for unknown statuses and claim references are fixed text.

Work bounds. Graph snapshots are cached within one read or classification only, so
many heads sharing a provenance or pubinfo graph cost one copy of it, and nothing is
cached across reads. Assertion-level fields are read once per (provenance graph,
assertion), emptiness is tested on the cached snapshot, and classification stores
replacements per assertion, so work is linear in envelopes plus links however many
envelopes share an assertion (assertion IDs are content hashes, so a restated fact
always shares one). `replacedBy` lists at most `MAX_REPLACED_BY` (64) replacing IDs,
the smallest in code-unit order (a merge of each replacing group's sorted list that stops
at the limit); belief never depends on the truncated list. Classification reads
`supersedes` and `contradicts` once per (provenance graph, assertion) group, from its
first member, ignoring repeated targets: every parsed or built member carries the same
lists, but a hand-edited value whose members differ is classified by the first. Each
nanopub still gets its own field arrays. The only size cap is
`MAX_CLASSIFIED_NANOPUBLICATIONS` (20,000 heads): the parsers and builders refuse more
before reading any graph and `classifyNanopublications` refuses more, all with
`TooManyNanopublicationsError` (`code: "too-many-nanopublications"`, fixed message
`Too many nanopublications`); match on the class or code, not the message. `mergeNanopublications` has no cap, so a merge
of two parses can exceed it and then be refused by classification and projection.
`ReferenceStore.addQuad` keeps language-tag de-duplication in a constant-time index. Every
n3 add path goes through it except `Store.addAll` between two stores that share an
entity index, which merges indexes directly; do not use that to combine reference stores.

`createNanopubProvenanceReader(value)` returns a provenance lookup with a per-invocation
batch graph cache. Use it when projecting many nanopubs; the uncached
`readNanopubProvenance(value, np)` remains available. Neither caches across reads or
changes graph-scoped evidence semantics.

<!-- AUTHORED-BY Codex GPT-6 -->
Parsing constructs one reference-aware N3 store through fetch-rdf, preserving language
spelling without replaying the document. When tolerant import drops any graph, it
returns a new compact store holding only the retained graphs (N3's term index would
otherwise keep skipped terms); otherwise it returns the parsed store unchanged. Read paths use `readNamedGraph(dataset, name)`: a read-only
snapshot with compact subject and object indexes (an object-only match, such as
finding the records that link to a node, does not scan the graph), retaining the
original graph names. Nested
matches share its quads; `add` and `delete` throw. Take a fresh snapshot after edits.
The parsed store uses N3's insertion hook to keep numeric indexes sparse on V8;
this changes index allocation only, and retains the N3 Store API and reference
language deduplication. No RDF terms, canonicalization or hash inputs change.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
`parseReferenceRdf(body, "text/turtle" | "application/trig", baseIRI?)` exposes the existing
suite parser without requiring nanopub envelopes or applying literal/term validation.
It preserves the parser's reference language-tag spelling. Structured importers can
validate separate records with `validateAssertionTerms(quads)` before passing generated
assertions to `buildNanopublications`; unvalidated parser output must never be stored or
displayed. `validateAssertionTerms` runs exactly canonicalization's per-quad term-safety
and literal-parity checks, linearly. Do not call `canonicalizeAssertion` on untrusted
records to validate them: canonical labelling of many tied blank nodes is
super-polynomial, so a few kilobytes of input can take minutes.
This export adds no parsing, normalization, canonicalization or hashing behavior.

<!-- AUTHORED-BY Claude Opus 5.5 -->
Merging

`mergeNanopublications(a, b)` unions two parsed `Nanopublications` values. Use it
instead of concatenating TriG, which merges unrelated blank nodes that share a label
and lets one input add records to the other's batch graphs: batch graph names derive
from the batch ID alone, so a foreign export that reuses a batch ID could otherwise
rewrite a source's kind or thread ID, or make its provenance ambiguous. The helper:

- keeps only graphs that some nanopub in the result reads; undeclared graphs and
  default-graph data are dropped, so data planted for a guessable future batch ID cannot
  block a later merge;
- keeps one copy of a graph present in both inputs (the first argument's) only when the
  copies are identical. Blank-free graphs compare as quad sets. Otherwise, after a
  linear shape check, at most `MAX_SHARED_GRAPH_BLANK_NODES` (1024) blank nodes are
  labelled by their neighbourhoods for at most `MAX_SHARED_GRAPH_ROUNDS` (32) linear
  passes; every blank node must get a distinct label, and the induced mapping must carry
  every quad onto the other copy. Tied blank nodes (for example many interchangeable
  `[]` objects), long blank chains or more blank nodes are refused. No canonical
  labelling runs, so comparison cost is linear per pass whatever the input;
- refuses a graph that one input's nanopubs read (head, assertion, provenance, pubinfo,
  or a batch source/entity graph, including `pkg:correspondenceBatch` context) when only
  the other input supplies it;
- refuses a private envelope graph (head, provenance or pubinfo) claimed by two
  nanopub IDs, and a dropped duplicate whose blank nodes are referenced elsewhere;
- relabels blank nodes per input and returns nanopubs sorted by ID with `affected` as
  the union of both lists, plus every merged nanopub named by either input's
  `skippedTargets`.

Every refusal throws `Error("Conflicting nanopublication merge")`, with no values.
Splitting one batch across two exports therefore requires identical batch graphs in
both. The result is an ordinary value that serializes and parses atomically.

`buildNanopublications` writes into a compact store and keeps per-claim state small
(assertion quads and provenance written straight into its named graph), so large
batches do not hold an N3 store per claim. Terms, hashes and serialized output are
unchanged.

`ownerOnlyWacAcl(target, owner, aclUrl, inherit?)` builds the same typed authorization
used by NanopubStore: owner Read/Write/Control, plus container defaults when requested.
Serialize it with the existing Writer and persist with conditional headers after ACL
discovery and dedicated-target validation. `validateOwnerOnlyWacAcl(dataset, target,
owner, inherited?)` additionally proves no effective Write/Append/Control rule names
another agent, a public/authenticated class, a group or an origin. Public Read-only
rules are permitted. Inherited checks consider default/defaultForNew rules. Unknown,
shared, malformed and named-graph ACLs fail closed; no external group is fetched.
