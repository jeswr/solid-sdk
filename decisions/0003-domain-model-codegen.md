<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->

# 0003 Domain-model code generation in the workspace

Status: accepted for implementation (1 Nov 2026). Beads: sst-ild.4 (codegen rev-3), sst-ild.7
(generate domain models from the federation), sst-ild.9 (shared wrapper write idiom).

## Sources

Jesse signed off codegen rev-3 on 6 Jul 2026 (gist `4a6d6489…`) and the course-correct plan on
7 Jul (gist `2d385272…`). Cloud sessions cannot read gists, so the record used here is the code
and READMEs those designs produced: `jeswr/model-runtime` (`569c94e`) and
`jeswr/federation-codegen` (`800dcfa`). Both repos implement P0, phase G (G1 to G4) and the
phase M composite kind, and pass solid-bookmark's 42-test suite verbatim through a facade.

## Decisions

1. **Import both repos with full history** as `packages/model-runtime` and
   `packages/federation-codegen`. Both are `securityCritical`: the runtime interprets every
   generated model, and a generator bug can drop a MUST from a manifest. The standalone repos
   become read-only mirrors.
2. **Retire the October proof of concept** in `tools/federation-codegen` (Codex, review-only,
   NO-GO). It reused the package name, generated plain wrapper classes with no runtime guards,
   and was written without rev-3 in view. Its five go/no-go criteria are already met or tracked:

   | PoC criterion | rev-3 answer |
   |---|---|
   | Explicit policy format with provenance | `codegen.config.json`; fidelity traces every non-shape guard to it |
   | Fail-closed handling of MUSTs and untrusted reads | runtime guard stack; G1 severity-aware `requiredFailClosed` |
   | Compatibility with existing IRIs and APIs | per-package facade plus the oracle method; legacy-IRI reads are gap G5 below |
   | Coverage of SHACL constructs used by every sector | admission rejects unsupported input; per-sector ratchet before each flip |
   | Security review per generated package | the runtime is reviewed once; each flip PR reviews its facade |

   `docs/design/federation-codegen-audit.md` stays: it lists the hand-written policy each
   facade must keep.
3. **Layering (ADR-001 D1).** `model-runtime` sits with the data models above the plumbing
   layer and depends only on `@jeswr/fetch-rdf`, `@rdfjs/wrapper` and `n3`. Apps consume
   generated models through their model package, never the generator. `federation-codegen` is
   build-time only: model packages take it as a devDependency. No LDO.
4. **Oracle method for every flip.** Freeze the hand-written package's tests as the oracle,
   generate the core from the package's ontology and SHACL, add a facade of at most 150 lines
   that keeps the public export surface, run the oracle verbatim at 100%, then flip the package.
   Consumers see no API change.
5. **sst-ild.9 home.** The duplicated `objectTerms` / `addIri` / `addLiteral` helpers (solid-a2a,
   solid-odrl, solid-vc, solid-agent-card, federation-client, federation-registry) move to a
   new `@jeswr/rdf-serialize/wrapper` subpath. Every consumer already depends on
   rdf-serialize, and `escapeIri` (the write chokepoint those helpers call) lives there.

## Reviewed date datatype mappings

The runtime's immutable `VALIDATED_DATATYPES` inventory controls generator admission;
its mapper controls the emitted TypeScript type. Normalized SHACL and the manifest
retain the exact declared datatype.

| `sh:datatype` | JS / TypeScript surface | Read / write policy |
|---|---|---|
| `xsd:date` | `Date` | Calendar date; nonzero timezone offsets drop. Writes UTC calendar date with `Z`. |
| `xsd:dateTime` | `Date` | Optional timezone; zoneless reads mean UTC. Writes UTC instant with `Z`. |
| `xsd:dateTimeStamp` | `Date` | Mandatory `Z` or offset within ±14:00. Shares dateTime's expanded-year conversion, representability drops and UTC `Z` writer. |

DateTimeStamp support admits health profiles using OWL-Time `time:inXSDDateTimeStamp`
without a bypass or hand-written accessor. Exported `isXsdDateTimeStamp` checks the
dateTime lexical and requires its timezone. Exact literal datatype identity applies
in both directions between dateTime and dateTimeStamp. Malformed, zoneless and
unrepresentable stamps drop per field severity; Invalid Date writes drop. Sets use
the same guards and emit `Date[]` data / `Set<Date>` accessors. This extension admits
no other new datatype. Bookmark, listening and scheduling artifacts must regenerate
byte-identically.

## Admission coverage (generator lanes A and B: sst-ild.4.3.1–4)

| Input construct | Admission and runtime projection |
|---|---|
| `sh:class C` with direct named ontology individuals, C unprojected | Closed sorted IRI enum (`in` plus `guards.iriEnum: true`); intersect explicit `sh:in`; literal-union TypeScript type. Emitted SHACL lowers the class to `sh:in`. Invalid supplied writes throw existing `TypeError`; reads retain severity-graded drops. A Warning-graded concept class still becomes a strict runtime enum (nonmember writes throw, reads drop), while emitted `sh:in` retains `sh:Warning`: runtime membership enforcement is stricter than the advisory SHACL severity. Blank individuals and inferred subclasses are excluded. |
| `sh:class C` with zero named individuals, a projected C, an explicit `sh:node`, or a configured composite link | Existing class/link rules; never invent an enum or bypass class conformance. Only used concept classes are exempt from NodeShape coverage; labels and definitions still apply. |
| Several NodeShapes targeting the same canonical class and alias set | One entity under the class config; shape-IRI order; merge property constraints, retaining source severity and messages. Compatible same-path bounds/enums intersect; differing datatype/class/nodeKind/node/name/pattern or alternative paths, impossible counts/bounds, and empty enum intersections reject with both shapes named. Presence is fail-closed when a source has Violation-grade `minCount >= 1`. |
| Duplicate property paths inside one NodeShape, mismatched alias focus sets across merged shapes, or anonymous property shapes reused across classes | Rejected; no overwrite, widening of legacy focus sets or cross-class skolem identity reuse. Shared anonymous properties within one class group keep one identity. |
| Competing flat entity configs, or flat/composite claims to the same class | Rejected rather than selecting the first config. Existing composite ownership/tree checks still apply. |
| Scalar property `sh:hasValue` | One compatible exact IRI/canonical literal term; scalar/enum fields only. Retain strongest source severity across merged constraints; conflicting values reject. Parse grades absence/mismatch like missing required data. Build/setters throw before mutation. TypeScript retains the base scalar/enum type. Defaults, collections and nested links reject. |
| Node-level `sh:not`, `sh:and`, `sh:or` | Closed trees over field `sh:hasValue` and qualified-minimum atoms. Nonempty well-formed lists; no shared/cyclic expression nodes or nested annotations. Logical depth ≤4; ≤16 atoms per source NodeShape. Retain each merged source IRI, severity and message; deterministic JSON and exact fidelity checks. Violation rejects parse (a composite child's Violation invariant or fixed value also rejects the containing parse whenever the link is present, optional or not) and staged writes; Warning/Info are advisory and not evaluated at runtime, and alone do not stage writes. |
| `sh:qualifiedMinCount` + `sh:qualifiedValueShape` in invariant trees | Positive `xsd:integer` ≤16 on composite links or class-linked IRI collections. Inner paths belong to the linked entity. Atoms use SHACL semantics over the RAW data graph: `hasValue` checks the raw path objects (no maxCount/datatype/guard dropping); qualified atoms count every distinct raw linked object (any IRI scheme, blank nodes) whose own raw data satisfies the inner expression, without requiring it to parse or be typed — so negated safety rules fail closed like an external SHACL validator. Qualified context switches add no logical depth; inner logical operators do. Memoised, linear evaluation within a 10,000-read/100,000-step budget; exhaustion fails a Violation closed. Writes validate the staged affected focuses (the written node, its `sh:node` descendants, and owners found by reverse lookup along qualified chains), so unrelated invalid siblings never block a write. |
| Other logical/qualified forms | Still rejected (`sh:xone`, qualified maxima and counts of one kind of value are accepted since; see [Supported constructs](#supported-constructs)): qualified disjointness, `sh:node` in logical lists, complex expression paths, unknown predicates and out-of-bound nesting/counts. Full diet CLI admission now passes its consent/genetic constructs; independent Meal.hasItem collection projection and eight vocabulary domain/range gaps still block the full profile. |
| Ordered config `fields.<name>.ordered: { position: <IRI>, value: <IRI> }` | Exact distinct safe predicate keys; matching direct `sh:node` to one named, single-target item NodeShape. Item shapes are owned by ordered fields, never also flat/composite entity configs. No item aliases/merged shapes, extra properties, scalar link guards or unrepresented constraints. |
| Ordered item position | Exactly `xsd:integer`, `minCount 1`, `maxCount 1`; optional safe-integer `minInclusive <= 1` (build starts at 1). Other position constraints reject. |
| Ordered item value | Exactly one value (`minCount 1`, `maxCount 1`), a previously validated literal datatype or explicit `sh:IRI` with existing scalar guards. Every item constraint is fidelity checked. Defaults and set-only config policies reject. Data/accessor type is `readonly T[]` with a replacing setter, including composite node lenses. |
| Ordered runtime | Numeric sorting; duplicate values/gaps preserved; duplicate positions or any invalid item reject at outer Violation grade, Warning/Info drop the whole field. Safe same-document http(s) NamedNodes distinct from document/owner subjects only; blank nodes reject consistently with composite traversal. Require data-graph item-class membership. Cap 256 items and 10,000 shared raw reads per ordered field; migration's existing aggregate cap still applies. |
| Ordered RDF writes and normalized SHACL | Mint `<document>#<resolvedFieldName>-<n>` (positive decimal n without leading zeros), skipping occupied unrelated/shared IRIs; positions 1..n and item types. Replacing clears links and only the field's item-class/position/value triples on safe same-document nodes explicitly typed with the item class, matching that exact minted fragment pattern, distinct from document/owner subjects, and exclusively referenced by that owner/field. Preserve other nodes and unrelated/shared/foreign data. Setters/build throw before mutation on surviving counts outside outer minCount/maxCount at every severity. Generation rejects composite node fragments matching any ordered field's resolved item-fragment pattern on that entity. Normalized SHACL adds explicit item `sh:class` and `sh:nodeKind sh:IRI`: targetClass alone does not constrain `sh:node` values. Negative positions follow the optional lower bound; position uniqueness and caps are runtime policies. |

All original shape triples remain visible to admission. Existing single-shape models and
ordinary `sh:in` write behavior retain their generated bytes and runtime contract.

## Phase map

| Phase | State | Workspace target | Bead |
|---|---|---|---|
| P0 mapping, admission, generator, bookmarks pilot | done in standalone; imported here | `packages/federation-codegen`, `packages/model-runtime` | sst-ild.4.1 |
| G1 to G4 generator readiness | done; imported | same | (in .4.1) |
| G5 legacy-IRI read aliases: read old and canonical IRIs, canonical first, write canonical only | implemented; merged in #213 | derived from SHACL multiple `sh:targetClass` and `sh:alternativePath`; canonical member is the ontology-declared one | sst-ild.4.2 |
| B bookmarks reference migration | done (#232) | `packages/solid-bookmark` flips to generated core plus facade | sst-ild.7.1 |
| Bookmarks sector ratchet: package profile (`book:`, `schema:keywords`, timestamps) versus `sectors/bookmarks` | needs Jesse (normative vocabulary) | `packages/solid-federation-vocab` | sst-ild.7.2 |
| P1 workspace codegen task plus a second migration (`solid-health-diary`, the closest sector match) | guard in #263; health-diary blocked on generator gaps (sst-ild.4.3.1 to .4) | turbo `codegen` check, `packages/solid-health-diary` | sst-ild.4.3 |
| M media: import `jeswr/solid-listening`, generate `ScrobbleData` composite, flip | imported; already flipped in July, regenerated with the hardened generator | `packages/solid-listening` | sst-ild.7.3 |
| Media `hadParticipant` MUST relaxation | already done: `sectors/media/media.shacl.ttl` grades it `sh:Warning` | media sector | sst-ild.7.4 (closed) |
| S scheduling: import `jeswr/solid-scheduling`, ratchet sector, generate, flip | implemented: generated Task + RecurrenceRule composite and Calendar behind facades; sector ratchet still open (normative) | `packages/solid-scheduling` | sst-ild.7.5 |
| R generate-not-handwrite charter rule; re-brief contacts, recipe, collectibles | rule in AGENTS.md; re-briefs via the orchestrator | `AGENTS.md`, lane briefs | sst-ild.7.6 |
| W2 Sheets: extract Suite workbook and column descriptor models into a generated shared package | implemented: four flat generated entities composed by layout/order facades; Suite imports the package | `packages/solid-sheets`, `apps/suite` | sst-ild.7 |
| W2 Suite Money extraction | implemented: generated finance field core plus exact-decimal/blank-node/date compatibility views; Suite consumes the shared package | `packages/solid-money`, `apps/suite` | sst-ild.7 |
| P2 form runtime and generated RDFa forms (unify `solid-components`) | runtime implemented; component adoption later | `packages/shacl-forms`: browser SHACL interpreter sharing model-runtime guards; direct paths, four-level nesting, no maxLength | sst-ild.4.4 |
| W2 Docs shared app domain model | generated document/revision/comment/version fields plus compatibility facades; Suite consumes the shared package | `packages/solid-docs` | sst-ild.7 |
| Suite Calendar: move calendar documents and event fields onto `@jeswr/solid-scheduling` | first slice implemented: generated `CalendarDocument` and `CalendarEvent` (scalar fields, type recognition) on the app's `jsched:`/schema.org IRIs; event dates, summary, inCalendar, recurrence and reminders stay in the app (generator gaps: `sh:or` date/dateTime, blank-node children, cross-owner alias overlap) | `packages/solid-scheduling`, `apps/suite` | sst-q6hu |
| P3 bounded N3 mapping layer for cross-vocabulary migration | later | federation-codegen | sst-ild.4.5 |
| P4 ESM generation service | later | app or tool | sst-ild.4.6 |
| P5 fleet migration (drawing, chat-interop; task-model split; memory needs a sector) | drawing implemented: generated nine-field Scene plus facade; original 90-test oracle unchanged. pod-type-index implemented: generated TypeRegistration, TypeIndex and Profile entities; facade enumerates sibling subjects and retains blank-node/policy support. chat-interop implemented: generated AS2 Message + Conversation with compatibility/lexical-IRI/task facades. Remaining models later | `packages/solid-drawing`, `packages/pod-type-index`, `packages/solid-chat-interop`, remaining model packages | sst-ild.4.7 |
| Task-model split: generate wf:Task only | implemented: generated Task core with public wrapper/facade; tracker and contacts remain hand-written; qualified type-state, dual-description writes and first-valid lexical IRI reads stay facade policy | `packages/solid-task-model` | sst-ild.4.7 |
| W2 mail shared model | generated Message, Thread, Folder and Attachment wrappers plus mailbox facade; Suite Mail and Pod Mail consume the shared package | `packages/solid-mail` | sst-ild.7 / sst-ild.4.7 |
| W2 photos shared model | generated Photograph/ImageObject, GeoPoint, ImageGallery/ListItem and PROV trash fields in `packages/solid-photos`; Suite app consumes it, with package-local blank-node/repeated-child/numeric-union views | `packages/solid-photos`, `apps/suite` | sst-ild.7 |
| ild.9 `@jeswr/rdf-serialize/wrapper` helpers and consumer rewire | open | `packages/rdf-serialize` plus six consumers | sst-ild.9 |

G5 deliberately preserves canonical-first singleton migration reads. With
`sh:alternativePath`, SHACL counts the union for `maxCount`, whereas the runtime checks
each predicate separately and selects the guarded canonical value before aliases. Stale
conflicting legacy triples can therefore parse even when the emitted SHACL rejects the
union's `maxCount`. The reviewed solid-bookmark oracle is binding here (round-6 M1 declined).
Writes are canonical-only and clear aliases, so the runtime never produces such data.

Write-time alias migration keeps its shared 10,000-read preservation audit whenever
cleanup is possible. A setter/build field with no predicate aliases, or `mark` with no
type aliases, skips that audit only if no other owner in any migration-context manifest
declares aliases. Other owners remain conservative because co-typing and data-graph
subclasses can overlap their focus nodes. Alias-free edits therefore do not scan unrelated
subjects; explicit writes retain all guards and sanitization.

Multi-subject readers should pass an explicit runtime `createParseScope(dataset)` to
`entity.parse(url, dataset, { scope })`. One scope memoises class membership and shares a
100,000-read type/subclass budget (configurable 0–1,000,000) across roots and nested class
checks. Exhaustion is observable and sticky, with all subsequent class checks failing
closed. Scopes are bound to one unchanged dataset and must be discarded after mutation;
write paths never consult them. Parses without a scope keep independent 10,000-read checks.
The generator emits the optional `ParseOptions` parameter on every entity parse signature.

Two follow-ups are recorded rather than decided here: `model-runtime` serialises with
`n3.Writer` directly instead of through `@jeswr/rdf-serialize`, and it carries its own http(s)
IRI filter alongside rdf-serialize's `safeHttpIri`. Both are second occurrences and should
converge on rdf-serialize (sst-ild.4.8) once the bookmark flip proves behaviour is identical.

## Supported constructs

Admission is closed; this table records constructs added after the import. The package
READMEs hold the full inventory.

| Construct | Projection | Bounds |
|---|---|---|
| `sh:pattern "^[A-Z]{3}$"` on an `xsd:string` literal (ISO 4217 code shape) | shape-derived `guards.stringPattern: "upper-alpha-3"`: exactly three ASCII `A`-`Z` | Exact pattern text only; any pattern not in this table, datatype, IRI field or `sh:flags` stays rejected. No regex is compiled from shape text. |
| `sh:pattern` on an `xsd:string` literal for a 24-hour `HH:MM`: `^([01][0-9]\|2[0-3]):[0-5][0-9]$`, or the same with a group around it as Concord writes it | `guards.stringPattern: "time-of-day"` | As above: these two texts only. First user: solid-health `Schedule.time`. |
| `xsd:decimal` with config `"decimal": "exact"` (opt-in, per field) | manifest `decimal: "exact"`; TS `string` holding the exact lexical, scale preserved | Closed grammar `[+-]?[0-9]+(\.[0-9]+)?`, at most 64 characters. Not available on integer subtypes or with `sh:in`/numeric bounds. Unconfigured decimals keep the JS number mapping and byte-identical output. |
| Plain `xsd:integer` with config `"decimal": "exact"` (opt-in, per field; sst-342a) | same manifest key; TS `string` holding the exact integer lexical, every digit kept | Closed grammar `[+-]?[0-9]+`, at most 64 characters. Bounded and signed integer subtypes stay rejected; safe-integer bounds compare by exact value. First user: solid-listening `Listen.msPlayed`. |
| Property shape with only `sh:lessThan`, `sh:lessThanOrEquals`, `sh:equals` or `sh:disjoint` | invariant `compare` | One comparison to a shape, between two different direct fields of the entity. Order needs two number, two `xsd:date` or two dateTime fields. `sh:equals` and `sh:disjoint` need two links or two literals of one datatype. |
| `sh:qualifiedValueShape` with `sh:class`, `sh:datatype` or `sh:nodeKind`, and `sh:qualifiedMinCount`/`sh:qualifiedMaxCount` | invariant `values` with `where` | Counts up to 1000. Disjoint qualified shapes stay refused. |
| `sh:xone` on a node shape, and in expressions | invariant `xone` | At least two members. One in a shape that says more, such as `sh:closed`, stays refused. |
| `sh:minCount`/`sh:maxCount` in expressions, with `sh:in`, a kind of value, or numbers written as equal `sh:minInclusive` and `sh:maxInclusive`; `sh:property` for "all of these" | invariant `values`, `and` | At most 128 of these to a shape. A number matches by value and any other term exactly. |
| `sh:or ( [ sh:nodeKind sh:IRI ] [ sh:datatype xsd:string ] )` on a property | manifest `kind: "either"`; TS `{ iri: string } \| { text: string }` | The link may have the reviewed http(s) pattern; the text may have `\S` or `sh:minLength`. No other alternatives, and never nested. |
| `sh:in` of IRIs on a property whose ontology gives no range | closed set of IRIs, as before | The list stands in for the domain and range that admission otherwise asks for, as do the alternatives of a link-or-text property. |

## Rules between fields (Concord 0.71 and 0.72)

**A broken rule refuses the record.** These rules are invariants, like node-level `sh:not`,
`sh:and` and `sh:or`. A broken Violation makes parse return undefined, and makes build and setters
throw a `TypeError` before they change anything. No field is dropped to make a rule hold, because
the runtime can't know which of the two values is wrong. The error's text names the shape, as
before. Its `cause` is `{ shape, message }`, with the message from Concord.

**Advice never refuses anything.** A Warning or Info rule goes into the manifest and the emitted
shapes, and the runtime does not evaluate it. Where a property has both a must and advice, only the
must reaches the generator. `@jeswr/concord-models` names the advice in the first lines of
`codegen/shapes.ttl`, and the copied release still has it.

**Rules read raw data, as SHACL does.** A value that the reader would drop still counts. If two
values have no order, a rule about their order fails: a date and a dateTime, a time with a zone and
a close one without, NaN, or a malformed value. `sh:equals` and `sh:disjoint` compare RDF terms, so
`1.0` and `1.00` differ.

**A rule can't be about a property with older addresses.** It would read only the current address,
and data that uses an older one would escape it. The tool and the generator refuse this.

**Changes through accessors are checked one at a time.** To move a start and an end together, build
the record afresh, or change them in an order that keeps the rule true in between.

**A link or text is a tagged union.** With a bare string, an app could not tell the text
"https://example.org" from a link, and would write one as the other. A value of neither kind is
dropped as in any other field. The class of the link is not checked, so a property that names one
has to be bound as `"separate": true` in `concord.json`.

**Counting a class whose things are in other files.** With `"separate": true` their types can't be
seen. "At least" then counts links, and "at most" is refused.
