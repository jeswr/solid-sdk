---
name: shacl-forms
description: Use when compiling a runtime SHACL form, designing form descriptors, validating form values, or building/parsing/serializing pod response RDF with @jeswr/shacl-forms.
---
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->

# Runtime SHACL forms

Use `compileForm(dataset, namedShapeIri)` to admit shapes before displaying a form.
It returns frozen descriptors. Use `validate`, then `build`, `serialize`, and `parse`
for responses. Use `formToShapes` for designer writes, then compile the resulting
shapes again. Import them from `@jeswr/shacl-forms`. For one shape of a larger
graph (a federation sector file), use `compileShape(dataset, namedShapeIri)`: it admits
only that shape's own description and keeps the competing-target and implicit-class
checks against the rest of the graph. Never hand-slice a graph before `compileForm`.

- This is the generic P2 runtime, not a domain model. Domain model packages still
  use federation-codegen; never hand-write domain accessors or edit generated code.
- Read the [admission table](README.md#admission-table). Only reviewed SHACL
  constraints are supported. Unsupported components throw `FormAdmissionError`
  naming the construct and shape. Never catch admission failure and render a
  partially compiled form.
- Keep model-runtime guards imported. No duplicated scalar, datatype, sanitization
  or class-membership implementations. Use wrapper accessors for graph writes.
- Four nested NodeShapes including the root are allowed. Node references must be
  named, explicit NodeShapes; complex paths, aliases and cycles are rejected.
- `sh:maxLength` is rejected for generator parity; multiline comes only from
  `dash:singleLine false`; `dash:singleLine true` forbids CR/LF in values. No other
  `dash:*`, `owl:imports` or unreviewed non-SHACL predicate is admitted on shape nodes.
  Display text (`rdfs:label`, `sh:name`, `sh:description`, `sh:message`) may have one
  value per language; plain wins, then `en`, then the lowest tag. Keys cannot contain
  `.`, `[`, `]`; colliding keys are suffixed by `sh:order`, then predicate IRI.
- A shape targeting a class the form writes on its own root or nested node that the shape
  does not validate (a foreign shape or another of the form's own) is rejected (`competing
  class target`); slice it out first. The type a plain IRI field's `sh:class` writes on a
  linked resource is not checked: shapes targeting it are outside form validation.
- Date fields accept valid `Date`s, numeric fields numbers, boolean fields booleans.
  `maxCount: 1` parses as a scalar; all other cardinalities parse as arrays.
- `validate().valid` ignores advisory issues; build throws on violations. Parse
  drops malformed values and never throws. Nested children must fully conform.
  Build omits advisory-failing scalars and any nested child with an issue; its output
  is merged for the form's predicates, never used to replace a resource.
- Values are copied once before validation; parsed values are null-prototype objects
  (use `Object.hasOwn`). Parse reads only the default graph unless `options.graph`
  names another. Nested issue keys carry the caller's array index.
- `xsd:anyURI` values are untrusted text with any scheme: never render one as an
  `href` without a scheme check.
- Response subjects and IRI values are HTTP(S) only. Preserve IRI enum identities;
  other IRI values use the shared runtime normalization. Class constraints use
  actual data types/subclasses; no remote graph fetches.
- Keep `name`, reviewed `pattern`, `message`, `hasClass`, nested `iriOnly` and graph `prefixes` while
  editing descriptors. A custom `key` supplies `sh:name` for a new descriptor;
  keep retained `name` and `key` consistent on edits. Unknown descriptor keys or
  inconsistent key/kind projections fail inverse admission.
- A group's `askedIf` says for which answers to another question it is asked. The runtime only
  stores it: evaluate it in the UI, leave out what was not asked, and treat a Warning issue in a
  group that was asked as something to fix. A required field in such a group must be Warning or Info.
- `prefixes` comes from `sh:declare`, since DatasetCore has no Turtle prefix map.
  Build/formToShapes stores retain prefixes for serialize in memory.
- This package is security-critical and browser-safe. Preserve graph, scalar,
  value-count, depth and per-operation class-walk budgets: pass one shared
  `ClassWalkBudget` to every `hasDatasetClass` call in a compile or parse. Add adversarial tests for any admission change.

Run the package gate and `pnpm run lint:root`; do not publish without review.
