<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 4.8 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->

# @jeswr/federation-codegen

> **Experimental, AI-agent-generated.** Lives in `packages/federation-codegen` of the
> [`jeswr/solid-sdk`](https://github.com/jeswr/solid-sdk) workspace; the standalone
> `jeswr/federation-codegen` repository becomes a read-only build mirror. Design of record:
> [`decisions/0003-domain-model-codegen.md`](../../decisions/0003-domain-model-codegen.md).

> Ontology-driven data-model codegen for the Solid app suite (design rev-3 **P0**). It
> deterministically compiles a **sector ontology (OWL/RDFS)** + its **SHACL profile** + a per-domain
> **codegen config** into a typed data model whose behaviour lives entirely in the audited
> [`@jeswr/model-runtime`](https://github.com/jeswr/model-runtime).

**Status:** alpha — P0. Generated artifacts carry **no model-specific executable logic** — all
behaviour is in the runtime, audited once (the `model.js` shim is a fixed template whose bytes vary
only in the inlined JSON).

## What it generates

For the configured entities in a domain's SHACL profile (grouping NodeShapes by target class):

| Artifact | What it is |
|---|---|
| `model.d.ts` | Types only — precise `Data` / `Wrapper` / `Entity` interfaces. Zero runtime code. |
| `model.json` | The compiled shape-manifest — a **fidelity-asserted verified projection of `shapes.ttl`**, never a bespoke schema (§7.2). |
| `model.js` | A **fixed-template shim** — imports `@jeswr/model-runtime`, inlines the manifest, calls `defineModel`. Bytes vary only in the JSON. For a composite it also inlines the derived per-node view manifest + index and exports `nodes` (see below). |
| `shapes.ttl` | The **byte-reproducible** SHACL shape (shape/list nodes skolemized; complex-path roots retain deterministic blank labels) — the stable waist (§5). |
| `codegen-manifest.json` / `codegen.lock.json` | Input/output sha256s + adapter + runtime pins; the Mode-A lockfile (fail-closed on input drift). |

## Pipeline

```
ontology (OWL/RDFS) + SHACL profile + codegen config
  └─[L0] ontology-input adapter (swappable seam; V1 = owl-rdfs-v1)
  └─[L1] tier-a admission (fail-closed): labels+definitions, domain/range-or-waiver, SHACL coverage
  └─[L2] parse + normalize the SHACL profile → shapes.ttl (byte-reproducible)
  └─     compile manifest (shape-derived + config-supplied guards)
  └─     FIDELITY ASSERTION (P0 exit) — model.json ↔ shapes.ttl, order-independent, fails on mismatch
  └─     emit model.d.ts / model.json / model.js
```

- **Admission (tier-a)** refuses to generate from an ontology/profile that would produce a
  silently-incomplete model (missing labels, un-domained/ranged properties, a literal without a
  datatype, a class without a NodeShape). SHACL components are allowlisted: direct property paths,
  datatype/IRI term kinds, cardinality, enums, numeric bounds, string length bounds and composite
  `sh:class`/`sh:node` links, scalar `sh:hasValue`, and bounded node invariants (below). Only
  `^https?://`, `^https://` (emits `iriScheme: "https"`), the nonblank string pattern `\S`, and
  `^[A-Z]{3}$` on an `xsd:string` literal (emits `stringPattern: "upper-alpha-3"`, the ISO 4217
  code shape) or `^([01][0-9]|2[0-3]):[0-5][0-9]$` there (emits `"time-of-day"`, a 24-hour `HH:MM`; also
  with a group around the whole, as Concord writes it) have reviewed closed guards, matched by exact pattern text; other patterns and components
  are admission errors, including on node shapes. Reject implicit class targets: a shape
  that is a SHACL instance of `rdfs:Class` or `owl:Class` in the shapes graph (directly or via
  `rdfs:subClassOf*` there) has no exact runtime projection. At the root,
  flat Warning/Info class hints may be omitted with a reported warning: they cannot turn a MUST violation into an accepted record.
  Inline or unprojected `sh:node` references are admission errors.
  Decimal/integer bounds and enum members must round-trip through a JS number with
  identical canonical decimal spelling; precision loss fails admission. Literal enum
  members must also equal the runtime writer's canonical RDF term, because the manifest
  stores values and cannot preserve noncanonical spellings such as `"01"^^xsd:integer`.
  `error` violations block; an unbounded-set `missing-cardinality`
  is an advisory `warning`.
- **Maximum text length** is supported on optional `xsd:string` fields with
  `sh:maxCount 1`. The smallest `sh:maxLength` across shapes becomes `guards.maxLength`
  in Unicode code points. It must be at least the largest `sh:minLength`.
- **Exact decimals (opt-in):** `"decimal": "exact"` on a field in `codegen.config.json`
  (flat entity or composite node field) types an `xsd:decimal` or plain `xsd:integer`
  field as `string` and emits
  `"decimal": "exact"` into `model.json`, so drift tests pin the choice. The runtime keeps
  the lexical byte-for-byte (`10.50`, `9007199254740993.01`) within a closed 64-character
  grammar; an exact `xsd:integer` additionally has no fraction, so an integer above
  `Number.MAX_SAFE_INTEGER` keeps every digit (solid-listening `Listen.msPlayed`).
  Compilation rejects it on other datatypes (including the bounded and signed integer
  subtypes), IRI
  fields, `sh:in`, `sh:hasValue` and any `sh:minInclusive` / `sh:maxInclusive` that is not a
  safe integer (integer bounds compile to guards the runtime compares by exact value);
  fidelity requires its config provenance. Unconfigured
  fields keep the number mapping and byte-identical output.
- Each flat entity must refer to a canonical NodeShape target. The name `Entity` is
  reserved because the generated wrapper would shadow the runtime's `EntityWrapper`.
- **Closed config keys:** `codegen.config.json` is a closed vocabulary. An unknown key at the
  top level (other than `$comment`), on an entity, subject, composite node or field config
  throws before generation, so a misspelt `"decimals": "exact"` cannot silently fall back to
  the number mapping. An array or primitive where an object belongs (an entity, `subject`,
  `fields`, a field config, `nodes`, a node, `links`) is rejected the same way. A config `default` or shape `sh:in` member that does not match a
  field's `^[A-Z]{3}$` pattern is also rejected at generation.
- **The fidelity assertion** re-derives an order-independent projection of the merged shapes and
  asserts, field-for-field and constraint-for-constraint, that `model.json` covers it exactly — and
  that every guard flag with no shapes source traces to the committed config. A seeded manifest
  mutation makes it throw (proven in the test suite).
- **Determinism (§5):** `(generator artifact, input bytes) → output bytes`. Double-build + permuted
  input-order byte-equality is tested.

Unprojected vocabulary concept classes with direct named ontology instances compile to
closed, sorted IRI enumerations. The manifest uses `in` plus `guards.iriEnum: true`, the
TypeScript field is a union of exact IRI strings, and emitted SHACL lowers `sh:class` to
`sh:in`. Concepts need no `rdf:type` assertions in pod data. Explicit `sh:in` intersects
the vocabulary set; zero named individuals and projected composite links retain the
existing class/link behavior. Supplied nonmember writes throw the runtime's `TypeError`;
reads retain severity-graded drops. Ordinary `sh:in` writes still drop invalid values.
This also applies to a Warning-graded `sh:class` on a concept class: the runtime enum
is strict, so supplied nonmember writes throw and reads drop nonmembers. The emitted
`sh:in` retains `sh:Warning`; runtime membership enforcement is stricter than that
advisory SHACL severity. Strictness cannot weaken silently: an advisory `sh:class` on a
projected class that has named individuals fails generation, and `gen` compares against
the committed `model.json` so a field that was a concept enum and would become
unenforced fails (delete the committed `model.json` to accept that deliberately).
Concept members excluded by the property's http(s) `sh:pattern` fail generation.

**Validate against the emitted `shapes.ttl`, not the sector profile.** Lowering
`sh:class C` to `sh:in` diverges from the sector SHACL in both directions: a
runtime-written member with no `rdf:type C` fails the sector shape, while an IRI typed
`C` in the pod that is not a named ontology individual (or a subclass instance) passes
the sector shape but is dropped by the runtime.

### Date datatype admission

Admission uses model-runtime's immutable `VALIDATED_DATATYPES` inventory; declaration
emission uses its mapper's JS type. The temporal mappings are:

| `sh:datatype` (preserved in manifest and normalized SHACL) | `model.d.ts` type | Runtime policy |
|---|---|---|
| `xsd:date` | `Date` | Calendar date; nonzero timezone offsets drop. Writes UTC date with `Z`. |
| `xsd:dateTime` | `Date` | Optional timezone; zoneless reads use UTC. Writes UTC instant with `Z`. |
| `xsd:dateTimeStamp` | `Date` | Mandatory timezone within ±14:00; writes UTC instant with `Z`. |

For example, `time:inXSDDateTimeStamp` with `sh:datatype xsd:dateTimeStamp` admits
without a bypass. Sets emit `Date[]` data and `Set<Date>` accessors. Runtime reads
require the exact declared datatype, apply dateTime's expanded-year and JS Date
range checks, and grade malformed or zoneless stamp drops by field severity.
Invalid Date writes drop. Other unreviewed datatypes remain admission errors.

## Ordered collections

Opt in per field with full predicate IRIs (also supported in composite node `fields`,
including `rename`):

```json
{
  "fields": {
    "instructions": {
      "ordered": {
        "position": "http://schema.org/position",
        "value": "http://schema.org/text"
      }
    }
  }
}
```

The owning property uses `sh:node` to one named item NodeShape:

```turtle
ex:RecipeShape a sh:NodeShape; sh:targetClass schema:Recipe;
  sh:property [
    sh:name "instructions"; sh:path schema:recipeInstructions;
    sh:node ex:StepShape; sh:minCount 1
  ] .
ex:StepShape a sh:NodeShape; sh:targetClass schema:HowToStep;
  sh:property [
    sh:path schema:position; sh:datatype xsd:integer;
    sh:minCount 1; sh:maxCount 1; sh:minInclusive 1
  ], [
    sh:path schema:text; sh:datatype xsd:string;
    sh:minCount 1; sh:maxCount 1
  ] .
```

| Input | Admission |
|---|---|
| Ordered config | Exactly `{ position, value }`, distinct safe absolute IRIs, distinct from the owning predicate and `rdf:type`; matching field and named `sh:node` required. |
| Owning property | Direct, unaliased node link; optional `sh:nodeKind sh:IRI`, cardinality and severity. An explicit `sh:class` must equal the item's target class. Scalar constraints on the link reject, as do outer `sh:minCount`/`sh:maxCount` above 256 (`MAX_ORDERED_ITEMS`). A named property shape shared by several NodeShapes must be ordered with the same `{ position, value }` on every owner; sharing it with a plain or differently ordered owner rejects. |
| Item NodeShape | Exactly one target class and exactly the two configured properties; no target aliases, merged item shapes, competing flat/composite ownership, or extra node constraints. Metadata is allowed. Item shapes are consumed by ordered fields, not emitted as separate entities. |
| Position property | Exactly `xsd:integer`, `minCount 1`, `maxCount 1`; optional `nodeKind Literal` and `minInclusive` (safe integer ≤ 1 so writes starting at 1 conform). Other constraints reject. |
| Item property severity | Optional `sh:severity` on the position or value property must be `sh:Violation`: the runtime enforces item properties at the outer severity, so an advisory item severity rejects instead of yielding laxer SHACL. |
| Value property | Exactly one value (`minCount 1`, `maxCount 1`); an existing validated literal datatype or explicit `sh:IRI`, with the existing enum, pattern, length and numeric guards. Class/node links, aliases and extra properties reject. |
| Config policies | Existing value `iriScheme`, `nonBlank`, `sanitizeText`, outer `requiredFailClosed`, and composite `rename` are supported. Defaults, set sorting/trimming/dropping, and unknown keys reject. |
| Unsupported/missing/ambiguous encoding | `AdmissionError`; diagnostics identify the ordered field and item shape. Compilation and fidelity recheck the complete item contract; fidelity also rejects any non-nested field compiled from a constraint carrying `sh:node`, or a fail-closed non-concept `sh:class`, unless that field is ordered. |

The manifest uses `collection: "ordered"`; its `kind`, `datatype`, `in`, and scalar
guards constrain the item value. `ordered` records `itemClass`, `position`, `value`,
optional `minPosition`, and outer `severity`. Outer cardinality counts linked items.
Data and wrapper types use `readonly T[]`; assigning a new array replaces the field.
Composite `nodes` lenses retain this contract.

Runtime reads sort safe integer positions numerically, retain duplicate values, and permit
gaps. Duplicate positions or any malformed item reject the entity at Violation severity;
Warning/Info drop the entire field. A merged outer property rejects if any source is
Violation. Strict composite-child validation still rejects every present violation.
Named items must be safe http(s) IRIs in the same lexical document, distinct from the
document and owner subjects; blank nodes reject,
matching composite NamedNode traversal. Item class membership uses the existing bounded
data-graph subclass walk. Fields cap at 256 items and 10,000 raw link/item/class reads.

Writes mint `<document>#<resolvedFieldName>-<1-based index>`, assert the item class,
and write positions 1..n. Invalid scalar values follow the existing datatype drop/sanitize
policy; surviving values keep their relative order and receive consecutive positions.
Oversized/nonarray inputs and surviving item counts outside outer `sh:minCount`/`sh:maxCount`
throw before mutation, including omitted fields below their minimum, at every severity.
Replacement clears links and only removes the item class, position and value triples from
safe same-document nodes explicitly typed with the item class, whose fragments match exactly
`<resolvedFieldName>-<n>` (positive decimal n without leading zeros), distinct from document/owner
subjects, and exclusively referenced by that owner/field. Other nodes and unrelated predicates/types
survive, and a cleaned-up item IRI that keeps any other triple is not reused. Minting skips
occupied unrelated/shared IRIs. A setter refuses (`TypeError`) to replace present links that
fail validation, because the getter cannot distinguish them from an absent field; the
runtime's `resetOrderedField(wrapper, name, values = [])` is the explicit discard. Composite node fragments matching any
ordered field's resolved item-fragment pattern on that entity are rejected during generation.

Two deliberate refinements keep the encoding interoperable: normalized SHACL adds explicit
`sh:class <itemClass>` and `sh:nodeKind sh:IRI` on the owning property, because
`sh:targetClass` alone does not constrain values of `sh:node`. This is the requested
typed-item runtime policy made explicit for other validators. Position uniqueness, safety
and resource caps remain runtime policies. Negative positions are valid only when the
profile's optional lower bound permits them; use `sh:minInclusive 1` for positive positions.
No ordered opt-in means unchanged generation bytes.

## The bookmarks pilot + the parity bar

[`examples/bookmark/`](./examples/bookmark/README.md) points to the production
[`@jeswr/solid-bookmark`](../solid-bookmark/README.md) package. That package owns the
hand-written ontology + SHACL profile, `codegen.config.json`, generated artifacts, and
public facade. The example re-exports the facade for generator integration tests; no
second config or generated core is kept. **Result: 78/78 of the current solid-bookmark
oracle passes** against the generated model (`test/parity/`). The four oracle copies
remain verbatim except imports; their SHACL tests validate the package's generated
`shapes.ttl` using the workspace RDF engine, complementing the package's unmodified tests
of its normative `bookmark.shacl.ttl`. Generator determinism/fidelity tests read the
package's artifacts directly. The package also tests byte-identical regeneration,
including its lockfile.

`test/generator/sector-divergence.test.ts` documents (honestly) why the fed-vocab **sector** profile
cannot yet drive this generation: it uses `https://jeswr.org/ns/sectors/bookmarks#Bookmark` instead of the package's
`https://jeswr.org/ns/bookmark#Bookmark`, models tags as `bookmark:hasTag`
`skos:Concept` (not `schema:keywords` literals), omits `dct:created`/`dct:modified`, and lacks
the package's URL scheme pattern and legacy aliases. The test reads the actual
workspace sector profile; these are the §4 ratchet gaps the sector must close first.

## Shape-derived read aliases

No config or `skos:closeMatch` / `skos:exactMatch` annotation grants a read alias.

- One NodeShape can have several `sh:targetClass` IRIs when exactly one is explicitly
  declared `owl:Class` in the ontology. It becomes the canonical `typeIris` member; extra
  targets become sorted `aliasTypeIris` (at most four). Zero or several declared OWL
  classes and non-IRI targets fail admission. Shapes sharing a canonical target and the
  same target alias set merge in shape-IRI order; conflicting property constraints fail
  admission with both shapes named, including a source `sh:in` decoded with a value kind
  or datatype that differs from the conjoined field. A single target
  retains the existing OWL/RDFS behavior.
- `sh:path [ sh:alternativePath ( p1 … pn ) ]` accepts 2–4 distinct IRI members when exactly
  one is declared as a property by the ontology adapter. That member becomes `predicate`;
  the remaining members become ordered `aliasPredicates`. Malformed/cyclic lists, blank
  or nested members, all other complex paths, ambiguous ownership, and aliases overlapping
  any other field's canonical or alias predicate fail admission. A canonical predicate shared
  by multiple shape owners cannot carry aliases on any owner: their focus sets may overlap.
- Fidelity compares both alias keys exactly against the normalized shapes in both
  directions, including order. Adding, removing, exchanging, or reordering manifest aliases
  fails the build. Composite nodes and derived node views preserve these keys; aliases on
  structural `nested` links are explicitly rejected, and aliased shape fields cannot be
  omitted from a composite projection.
- The runtime checks alias caps, distinctness, and absolute http(s) IRIs. Singleton reads
  try the guarded canonical predicate before ordered aliases; sets read a guarded union.
  Writes use canonical predicates/types. Store migration removes aliases only at focus
  nodes of their owning shape: recognised entity roots (including data-graph subclasses)
  and children reached through bounded, unambiguous composite links satisfying explicit
  link classes. Ownership is established from the original data before migration; unrelated
  subjects and unreached composite nodes retain their predicates/types, including aliases.
  Migration preserves each retained raw RDF term's lexical form, datatype and IRI spelling,
  including distinct terms
  whose JS projections are equal. Singleton selection stays canonical-first; explicit API
  writes still use the runtime's JS write guards and normalization. Node-type recognition
  accepts data-graph subclasses of canonical or alias classes through the runtime's bounded,
  cycle-safe class walk; it never uses ontology ancestry at runtime or changes subclass types.

Migration materialises explicit link classes before deleting alias types when those types
were proving membership. Its bounded backstop re-parses all previously recognised entity/node
projections and reached children; any changed recognition or parsed result throws runtime
`MigrationError` before emission. It includes unreached typed nodes, and shares a 10,000
read/visit budget across scanning, class walks and re-parsing. The input store is unchanged.

`parseShapes(ttl, shapesBase, ontology?, ontologyQuads?, config?)` uses the adapter's normalized ontology
to resolve aliases and raw ontology quads for composite subclass ancestry and concept individuals.
The optional config identifies projected targets and composite links before selecting enums.
`generateModel` supplies these automatically; the legacy third-argument quad form uses the OWL/RDFS adapter.
Shapes stay deterministic
under triple permutation and blank-node relabelling. SHACL complex-path roots **remain blank
nodes with deterministic labels**: turning one into an IRI would change its meaning to a
predicate path and silently lose the constraints. Shape nodes and RDF-list cells are skolemized.
Skolem IRIs hash full shape/class/path identities and retain readable suffixes; collisions
with any existing named IRI or another minted identity fail closed. Config loading validates
`shapesBase`, and the single Turtle/N-Triples writer boundary validates every emitted
term's kind and position, NamedNode, literal datatype, Turtle blank-node label, BCP 47
language tag, prefix label and namespace without rewriting identities. It re-parses the
buffered output and checks the same quad set with a known blank-node bijection in linear
time; a parse error or identity mismatch throws `TypeError` before returning any output.
Hash artifacts intentionally retain hashes of the original input bytes.

## Composite (document-projection) entities

Some domain models are **multi-node**: ONE flat object projected across several connected RDF nodes of
one document (e.g. `@jeswr/solid-listening`'s `ScrobbleData` — a `media:PlaybackEvent #it` → a
`media:Track #track` → `#artist`/`#album`, plus a `time:Instant #playedAt`, with a fail-closed
cross-node MUST: a titled Track + a valid Instant must be reachable). A `kind: "composite"` config
generates a single composite entity over the runtime's composite kind:

```jsonc
{
  "name": "Scrobble", "kind": "composite", "root": "event",
  "nodes": {
    "event": { "targetClass": "…#PlaybackEvent", "fragment": "it",
      "fields": { "msPlayed": {} },
      "links":  { "playedWork": "track", "atTime": "playedAt" } },   // IRI-link props → sub-nodes
    "track": { "targetClass": "…#Track", "fragment": "track",
      "fields": { "title": { "rename": "trackTitle" } } }            // rename → globally-unique key
  }
}
```

- Each node claims its `sh:targetClass`'s NodeShape. A node's `fields` project shape properties as
  FLAT fields (with an optional `rename`, since the composite is ONE flat object — `dct:title` on a
  Track and an Album need distinct names); its `links` project **IRI-link** properties as `nested`
  links to a sub-node (the shape parser reads `sh:class` / `sh:node` / `sh:nodeKind sh:IRI`). The
  target must conform to both `sh:class` and the exact referenced `sh:node` shape. Generation
  checks canonical target compatibility using identity or explicit ontology ancestry when
  `sh:node` is present. A class-only link (`sh:class` without `sh:node`) may project only a
  shape whose canonical target is exactly that class; the manifest records `classOnly: true`,
  which runtime validation checks independently. Compilation and fidelity reject narrower
  subclass mappings. A bare IRI link with neither `sh:class` nor `sh:node` cannot select a
  child shape and is rejected. The generator retains each link's `sh:class` as `hasClass` in the manifest. Fidelity checks it exactly.
  This mapping check never proves a linked subject's class membership: the runtime checks
  its actual types and `rdfs:subClassOf*` chains in the **data graph**, including for aliases.
  Alias ancestry need not be declared in the ontology and ontology-only ancestry cannot
  admit a class violation. Builds assert the explicit link class on materialised children.
  Compilation and fidelity independently reject a link whose `sh:class` names an alias target
  class owned by ANY entity or node in the manifest: type migration can delete that assertion,
  so the configuration is contradictory. Runtime manifest validation independently enforces
  this rule. This rejection also applies to optional links.
  At runtime the root requires a recognised target type. A child reached through `sh:node`
  is validated against its property constraints without requiring its shape's target type:
  `sh:targetClass` selects focus nodes, rather than constraining a `sh:node` value.
  Any explicit `sh:class` remains enforced. Every present value inside a child must satisfy
  its property constraints, including optional fields and deeper optional links. Absence
  obeys the property's minimum. Nested conformance checks the raw path union before
  canonical-first projection; root parsing retains its documented optional-field drops.
  A non-conforming child rejects its required incoming link or drops an optional root link's
  subtree. Builds still assert canonical child types.
  The cross-node MUST (`requiredFailClosed`) derives from a link's Violation-graded `sh:minCount ≥ 1` (G1).
- Compilation and fidelity reject incompatible IRI/datatype constraints and impossible
  `minCount > maxCount` on every property before projection, including nested links.
- The **fidelity assertion** extends to the composite: every projected field traces to a shape
  property; a nested link maps an IRI-link property and a Violation link carries the required guard;
  and **every presence-MUST (`minCount ≥ 1`, Violation) of a node MUST be covered** — a
  security-critical constraint can never be silently dropped from the projection.
- A property that is neither a `field` nor a `link` is omitted (only Warning/Info properties may be —
  a MUST omission fails fidelity) at the root. Every child property must be projected;
  compilation and fidelity reject omitted child constraints, including optional properties.
  Advisory flat class hints inside child shapes also require a modeled composite link.
  A composite claims its node target classes exclusively (they are not also emitted as
  flat entities); each node has a distinct target class; composite documents are
  http(s)-scoped; linked RDF terms must already equal their safe canonical form.

### Composite per-node wrappers (`nodes`)

The composite entity's `Wrapper` is its ROOT node's wrapper. For low-level typed access to the
OTHER nodes (a Track / Artist / Album / Instant subject), the generated model also exports
**`nodes`** — one typed handle per composite sub-node, so a consumer never hand-writes per-node
wrapper classes (this replaced `@jeswr/solid-listening`'s hand-written `src/nodes.ts`):

```ts
import { entities, nodes } from "./generated/model.js";

const track = new nodes.Scrobble.track.Wrapper(
  nodes.Scrobble.track.subject(resourceUrl),   // `${resourceUrl}#track`
  store, DataFactory,
);
track.trackTitle;                              // typed accessor (composite rename applies)
track.performedByArtist;                       // a nested link surfaces as an IRI accessor
```

- Each handle is `{ name, typeIri, fragment, Wrapper, subject(resourceUrl) }`; `model.d.ts` types it
  as `CompositeNodeHandle<…NodeWrapper>` with a precise per-node wrapper interface
  (`ScrobbleTrackNodeWrapper`, …).
- The views are a **pure projection** of the fidelity-asserted manifest, derived at GENERATION time
  (`deriveNodeViews`): one flat view entity per node, a `nested` link projected as a plain IRI field,
  field names as projected (renames included). The view manifest is interpreted through the SAME
  audited `defineModel` path, so every view accessor gets the runtime's guard stack; the model.js
  per-node section is part of the fixed template (only the two JSON blobs vary).
- Only the view `Wrapper` is surfaced — a node's document identity comes from the handle's
  fragment-correct `subject()`, and cross-node MUST enforcement stays in the composite's graph-walk
  `parse`. A manifest with no composites exports a frozen empty `nodes`.

## Usage (Mode A)

```bash
npx federation-codegen gen \
  --ontology path/to/ontology.ttl \
  --shapes   path/to/profile.shacl.ttl \
  --config   path/to/codegen.config.json \
  --out      src/generated
```

The CLI writes the artifacts + `codegen.lock.json`, and fails closed if a fetched input's hash
differs from the lock (`--update-lock` to accept a reviewed change). The programmatic API is
`generateModel(input)` (see `src/index.ts`).

## Install

Workspace consumers depend on `workspace:*`. External consumers keep using
`github:jeswr/federation-codegen#<sha>` pins, served by the mirror (`scripts/mirror-publish.mjs`).
`dist/` is built fresh in the workspace and never committed here.

## Development

```bash
pnpm turbo run lint build typecheck test --filter=@jeswr/federation-codegen
```

Regenerate the bookmark package after a generator change with
`pnpm --filter @jeswr/federation-codegen... run build` then
`pnpm --filter @jeswr/solid-bookmark run codegen`. The `gen:example` script forwards to
the package command.

## Licence

MIT © Jesse Wright


## Fixed values and bounded logical invariants

Property-level `sh:hasValue` accepts exactly one IRI or admitted typed literal on a
scalar/enum field (`sh:maxCount 1`). It must satisfy the conjoined datatype, concept
class/`sh:in`, bounds and lexical guards. Literals must match the runtime writer's
canonical lexical form. Conflicting merged fixed values, collections, ordered fields,
composite links and fixed-value defaults fail closed. The manifest retains the exact
term and strongest contributing severity. Generated TypeScript retains the base
scalar/enum type; it does not narrow a fixed value to e.g. `true`.

Node-level `sh:not`, `sh:and`, `sh:or` and `sh:xone` accept only this grammar:

```text
Expr = [ sh:path P; sh:hasValue V ]
     | [ sh:path P; sh:qualifiedMinCount N; sh:qualifiedValueShape Expr ]
     | [ sh:not Expr ] | [ sh:and (Expr ...) ] | [ sh:or (Expr ...) ]
     | [ sh:xone (Expr Expr ...) ] | [ sh:property Expr, ... ]
     | [ sh:path P; sh:minCount N; sh:maxCount N; Test ]       (at least one of the three)
     | [ sh:path P; sh:qualifiedValueShape [ Test ]; sh:qualifiedMinCount N; sh:qualifiedMaxCount N ]
Test = sh:in (V ...) | sh:datatype D | sh:class C | sh:nodeKind K
     | sh:minInclusive N; sh:maxInclusive N                    (the same number twice)
     | sh:or ([ sh:minInclusive N; sh:maxInclusive N ] ...)
```

Every path is a single predicate IRI identifying a projected field on the current
entity. Qualified paths must be composite links or IRI collections with a projected
`sh:class` target; the inner expression uses that target's fields. A flat collection's
`sh:class` keeps the existing policy (advisory hints omitted, Violation rejected); atoms
never need it. Lists must be nonempty and well
formed; expression/list nodes cannot be shared or cyclic. Logical depth is at most
four (a qualified context change adds no level), total atoms at most sixteen per
source NodeShape, and N is a positive `xsd:integer` at most sixteen. Each qualified
atom and its inner atoms count towards that total. The parser checks these limits
before general blank-node identity refinement.

Expression nodes accept only their operator's predicates. At a logical NodeShape,
ordinary shape structure plus `sh:message`, `sh:severity`, `rdfs:label` and
`rdfs:comment` are allowed. Nested annotations, `sh:node` operands,
qualified disjointness, complex/alternative expression paths and unknown
predicates remain rejected. A property shape that holds only a comparison
(`sh:lessThan`, `sh:lessThanOrEquals`, `sh:equals`, `sh:disjoint`) or a count of one kind of value is
such a rule too; one that mixes it with a field's own constraints is refused. `sh:or` of a link and
`xsd:string` on a property makes a link-or-text field. `decisions/0003` lists the bounds and the
reasons. Every merged source shape contributes its own invariant,
source IRI, severity (default Violation) and message, in deterministic shape order.
Fidelity independently re-reads the graph and checks those trees and fixed values
exactly. A property-level `sh:hasValue` that is not admissible (no `maxCount 1`, an
ordered or `sh:node` field) is an `invalid-invariant` admission error reported next to
every other admission diagnostic; a structural rejection of a logical graph still ends
admission with that one error, since the nodes it would have owned are unknown. The diet fixture pins model JSON bytes and compares its
safety cases with emitted SHACL validation.

The runtime evaluates atoms with SHACL semantics over the raw data graph (not parsed
values): `hasValue` checks the raw objects of the path, and qualified atoms count every raw
linked object (any IRI scheme, blank nodes) on whose own raw data the inner expression
holds. Negated safety rules therefore fail closed exactly like an external validator of
the emitted shapes.ttl; the diet regression tests compare both on adversarial data. Parses
reject false Violation invariants; Warning/Info are advisory. A composite child's Violation
invariant or Violation fixed value rejects the containing parse whenever the link has a raw
object, even behind an optional `sh:node` or class-only link; other failures of an optional
child still drop only the child. Invariants see only the parsed dataset: when a qualified
rule spans resources (e.g. a `self`-subject target stored in its own document), merge the
linked documents before parsing, or the atom is false and a negated rule passes vacuously.
Builds and setters (ordered setters included) validate the staged state of the affected
focuses before live mutation, within a bounded budget. See model-runtime's
fixed-value/invariant contract for the precise rules.

The full health-diary CLI probe now admits its consent and genetic safety constructs.
With a temporary flat entity config it still fails on the Violation-grade
`Meal.hasItem` class collection and eight vocabulary properties missing domain/range
or explicit waivers: `additive`, `declaredAllergen`, `derivedFrom`, `note`,
`offCategory`, `offRef`, `severity`, and `traceAllergen`. This lane does not migrate
health-diary or relax those independent admission rules.
