<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
# @jeswr/shacl-forms

> **Experimental, AI-agent-generated.** Security-critical runtime in the
> [Solid SDK workspace](https://github.com/jeswr/solid-sdk). API and admission
> policy may change before a stable release. No mirror repository is configured.

Interprets a SHACL NodeShape at runtime, without code generation, network access,
or `node:*` imports. This is the generic P2 interpreter from
[ADR 003](../../decisions/0003-domain-model-codegen.md), not a hand-written domain
model. Domain packages still use federation-codegen. Solid-components adoption
and generated RDFa rendering are separate work.

```ts
import { compileForm, validate, build, parse, serialize, formToShapes } from '@jeswr/shacl-forms';

const form = compileForm(shapesDataset, 'https://example.org/SurveyShape');
const result = validate(form, { Title: 'A response' });
if (result.valid) {
  const data = build(form, 'https://pod.example/responses/1#it', { Title: 'A response' });
  const turtle = await serialize(data);
  const values = parse(form, 'https://pod.example/responses/1#it', data);
}
const editableShapes = formToShapes(form);
```

## Public API

- `compileForm(shapes: DatasetCore, shapeIri: string): FormModel` snapshots the graph,
  admits it, and returns deeply frozen descriptors. A root and every `sh:node`
  reference must be named, explicitly declared `sh:NodeShape`s. Anonymous property
  shapes and RDF lists are supported; name an anonymous root before compiling it.
- `compileShape(shapes: DatasetCore, shapeIri: string): FormModel` compiles one shape of
  a larger shapes graph. `compileForm` admits a graph whole, so one unsupported construct
  in any shape rejects every form in the file (only 9 of 149 federation sector shapes
  compile that way; 101 compile through `compileShape`). It slices the shape's own
  description (the shape, its property shapes, nested `sh:node` shapes, groups,
  `sh:declare` entries, blank nodes they reach, named list cells, labels of IRI `sh:in` members, and the
  `rdf:type`/`rdfs:subClassOf*` chain of each sliced subject) and compiles the slice with
  `compileForm`. It rejects (`competing class target`) when a shape outside the slice
  could select what the form writes: a `sh:targetClass` naming a class written on a form node, a
  `sh:targetSubjectsOf`/`sh:targetObjectsOf` naming a field path or an emitted `rdf:type`, any `sh:targetNode`,
  or a class written on a form node that is itself a shape. A sliced quad in a named graph rejects.
  These checks skip fields with `sh:maxCount 0` and any children reachable only through them.
  A plain IRI field with `sh:class` writes a type assertion on a linked resource. It counts toward
  predicate targets on `rdf:type`. Only form nodes (the root and nested forms) participate
  in competing class checks. Other shapes targeting the linked resource are outside form validation.
- `validate(form, values: FormValues): ValidationResult` reports `{ valid, issues }`.
  Each issue has `key`, predicate `path`, `message`, and `severity`. Only violations
  make `valid` false. Nested keys use `parent.child` for a bare object and
  `parent[index].child` for an array, where `index` is the entry's position in the
  array you passed (also for a one-element array). A nested value that loops back to
  an ancestor is reported at its own key (`parent` or `parent[index]`). The values object is copied once
  before any check: each property is read a single time, so getters and Proxies see
  one read and cannot change the answer between validation and writing.
- `build(form, subject, values): Store` throws on any violation; invalid advisory
  scalar values are omitted, and a nested child with any issue at any severity is
  omitted whole (see [Advisory values](#advisory-values-and-merging)). It writes via `@rdfjs/wrapper`, using model-runtime
  datatype mappers, `applyScalarGuards`, and `sanitizeText`. Class-constrained IRI
  values are explicitly typed on writes. Nested subjects are minted in the response
  document from the subject's own fragment (`doc#r1` mints `doc#r1-form-node-1`; a
  fragment-less subject mints `doc#form-node-1`), skipping the subject and supplied IRI
  identities, so sibling responses in one document never share children. The
  subject is split as text at its `#` and never rewritten, so children stay in the
  document exactly as the caller spelled it.
- `parse(form, subject, data: DatasetCore, options?: { graph?: Term }): FormValues`
  never throws. It reads one graph of `data`: the default graph, or the named graph
  given as `options.graph`. Statements in other graphs are ignored, for values and
  for class membership. Returned objects have no prototype (`Object.create(null)`),
  so a field named `hasOwnProperty` or `toString` is plain data; use
  `Object.hasOwn(values, key)` on them. It drops invalid
  raw values, checks exact literal datatypes/lexical forms and raw cardinality, and
  retains valid siblings. Below a minimum, or above a maximum, the field drops.
  A nested node must satisfy all present constraints and every minimum, independent
  of severity, matching model-runtime's strict `sh:node` policy. Actual link targets
  are followed, and `sh:targetClass` does not require a child type assertion.
  A nested link is followed to an HTTP(S) IRI or to a blank node; a link that also
  carries `sh:class` or `sh:nodeKind sh:IRI` is followed only to an IRI.
- `serialize(store: Store): Promise<string>` uses `n3.Writer` and the reviewed
  model-runtime term and serialization round-trip checks.
- `formToShapes(form: FormModel): Store` emits the descriptor's SHACL graph, then
  readmits it. Plain designer descriptors are accepted; unknown keys and
  inconsistent `key`/`kind` projections throw. Values APIs readmit plain descriptors
  too. Generated property/list node identities are incidental; descriptors round trip.
- `FormAdmissionError` exposes `construct` and `shape` and names both in its message.
  Descriptor interfaces, `FormValue`, `FormValues`, `FormIssue` and `ValidationResult`
  are exported as types.

`FormValue` is `string | number | boolean | Date | FormValues`;
`FormValues` maps keys to one value or an array. Number and boolean inputs are typed
JS values, and dates are valid `Date`s. `maxCount: 1` parses as a scalar; other fields
parse as arrays, including unbounded fields. Duplicate scalar inputs count by their
emitted RDF identity. Missing values use an absent key or an empty array. Extra
value keys are ignored (SHACL shapes are open).

`FormModel` has `shape`, optional `targetClass`, `label`, `description`, `fields`,
`groups`, and optional `prefixes`. Fields have the brief's path/key, display metadata,
kind/datatype/options, cardinalities, minimum length, inclusive numeric bounds,
severity and optional nested `form`. Group descriptors have `iri`, `label`, `order`.
Keys derive from `sh:name` or the predicate local name. Colliding keys get `_2`,
`_3`, … suffixes by `sh:order`, then by predicate IRI, so a key never depends on the
order of the quads. Fields/groups sort by `sh:order` for display, putting unspecified
orders last; ties keep the order the quads arrived in, which a re-serialised graph
may change, so set `sh:order` where layout matters.

The following descriptor additions preserve constraints during designer edits:
`name` retains original `sh:name` independently of `key` and display `label`;
`pattern` is the reviewed closed union `"^https?://" | "^https://" | "\\S"`;
`message` preserves `sh:message` and `hasClass` preserves `sh:class`.
On a nested link, `iriOnly: true` preserves an explicit `sh:nodeKind sh:IRI`.
For new descriptors without `name`, a custom `key` supplies `sh:name`.
When editing a retained `name`, keep it consistent with the derived `key`. `prefixes` preserves SHACL
`sh:declare [ sh:prefix "ex"; sh:namespace "https://example.org/"^^xsd:anyURI ]`
declarations from the input graph. RDF/JS DatasetCore does not retain Turtle parser
prefixes. Prefixes accompany stores returned by build/formToShapes in memory;
copying a store loses that association. For unrelated stores, serialization has no
prefix declarations.

A group may carry `askedIf: { path, answers }`: it is asked only when that question has one of those
answers. SHACL has no term for this, so it is written on the `sh:PropertyGroup` as
`https://jeswr.org/ns/forms/askedIf` (the question's predicate) and
`https://jeswr.org/ns/forms/askedIfAnswer` (one plain string for each answer). It is layout, not a
constraint: `validate`, `build` and `parse` ignore it, and the caller leaves out what it did not ask.
Admission makes sure that data which skips the group still conforms for every SHACL validator: a
field in such a group with `sh:minCount` above 0 must have severity Warning or Info. The question must
be a choice of literals or a boolean in the same form and outside the group, and each answer one that
it can have (`"true"` and `"false"` for a boolean).

## Admission table

| Construct | Admission / projection |
|---|---|
| `sh:property`, direct IRI `sh:path` | Unique predicates per node; `rdf:type` reserved |
| `sh:datatype` | Only model-runtime `VALIDATED_DATATYPES`; exact mappers reused |
| String family, anyURI, duration | `text`; reviewed lexical restrictions retained |
| `xsd:string` + `dash:singleLine false` | `multiline` |
| Text field + `dash:singleLine true` | `singleLine: true`; values containing CR or LF fail on write (graded by severity) and drop on read |
| Integer family / decimal, double, float | `integer` / `decimal`, including datatype value-space checks |
| Boolean / date / dateTime | `boolean` / `date` / `dateTime` |
| `sh:nodeKind sh:IRI`, `sh:class` | `iri`; class uses bounded data-graph subclass membership |
| `sh:in` | `choice`, nonempty bounded well-formed list, HTTP(S) IRI options, exact term identity; literal members must match the datatype and its canonical writer |
| `sh:node` | `node`, named references, four NodeShapes including the root; cycles rejected |
| `minCount`, `maxCount`, `minLength` | Nonnegative xsd:integer parameters; impossible cardinalities rejected; length counts code points |
| `minInclusive`, `maxInclusive` | Finite numeric bounds on numeric fields only; precision loss rejected |
| `sh:pattern` | Exactly `^https?://`, `^https://` on IRIs, or `\S` on string projections; imported scalar guards check the original spelling |
| `sh:severity` | One of Violation (default), Warning, Info |
| `rdfs:label`, `sh:name`, `description`, `order`, `group`, `message` | Display metadata and issue messages; groups require `sh:PropertyGroup`. `rdfs:label`, `sh:name`, `sh:description` and `sh:message` take one plain `xsd:string` and/or one value per language tag; the plain value is used, else `en`, else the lowest tag. Two values for one language are rejected. Designer round trips write the chosen text as a plain literal |
| Field keys (`sh:name`, else predicate local name) | Must not contain `.`, `[` or `]` (issue-key separators) or be a prototype key |
| Non-SHACL predicates | Shapes, property shapes and groups admit only `rdf:type`, `rdfs:label`, `rdfs:comment` (plus `dash:singleLine` on property shapes); groups also admit `askedIf` and `askedIfAnswer` (above); prefix declarations admit only `rdf:type`. Every other predicate, including other `dash:*` and `owl:imports`, is rejected |
| Other shapes with the same `sh:targetClass` | Rejected (`competing class target`) when another shape targets a class `build` writes on the form's own nodes: the target class of the root or a nested shape, or the `sh:class` of a nested link. Such a shape would apply to the output but is not part of the form. The form's own shapes are held to the same rule: a shape that targets a written class must be the only shape validating the nodes typed with it (a nested link `sh:node ex:Lite ; sh:class ex:P` under a root that targets `ex:P` is rejected). Only direct `sh:targetClass` statements are compared: a shape targeting a superclass, reached through `rdfs:subClassOf` in the shapes graph, is not detected |
| Other `sh:*`, implicit class targets, complex paths, inline node shapes | Rejected, including orphan unsupported constraints |

Parity is with the reviewed **constraint subset**, not the generator's ontology
admission/configuration pipeline. Forms have no ontology to resolve G5 aliases, so
multiple target classes and all complex paths (including alternativePath) are
rejected. HTTP(S)-only response subjects and IRI values are mandatory form policy;
other safe absolute IRIs may identify shapes, predicates, classes and datatypes.
IRI enums retain lexical identity. Plain IRI values use model-runtime normalization.
Nested forms and UI metadata supply the form-specific projections.

## Advisory values and merging

- `validate().valid` means "no Violation-graded issue for the named shape", not
  "conforms to the shapes graph". SHACL conformance counts results of every severity,
  so a strict validator can still report Warning or Info results for built data.
- `build` leaves out a scalar that fails a Warning or Info constraint, and leaves out
  a whole nested child when the child has any issue at any severity. One advisory
  issue on an optional child field therefore drops that child's other values too.
  Check `validate().issues` (all severities) before building if nothing may be lost.
- `build` returns only the form's own predicates, and nested children get new IRIs.
  Merge its output for those predicates; do not replace a resource with it, or
  triples the form does not model are deleted.
- An `xsd:anyURI` field is a text field: its values are checked lexically and may
  use any scheme (`mailto:`, `javascript:`, …). Treat them as untrusted text and
  never use one as a link target without your own scheme check. Fields that hold
  IRIs (`sh:nodeKind sh:IRI`, `sh:class`) are HTTP(S) only.
- Shapes targeting the `sh:class` of a plain IRI field are not enforced on the
  linked resource; only the named shape and its nested shapes are.

**Parity gap:** `sh:maxLength` is not admitted by federation-codegen today and is
rejected here too. There is no `maxLength` descriptor. Multiline comes only from
`dash:singleLine false`. Admitting maximum length in both requires a separate
reviewed generator change. Arbitrary regexes, `sh:hasValue`, boolean combinations,
qualified constraints and unknown components fail closed.

## Resource limits and development

Limits: 10,000 shapes quads, 512 Ki UTF-16 graph characters, 256 projected fields
across nesting, 1,024 enum members, four NodeShapes per branch, 65,536 UTF-16
characters per response scalar, 10,000 values per operation, and 100,000
`rdf:type`/`rdfs:subClassOf` reads shared by every class walk in one `compileForm` or
`parse` call (each walk also keeps model-runtime's 10,000-read cap). An exhausted class
budget rejects the shapes graph during compilation and stops recognising class-checked
values during parsing. A compile-time walk that answers "not a class" after reading
its whole per-walk cap is treated as unknown and rejected too. Reads over budget
return an empty result; write/validation budget failures are violations. These caps
bound untrusted input in addition to the shared guards. A supplied DatasetCore's
own eager `match()` allocation cannot be bounded by a consumer; n3 Stores use lazy
`readQuads` to stop scans early. Parsing does not fetch remote data or mutate input.

Tests cover admission, all reviewed datatypes, constraints, severities, nested
conformance, generated-runtime scalar parity, hostile inputs, serialization,
designer round trips and a copied solid-components contact fixture.

```bash
export PATH=/opt/node24/bin:$PATH
pnpm exec turbo run lint build typecheck test --filter=@jeswr/shacl-forms
pnpm run lint:root
```

MIT © Jesse Wright
