<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Claude Opus 4.8 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/model-runtime

> **Experimental, AI-agent-generated.** Lives in `packages/model-runtime` of the
> [`jeswr/solid-sdk`](https://github.com/jeswr/solid-sdk) workspace; the standalone
> `jeswr/model-runtime` repository becomes a read-only build mirror. Design of record:
> [`decisions/0003-domain-model-codegen.md`](../../decisions/0003-domain-model-codegen.md).

> The **one audited generic runtime** for the [`@jeswr/federation-codegen`](https://github.com/jeswr/federation-codegen)
> pipeline. It interprets a JSON **shape-manifest** to parse / validate / read / write RDF over
> [`@rdfjs/wrapper`](https://github.com/rdfjs/wrapper), carrying the full **guard inventory** that the
> six hand-written `@jeswr` data-model packages (`solid-bookmark`, `solid-task-model`, `solid-drawing`,
> `solid-chat-interop`, `solid-memory`, `solid-health-diary`) each duplicated.

**Status:** alpha — P0 of the federation-codegen design (rev 3). `securityCritical`.

## Why this exists

The hand-written data-model packages re-prove the same ~13-idiom guard inventory through multiple
rounds of adversarial review, and diverge (two different http(s)-IRI filters, one Turtle-injection
unsafe). This package **concentrates that discipline into one place audited once**. A generated model
(`model.d.ts` + `model.json` + `model.js`) is a fixed-template shim that inlines a pure-data manifest
and calls `defineModel` here — **generated artifacts contain no executable logic** (the data-not-code
invariant, design §7.1).

## The guard inventory (design §7.3)

Every read validates the original RDF term before projecting a JS value. Writes validate
the spelling they will store. The guard inventory is:

- **http(s)-only, injection-safe LEXICAL IRI filter** (`httpIriOrUndefined` / `isHttpIri`) — canonicalises
  via `URL.href`, then rejects any remaining Turtle IRIREF-forbidden character. Applied to IRI
  fields with `iriScheme: "http-https"` or the HTTPS-only `iriScheme: "https"` on read and write.
  Reads check shape-derived term kind, lexical length, pattern and enum membership before
  normalization. Enum IRIs keep their exact identity on reads and writes: scheme policy
  filters them without rewriting. Other admitted IRIs retain bookmark normalization.
  Canonicalisation retains the imported bookmark contract; unlike `rdf-serialize`, this helper
  rejects surviving forbidden characters rather than escaping the lexical input.
- **`tryRead` fail-closed field drops** — at the root, a malformed optional literal in untrusted
  pod data drops the field. Inside `sh:node`, a present violation makes the child non-conforming. Literal term kind, datatype, and XSD lexical forms are checked;
  malformed values cannot satisfy a required field.
- **Cardinality and enums** — ambiguous singletons drop; sets enforce `minCount`/`maxCount`.
  At the root, a `requiredFailClosed` failure rejects the record; an optional failure drops
  the field. Nested children validate all present values before projection.
  Closed `in` enums filter reads and writes, including live-set additions; invalid writes drop.
  Ontology-derived concept enums add `guards.iriEnum: true`: supplied nonmember values
  throw `TypeError` on build, setters and live-set additions. Reads use the same exact
  membership checks and severity-graded drops; concept types need not be in pod data.
  Even a Warning-graded concept `sh:class` becomes a strict runtime enum: supplied
  nonmember writes throw and reads drop nonmembers, while emitted `sh:in` retains
  `sh:Warning`. Runtime membership enforcement is stricter than that advisory SHACL severity.
  With `iriScheme`, every concept member must satisfy the scheme guard (manifest validation).
  The generated `shapes.ttl` lowers `sh:class` to `sh:in`: validate pod data for these fields
  against it, not against the sector SHACL profile.
- **Singleton / default semantics** — `default`, `materializeDefault`, `defaultNow`, `emptyStringDrop`.
- **Text length** uses Unicode code points. An optional `xsd:string` singleton can have
  `guards.maxLength` alongside `guards.minLength`. A value outside the bounds drops on
  read or write. Assigning such a value clears the field. Defaults and enumeration
  members must fit both bounds.
- **Control-char sanitization** on every untrusted text write (C0/C1 stripped; tab/newline/cr preserved).
- **One serialization boundary**, after alias migration: `serializeTurtle` checks every
  emitted term's kind and position, NamedNode and datatype IRI, Turtle blank-node label,
  BCP 47 language tag, prefix label and namespace immediately before `n3.Writer`.
  It then re-parses the buffered output with `n3.Parser` and verifies the same quad set,
  including lexical literal identity and a known blank-node bijection, in linear time.
  Invalid terms or a failed round trip throw `TypeError` and return no output; invalid prefix
  labels throw `ManifestError`. Public `types.add` also rejects unsafe IRIs before insertion.
- **Fail-closed manifest validation** — unknown keys rejected, hard caps on bytes / field count /
  `sh:in` length / nesting depth, reserved field-name denylist (`__proto__`, prototype members …),
  schema version bound to the runtime major. **No manifest field may ever carry executable, regex-source,
  template, or path-expression content.**

## API

```ts
import { defineModel } from "@jeswr/model-runtime";

const model = defineModel(manifest);            // validates fail-closed, then interprets
const bookmark = model.entities.Bookmark;       // one ModelEntity per manifest entity

bookmark.subject(resourceUrl);                  // conventional subject IRI (e.g. `${url}#it`)
bookmark.build(resourceUrl, data);              // -> n3 Store (writes through the guards)
bookmark.parse(resourceUrl, dataset);           // -> data object | undefined (fail-closed)
await bookmark.serialize(resourceUrl, data);    // -> Turtle
await bookmark.parseDocument(resourceUrl, body, contentType); // via @jeswr/fetch-rdf

new bookmark.Wrapper(subjectIri, store, factory); // direct typed accessor (extends TermWrapper)
```

Multi-subject scans should use an explicit **parse scope** so subjects sharing a class
do not repeat its subclass walk:

```ts
import { createParseScope } from "@jeswr/model-runtime";

const scope = createParseScope(dataset, { maxClassReads: 100_000 });
const records = resourceUrls.map((url) => bookmark.parse(url, dataset, { scope }));
if (scope.exhausted) throw new Error("Document class scan exceeded its budget");
```

`createParseScope(dataset, options?)` memoises membership by RDF class term and required-class
set, sharing one raw `rdf:type` / `rdfs:subClassOf` read budget across flat roots, composite
roots and nested `sh:class` checks. The default is 100,000 reads; `maxClassReads` must be an
integer from 0 to the hard maximum of 1,000,000. Attempting another read beyond the budget
sets read-only `scope.exhausted` to `true`; that check and every later membership check fail
closed, including cached matches. Normal required/optional link grading still applies.
Passing a scope to `parse` with a different dataset throws `TypeError`, even for equal quads.
**Discard the scope after any mutation of the dataset.** It never tracks invalidation;
build, setters, live-set mutations and `mark` never consult scopes. Each new document or
changed dataset needs a new scope. Without `{ scope }`, the existing independent 10,000-read
budget per class check and all parse behavior remain unchanged. `parseDocument` parses a new
dataset internally; scopes apply to `parse(resourceUrl, dataset, options?)` on an existing dataset.
The `ParseScope`, `ParseScopeOptions` and `ParseOptions` types are exported.

`build` preserves the facade's non-validating write contract: missing/invalid required values
are dropped and may leave a typed shell. Call `parse(resourceUrl, builtStore)` and require a defined
result before publishing when MUST validation is needed. `serialize` uses the same build contract.
Supplied invalid concept-enum values are the strict exception: `guards.iriEnum: true`
throws `TypeError` before writing that value. Omitted fields retain the absence contract except for fixed-value fields and Violation
entity invariants, which also enforce staged writes (see below).
Ordered fields also throw when the surviving item count violates their outer `sh:minCount`
or `sh:maxCount`, including omitted fields below their minimum.

`applyScalarGuards(field, value)` and `hasDatasetClass(doc, subject, requiredClasses)`
are also public for runtime schema interpreters. The former drops scalars outside
the reviewed closed guards; it does not validate datatypes. The latter reuses the
bounded, cycle-safe data-graph class walk without exposing migration context. An optional
fourth argument, a caller-owned `ClassWalkBudget` (`{ reads, limit }`), is charged by every walk
that receives it; once `reads` exceeds `limit` those walks return `false` (never throw), so an
interpreter can bound a whole operation's class checks, not just each call.

The manifest schema (`ModelManifest`) and `validateManifest` are exported for the generator and for
tooling. The IRI filters (`httpIriOrUndefined`, `isHttpIri`, `sanitizeText`, `tryRead`) are exported so
consumers migrating off a hand-written package keep the exact filter behaviour. Schema tooling
can use `readLiteral(term)` for strict RDF/JS datatype, lexical and value-space checks.

Decimal and integer reads reject precision loss: the input's canonical decimal spelling
must equal the plain decimal spelling produced after conversion to a JS number (ignoring
redundant signs and zeros). Admission uses the same reader for numeric bounds and enum
members, so `1.0000000000000001` cannot silently become `1`. Integer subtypes also retain
the safe-integer cap. Enum reads compare exact lexical forms and datatypes against the
runtime writer's canonical literals; admission rejects noncanonical enum members that a
value-only manifest cannot preserve (`"01"^^xsd:integer`, for example).

**Opt-in exact decimals.** A literal field with `"decimal": "exact"` (allowed only on
`xsd:decimal` and plain `xsd:integer`, never the bounded or signed integer subtypes) maps
to a `string` holding the exact lexical:
an optional ASCII sign, ASCII digits, and an optional `.` followed by ASCII digits, at most
64 characters (`isExactDecimalLexical`). No significand passes through a JS number, so
`9007199254740993.01` survives and `10.50` keeps its scale byte-for-byte; leading zeros, `+1`
and `-0.0` are preserved as written. `.5`, `5.`, exponents, whitespace, non-ASCII digits
and over-long values drop on read, write and set add under the usual
optional-drop / required-reject policy (build keeps its non-validating drop contract).
A present non-string write (a JS number, bigint, boolean, object) throws `TypeError` on
build, setters and set add and leaves the stored value untouched: a number has already
lost the scale, so it is never silently cleared. `undefined` / `null` still clear.
On `xsd:integer` the grammar has no fraction (`isExactIntegerLexical`): `1.0` drops and an
integer above `Number.MAX_SAFE_INTEGER` keeps every digit, where the number mapping would
drop it. Reads require a Literal typed exactly with the field's datatype (`xsd:decimal` or
`xsd:integer`). Exact fields reject `in`, `hasValue`
(as a property constraint and as an invariant atom), ordered collections, text guards and
non-lexical defaults at manifest validation. `guards.minInclusive` / `maxInclusive` are
allowed when the bound is a safe integer: `exactDecimalWithinBounds` compares the lexical
by value (`compareExactDecimals`: sign, integer digit count, digits; no JS number), and an
out-of-range value or default is dropped / rejected like any other guard failure.
`sortOnRead` on an exact set orders by decimal value, with equal values (`1.0`, `1.00`)
in code-unit order. Without the key,
the number mapping is unchanged. `fieldLiteralMapper(datatype, decimal)` is the single
resolution used by the runtime, manifest validation and the generator's emitted types.
Exact values compare by lexical, not numeric value: in a set, `has("10.5")` and
`delete("10.5")` do not match a stored `"10.50"`, and a parse of `10.5, 10.50` keeps both.

**Closed string patterns.** There are two, `"time-of-day"` (exactly a 24-hour `HH:MM`, see
`isTimeOfDay`) and the ISO 4217 one, and they behave alike. `guards.stringPattern: "upper-alpha-3"` (only on an `xsd:string`
literal) keeps exactly three ASCII uppercase letters (`isUpperAlpha3`), the projection of
`sh:pattern "^[A-Z]{3}$"` (the ISO 4217 alphabetic code shape; list membership is domain
policy). It is checked character by character, never as a regex from manifest text, and the
value is validated raw: write sanitization is skipped so `"US\u0000D"` drops instead of
being repaired to `USD`. Manifest validation therefore rejects `trim`, `dropBlank` and
`sanitizeText` alongside a `stringPattern`, and rejects a `default` or an `in` member that
does not match the pattern (the guard would otherwise drop it silently).

The XSD string family (`normalizedString`, `token`, `language`, `NMTOKEN`, `Name`, `NCName`,
`ID`, `IDREF`, `ENTITY` and their list types) has closed lexical checks on reads and writes.
Whitespace-normalizing types conservatively require normalized spelling; invalid lexical
forms drop without sanitization. Dates translate validated XSD years to ECMAScript syntax
on read, so expanded, negative and zero years round-trip within the JS Date range.

### Date datatypes

| Exact RDF datatype | JS type | Read lexical / write lexical |
|---|---|---|
| `xsd:date` | `Date` | Calendar date; nonzero timezone offsets drop. Writes the UTC calendar date with `Z`. |
| `xsd:dateTime` | `Date` | Timezone optional; zoneless values read as UTC. Writes the UTC instant with `Z`. |
| `xsd:dateTimeStamp` | `Date` | Timezone mandatory (`Z` or an offset within ±14:00). Writes the UTC instant with `Z`. |

`isXsdDateTimeStamp` is exported alongside `isXsdDateTime`. Both check calendar,
time and offset validity, including `24:00:00` end-of-day. DateTimeStamp uses the
dateTime reader's expanded-year conversion and representability limits. Malformed,
zoneless or unrepresentable stamps drop according to field severity; Invalid Date
writes drop. Datatype matching is exact: dateTime and dateTimeStamp literals cannot
satisfy each other's fields. Sets apply the same guards to every member.

## Ordered collections

Ordered item class checks also use the supplied parse scope. The field retains its own
10,000-read cap across links, positions, values and class reads; either budget can fail closed.

The generator accepts `fields.instructions.ordered = { position: "http://schema.org/position",
value: "http://schema.org/text" }` for a property referencing an item NodeShape. Its
manifest projection is:

```json
{
  "name": "instructions",
  "predicate": "http://schema.org/recipeInstructions",
  "kind": "literal",
  "datatype": "http://www.w3.org/2001/XMLSchema#string",
  "collection": "ordered",
  "ordered": {
    "itemClass": "http://schema.org/HowToStep",
    "position": "http://schema.org/position",
    "value": "http://schema.org/text",
    "minPosition": 1,
    "severity": "Violation"
  }
}
```

```ts
const store = recipe.build(resourceUrl, { instructions: ["Boil water", "Add pasta", "Add pasta"] });
const wrapper = new recipe.Wrapper(recipe.subject(resourceUrl), store, DataFactory);
wrapper.instructions = ["New first step", "New second step"];
// Getter: readonly string[] snapshot; assigning replaces. Local array mutation is not persisted.

// The getter returns undefined for an absent AND for a present-but-invalid field, so the
// setter refuses (TypeError) to replace links that fail validation: a snapshot edit such as
// `w.instructions = [...(w.instructions ?? []), "Serve"]` after an untrusted append would
// otherwise delete every valid item. Discard invalid data only explicitly:
resetOrderedField(wrapper, "instructions", ["Serve"]); // values default to [] (clear)
```

| Contract | Behavior |
|---|---|
| Item admission | Same lexical document, safe absolute http(s) NamedNode, distinct from the document and owner subjects; blank/literal/foreign/unsafe links fail. Require the item class through actual data-graph types/subclasses. |
| Position | Exactly one `xsd:integer` term, validated by the existing integer mapper (safe-integer precision cap); apply optional `minPosition`. Numeric ascending order, gaps allowed, duplicate positions invalid even for equal values. Negative integers are allowed without a restricting lower bound. |
| Value | Exactly one term, read/written with the same datatype, enum, IRI scheme, pattern, length, range and text sanitization rules as scalar fields. Duplicate values survive. No new string-size or lexical policy is invented. |
| Failure grading | Any invalid item, duplicate position or outer cardinality failure rejects at Violation severity (even on a present optional field); Warning/Info omit the whole field. `requiredFailClosed` still enforces absence. Strict `sh:node` children retain their all-constraints policy. |
| Bounds | `MAX_ORDERED_ITEMS = 256` per field, plus 10,000 shared raw link/position/value/class reads per ordered read. Existing shared migration budgets also apply. Reads fail closed; oversized/nonarray writes and surviving item counts outside outer `sh:minCount`/`sh:maxCount` throw `TypeError` before mutation, at every severity. Ordered `minCount`/`maxCount` above 256 fail manifest validation. |
| Write identity | `<document>#<resolvedFieldName>-<n>`, where n is a positive decimal integer without leading zeros; occupied unrelated/shared IRIs, and cleaned-up item IRIs that still carry any other triple, are skipped and the item class is asserted. Invalid scalar writes drop members just as other collection writes do; surviving positions are consecutive. |
| Replacement | Clear owner links; remove only matching item class, position and value triples from safe same-document nodes explicitly typed with the item class, matching exactly `#<resolvedFieldName>-<n>` (positive decimal n without leading zeros), distinct from document/owner subjects, and exclusively referenced by that owner/field. Preserve every other node's triples, unrelated predicates/types, and shared/foreign data; preserved triples stay on their old node, whose IRI is not reused for a new member. |
| Accessors/migration | Fresh array snapshots with a replacing setter; `undefined`/empty arrays clear when the minimum permits. When owner links are present but fail validation, every setter assignment (including `undefined`/`[]`) throws `TypeError` before mutation; `resetOrderedField(wrapper, name, values = [])` is the only explicit discard (same array/cap/outer-cardinality checks, the same staged write-constraint validation as the setter, and it stays usable past the 256-link stored cap). Arrays preserve order and multiplicity during migration preservation checks. Composite and generated node views share the same implementation. |

Manifest validation rejects missing/unknown descriptor keys, unsafe or overlapping predicate
IRIs, invalid severity or unwritable position bounds, outer counts above `MAX_ORDERED_ITEMS`, item classes owned as migration aliases,
and scalar defaults, aliases or set policies on ordered fields. The generator's closed item
profile requires exactly position + one value property, each with minCount/maxCount 1.
It emits explicit item-class and IRI node-kind SHACL constraints because targetClass alone
does not constrain a linked item. See federation-codegen's ordered admission table.

## Read-only IRI aliases

A flat entity or composite **node** may declare `aliasTypeIris: string[]`; a flat field
may declare `aliasPredicates: string[]`. Both keys are optional, contain at most four
**distinct, Turtle-safe absolute http(s) IRIs**, and exclude their canonical `typeIris` / `predicate`.
Predicate aliases cannot overlap any field's canonical predicate or another alias anywhere
in the manifest. If a canonical predicate is shared by multiple entities or nodes, none of
those owners may declare aliases for it: RDF co-typing prevents proving their focus sets disjoint.
`rdf:type` and nested link predicates are reserved from flat canonical
fields and all aliases. Type aliases cannot equal any canonical type or another owner's alias.
`nested` structural links reject `aliasPredicates`, even an empty array.
Aliases do not bypass the reserved-name or unknown-key checks.

- Singleton getters and `parse` apply the normal field guards to the canonical predicate
  first, then each alias **in array order**, stopping at the first defined value. `false`,
  `0`, and `""` win over aliases. Each predicate checks distinct raw terms and `maxCount`
  before strict mapping; ambiguity or a cardinality violation drops the field without alias
  fallback (and rejects a required record). Defaults apply only when **all** predicates are absent; invalid present
  values cannot be masked by defaults. Defaults never satisfy `requiredFailClosed` and never
  apply with `maxCount: 0`. Reads do not mutate the dataset.
- Sets read the guarded, deduplicated union (Dates compare by instant). Their mutations
  migrate surviving raw RDF terms to the canonical predicate and remove alias triples. Parse checks
  raw-union `maxCount` (including malformed terms) and guarded raw-term-union `minCount`,
  before deduplicating JS values. Required sets reject every invalid raw member.
- Type checks accept a subject's `rdf:type` reaching any canonical or alias class through
  `rdfs:subClassOf*` in the data graph. Without a parse scope, the cycle-safe walk shares a 10,000 raw-read budget
  across all accepted classes per check and fails closed on exhaustion. `mark()` removes
  explicit alias types, adds canonical types, and preserves subclass and unrelated types.
  Builds and setters write canonical predicates only; every setter, including `undefined`
  or an invalid value, clears all
  alias triples for its field.
- `serialize` and `storeToTurtle` migrate field/type aliases only where their owning shape
  applies. Roots must be recognised by their entity's canonical/alias types or data-graph
  subclasses; composite children must be reached through that entity's bounded, unambiguous
  links and satisfy any explicit link class. Migration determines all focus nodes from the
  original data before changing predicates or types. Unrelated subjects and unreached
  composite nodes retain their predicates and types, including known aliases.
  `storeToTurtle` works in a copy without mutating its input. Singleton migration retains the raw
  term selected by canonical-first reads; sets and live-set mutations retain every guarded
  raw term, including distinct terms with equal JS projections. Migration changes predicates
  without normalizing IRI spellings, literal lexical forms or datatypes, sanitizing retained
  text, or collapsing raw cardinality. Revalidation checks those original terms. Explicit API
  writes still apply JS write guards and sanitization. Prefixes advertising alias namespaces
  are omitted.

Before deleting an alias `rdf:type`, migration materialises each satisfied explicit link
`sh:class` on that subject, preserving proofs that depended on the deleted alias's data-graph
ancestry. It then re-parses every previously recognised entity/node projection (including
recognised but unreached nodes) and every reached child focus. Changed type recognition or
parsed results throw the exported `MigrationError` before any output is emitted. The check
shares a 10,000-read/visit budget across candidate scanning, class walks and re-parsing;
exhaustion also throws `MigrationError`. This includes rejecting cleanup that would repair
invalid required data or expose a previously masked default. The input store stays unchanged.
The same checked migration runs before mutations that can migrate aliases (build, setters, live-set
`add`/`delete`/`clear`, `mark()`), so a no-op write can never silently repair or change a
record through alias cleanup; a failed check throws `MigrationError` and leaves the live dataset untouched.
A write skips the migration copy and audit when its field has no predicate aliases (or
`mark` has no type aliases) and no other owner in any migration-context manifest declares
aliases. This includes wholly alias-free models on large shared datasets. Other owners
are treated conservatively because co-typing and data-graph ancestry can overlap their
focus nodes. The direct write still applies every field guard and text sanitization;
when migration is possible, its audit and shared 10,000-read budget are unchanged. Set
projections are compared by membership, not iteration order. `defineModel(input, {
migrationManifest })` lets a per-node view run those checks against its full owning model;
the primary manifest's checks still run too, so the option can never weaken a write.
Nested links keep their own `minCount`, enforced during strict child validation regardless
of `sh:severity`.

The generator derives aliases exclusively from explicit extra `sh:targetClass` values and
bounded `sh:alternativePath` lists. Vocabulary alignment annotations never grant aliases.

### Write costs and limits

`build` (flat and composite) with the default factory writes into a fresh store that holds
only the canonical terms it has written. Before each field and type write it probes that
partial store for the request's alias predicates (or alias types) on the subject, the
exact condition under which a migration would change anything. Without one, the
migration is a no-op whose audit could only fail on its read budget, so it is skipped:
a large set, many composite nodes or other alias owners in the manifest no longer make a
fresh build throw `MigrationError`. A field whose alias equals a predicate written earlier
in the same build, an unsafe alias in a mutated manifest, and any custom factory keep the
full checked migration. Field guards and the final write-constraint validation always run.

`serialize` and `storeToTurtle` canonicalise the whole store. With the default factory they
first check whether any subject carries an alias predicate or alias type of any owner in
the migration context. Without one, canonicalisation cannot change anything, so the store
is serialised without the whole-store audit: `serialize` of a large set no longer throws
either. One alias term anywhere, an unsafe alias in a mutated manifest, or a custom factory
keep the full audit and its 10,000-read budget. The output is the same as the full path's.

This skip does not cover live edits. A setter, live-set write or `mark()` on an existing
store, including one `build` returned, keeps the migration audit even when the edited
subject has no alias term. A large typed dataset can therefore still make such an edit
throw `MigrationError`; the store is left unchanged.

On a live scalar edit, the runtime checks the current graph on every write. When the
edited subject is the only possible focus and the worst-case audit fits the budget, it
can audit just that subject across all graphs. With a native N3 store and no matching
alias the audit is read-only. Otherwise it works on a private subject copy. Native
N3 singleton setters then replace the old terms directly, avoiding an intermediate
write of the migrated value. A second typed subject, an unrelated class on the
focus, or any subclass edge brings back the general audit. Large typed datasets
can still exhaust the 10,000-read limit even if
the requested alias is absent. Serialisation and staged constraint checks keep their
private snapshots.

The workspace [write benchmark](./bench/README.md) measures actual document builds,
calendar setters and listening writes, with separate counters and timing runs.

## Composite (document-projection) entities

A `kind: "composite"` entity models ONE flat object projected across SEVERAL connected RDF nodes of
one document — the shape the hand-written multi-node models (e.g. `@jeswr/solid-listening`'s
`ScrobbleData`, five nodes: a `media:PlaybackEvent #it` → a `media:Track #track` → `#artist`/`#album`,
plus a `time:Instant #playedAt`) carry. A composite is a **tree** of nodes: a `root` plus one sub-node
per `nested` link field. Each node has its own `rdf:type`(s), document `fragment`, and flat field set;
field names are **globally unique** across the composite (the projection is one object).

```jsonc
{
  "name": "Scrobble", "kind": "composite", "root": "event",
  "nodes": [
    { "name": "event", "typeIris": ["…#PlaybackEvent"], "fragment": "it", "fields": [
      { "name": "msPlayed", "predicate": "…#msPlayed", "kind": "literal", "datatype": "xsd:integer" },
      { "name": "playedWork", "predicate": "…#playedWork", "kind": "nested", "node": "track",
        "guards": { "requiredFailClosed": true } }        // a Violation-graded cross-node MUST
    ]},
    { "name": "track", "typeIris": ["…#Track"], "fragment": "track", "fields": [
      { "name": "trackTitle", "predicate": "dct:title", "kind": "literal", "datatype": "xsd:string",
        "guards": { "requiredFailClosed": true, "nonBlank": true } } ]}
  ]
}
```

- **`build`** writes every node at `${resourceUrl}#${fragment}` and links them (an optional sub-node
  is materialised only when its subtree carries data — no bare typed shells).
- **`parse`** GRAPH-WALKS from the root: it follows the ACTUAL link triple (never assumes the fragment
  — an untrusted document may link anywhere), requiring an absolute http(s) NamedNode without
  IRIREF-forbidden characters and bounding the candidate scan. It follows the exact linked term
  without URL canonicalisation. The root must have a data-graph type reaching one of its
  canonical or alias classes. A child validated through `sh:node` must satisfy its shape's
  property constraints; it need not carry the shape's target type. `sh:targetClass` selects
  focus nodes and does not add a child constraint. Inside a child, every present raw value
  must satisfy its property constraints, even for optional fields and optional deeper links.
  Absence is allowed when the property's minimum permits it. Nested conformance counts the
  raw path union before canonical-first projection; root reads retain their documented alias
  selection and drop-invalid-optional policy. Link-resolution
  enforces any retained `hasClass` (`sh:class`): the linked subject must have that type,
  or a type reaching it through `rdfs:subClassOf*` in the **data graph**. Build-time ontology
  ancestry never proves data membership. Traversal is cycle-safe and capped at 10,000 raw
  type/subclass reads per link; exceeding the cap fails the link closed. Builds explicitly
  assert the link's class on a materialised child so their data needs no ontology inference.
  Link-resolution failure — an absent or non-conforming target, an AMBIGUOUS link (>1 distinct target), an unsafe IRI, or an
  over-budget fan-out — at a root link is graded by that link: `requiredFailClosed` rejects the
  whole composite, while an optional link drops its subtree. Inside a child, a present failed
  link makes that child non-conforming; the failure propagates to its incoming link. Field
  names are globally unique, so conforming sub-nodes merge into one flat object.

The composite manifest enforces a tree: one root, exactly one incoming link per non-root
node, and no unreachable nodes or cycles. A `nested` field carries no scalar data-shape
keys and only the `requiredFailClosed` guard. It may retain a safe absolute `hasClass` IRI,
but cannot require a type alias owned anywhere in the manifest, because migration can delete
that assertion. `classOnly: true` represents `sh:class` without `sh:node`, requires `hasClass`,
and must project a node whose sole canonical target class equals `hasClass` exactly. Links
combining `sh:class` and `sh:node` retain their ontology compatibility check in the generator.
Composite documents are http(s)-scoped, matching the suite IRI discipline.

## Install

Workspace consumers depend on `workspace:*`. External consumers keep using
`github:jeswr/model-runtime#<sha>` pins, served by the mirror (`scripts/mirror-publish.mjs`).
`dist/` is built fresh in the workspace and never committed here.

## Development

```bash
pnpm turbo run lint build typecheck test --filter=@jeswr/model-runtime
```

## Licence

MIT © Jesse Wright


## Fixed values and entity invariants

A scalar field may carry `hasValue: { term, severity }`, where `term` is
`{ kind: "iri", value }` or `{ kind: "literal", value, datatype }`. Literals retain
canonical lexical spelling and their exact datatype. Reads compare the selected,
guarded RDF term, so `"1"^^xsd:boolean` does not satisfy a `true` constant. Missing,
ambiguous or different values reject at Violation grade; Warning/Info omit the field,
following the existing advisory policy. Defaults cannot supply a fixed value.
Builds and setters require the exact term at every severity and throw `TypeError`
before changing a live dataset.

An entity or composite node may carry `invariants`, each with its source `shape` IRI,
`severity`, optional `message`, and a data-only `expression`. Operators are `hasValue`
(`path`, `term`), `not` (`expression`), `and`/`or` (`expressions`), and `qualified`
(`path`, `targetClass`, `minCount`, `expression`). Paths identify one field on the current
entity, and that field may not carry read aliases. A qualified expression changes context to
its linked entity; its path is a composite link or an IRI set, and `targetClass` names the
entity whose fields the inner paths use.

Rules between fields use three more operators:

- `xone` (`expressions`, two or more): exactly one holds.
- `values` (`path`, `where`, `every`, `min`, `max`): how many values a field has. `where` counts only
  those that are one of some `terms`, equal to one of some `numbers`, or of a `datatype`, `hasClass`
  or `nodeKind`; `every: true` asks it of all of them.
- `compare` (`path`, `relation`, `other`): `lessThan` and `lessThanOrEquals` hold between every value
  of one field and every value of the other, and fail when two values have no order. `equals` and
  `disjoint` compare the two sets of RDF terms. A field without values never breaks an order.

They can't read ordered fields. A broken invariant's `TypeError` has `cause: { shape, message }`.
Setters check one change at a time: to move a start and an end past each other, build the record
afresh or keep the rule true in between.

A field of kind `either` holds a link or text, as `{ iri: string }` or `{ text: string }`. It takes the
guards `iriScheme`, `iriPattern`, `nonBlank` and `minLength`, each for the kind of value it is about.
Sets compare these values by what they say. Text means `xsd:string`: a number, or text in a language,
is dropped like any other value that doesn't fit.

Atoms are evaluated with SHACL semantics over the RAW data graph, not over parsed values.
`hasValue` holds iff the exact term is among the focus node's raw objects of the path
predicate; nothing is dropped by maxCount, datatype, guards or ambiguity. `qualified` counts
the distinct raw objects of the path (IRIs of any scheme, blank nodes, literals) on whose own
raw data the inner expression holds; the linked node need not be typed or pass its own
reader, and its own invariants do not decide whether it counts. Why: invariants are mostly
negated safety rules (`not (risk = absent and a present risk marker)`). Evaluated over
validated values, a value the reader drops would make an atom false and the negation true,
so the rule would fail open. Raw evaluation makes the runtime agree with an external SHACL
validator of the emitted shapes.ttl and fail closed. Read defaults never invent RDF presence.

A false Violation invariant rejects a parse. Warning/Info invariants are advisory: the
runtime has no diagnostic callback, so it does not evaluate them (they can neither reject
an entity nor exhaust a budget, on reads or writes); their messages remain in the manifest
and SHACL.

In a composite, a child's Violation invariants and Violation-graded fixed values bind its
parent however the link is graded; its other constraints do not (see below).
Whenever the link has a raw object, the containing parse rejects if any value node of the
link fails a Violation invariant of the child node, or lacks the exact term of a
Violation-graded fixed value among the raw objects of that field's predicate (or a read alias).
This applies recursively through nested descendants. An `sh:node` link checks every value
node: any IRI scheme, blank nodes, literals, and values an ambiguous link would drop. A
class-only (`sh:class`) link checks only the value nodes that are instances of the link
class or the child's type IRIs, since only those are SHACL focuses of the child. Behind an
optional link, every other child failure still drops the child, as before. This covers
malformed or ambiguous values, a missing required field, advisory constraints, and a
present fixed value made ambiguous by a second value, and a child failing `sh:in`, a datatype
or a cardinality constraint, even though an external SHACL validator rejects the parent for
those. Advisory invariants stay unevaluated even behind `sh:node`, where real SHACL reports
a failing nested Warning as a Violation of the parent. Whether optional links should keep
dropping such children is an open maintainer decision (tracker, needs:jesse). A required
link still rejects on any child failure. Why: an optional link must not hide a child that an external SHACL validator
of the emitted shapes.ttl rejects; the probe is a child carrying
`not(hasValue(flag, true))` whose data says `flag true`.

Invariants see only the parsed dataset. A qualified atom whose linked node lives in another
document (for example a `self`-subject entity stored in its own resource) sees no triples for
it, so the atom is false and a negated rule passes vacuously, exactly as SHACL over that
single graph would. When a rule spans resources, merge the linked documents into the dataset
before parsing.

Writes are validated in a model whose manifest (or a `checkAlso` manifest) has a Violation
invariant or a fixed value at any severity; advisory invariants alone keep the ordinary
write path. Every build validates its completed state. Setters (including ordered-field
setters), field/type live-set add/delete/clear, and `mark()` stage the write in a copy
(with the same alias migration a write runs without invariants; type-set writes migrate
nothing, as before), validate it, then apply the delta; failure leaves the dataset
unchanged. Validation covers only focuses the write can affect, so an invalid unrelated
sibling never blocks a write: the written node under the writing shape, and every named
node the write changes (including the item nodes an ordered write rewrites) under every
shape it is a focus of (typed, or reached from a typed composite root); the `sh:node`
descendants of those focuses; and owners whose qualified invariants reach a written node,
found by a bounded reverse lookup along each qualified path chain.
Each must keep its fixed values and Violation invariants. Chained set mutations and
`forEach` callbacks retain the checks; generated node lenses use the full owning model.

Closed validation caps logical depth at four, atoms at sixteen per source shape, and
qualified minima at positive integers up to sixteen. Qualified context changes do not
add a logical nesting level; their inner logical operators do. Evaluation reads each
(node, predicate) once and evaluates each (node, sub-expression) once, so work is linear in
the linked nodes reached. One parse (or one write's validation) may read 10,000 raw quads
for invariants and take 100,000 expression steps. On reads, only entities with Violation
invariants, and composite nodes whose nested children carry Violation invariants or fixed
values, consume this budget. On writes in a validated model, finding the affected nodes
(the written nodes, nested nodes and reverse-linked owners) also draws on it, so a write
to a node with many incoming links can throw the budget error even when that node has no
invariants of its own. Exhaustion rejects the read, including under negation; writes throw
before mutation. Alias-migration audits compare field projections only and keep their own
budget. Ordinary models without these constraints retain their existing build contract.
Generated TypeScript keeps the base scalar/enum type rather
than narrowing a fixed value; runtime checks remain authoritative.
