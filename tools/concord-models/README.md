<!-- AUTHORED-BY Claude Opus 5.6 -->
# @jeswr/concord-models

Lets a package take its data model from a release published in
[Concord](https://github.com/standards-concord/standards-concord) instead of hand-written files.
Concord publishes an ontology and the SHACL it derives from it. This tool pins a release in the
package and turns its shapes into what `@jeswr/federation-codegen` reads. The generator itself is
unchanged.

In the package:

| File | What it is |
| --- | --- |
| `codegen/concord.json` | The release (ontology, version, SHA-256 of each file) and the field names. Edit `fields` only. |
| `codegen/concord/` | Copies of the release's files. Never edited: a changed copy fails the check. |
| `codegen/shapes.ttl` | Made from the two above. |
| `codegen/ontology.ttl` | Only if the release has rule classes: its ontology without them. |

```sh
pnpm run concord pull https://<concord>/def/journal/1.0.0   # or a path, without the ending
pnpm run concord sync     # after changing the field names
pnpm run concord check    # what the package's test runs
pnpm run codegen --update-lock
```

`fields` maps a class, then a property, to the name the app uses. A property left out keeps the name
Concord gives it. A field can say more, as `{ "name": "images", … }`:

- `"links": "http"` limits links to `http:` and `https:`.
- `"separate": true`: the linked thing is in a file of its own, so its class is not checked here.
- `"nested": true`: the linked thing is in the same file and is checked against its own shape. Its
  type is not checked, so it may be missing or something else; `"nested": "typed"` checks it. Beside
  it, `"kind": "http://www.w3.org/2006/time#Instant"` names the narrower class the thing always is, and
  it is checked against that class's shape.
- `"severity": "info"` (or `"warning"`): this app treats the rules on the property as advice, so a file
  that breaks them is still read, without the values that break them. Use it only where the release
  makes them musts. If they are advice for everyone, say so in Concord (below).
- `"also": ["http://schema.org/name"]`: older addresses of the property, read but never written.
- `"alsoValues": ["https://schema.org/Movie"]`: older addresses of codes in the property's list. They
  are read; the app has to write the current ones.

Concord makes no shape for a class that has no rules, and the generator can't read a class without
one. An empty entry, such as `"http://www.w3.org/ns/solid/terms#TypeIndex": {}`, makes a shape
without rules for it. The release's ontology has to declare the class.

`olderTypes`, beside `fields`, does the same for classes: `{ "https://schema.org/Place": ["http://schema.org/Place"] }`.

## Profiles and advice

A release can mark a rule as advice (*should* or *may*). Its shapes then have `sh:severity
sh:Warning` or `sh:Info`, which goes to the generator as it is and needs no `severity` in
`concord.json`. Having both is an error.

Concord keeps advice, and a profile's rules about borrowed classes, on
[rule classes](https://github.com/standards-concord/standards-concord/blob/main/docs/profiles.md)
such as `Place-rules`. The generator would take these for kinds of record without a shape, so the tool
writes `codegen/ontology.ttl` without them. The package's `codegen` script then has to name that file:
`--ontology codegen/ontology.ttl` in place of `codegen/concord/ontology.ttl`.
`packages/solid-photos` is an example.

Concord writes a shape for each strength and each message, so one property can have several. The tool
puts those of one strength together. Where a property has musts and advice, only the musts go to the
generator, which would act on neither, and a line at the top of `codegen/shapes.ttl` names the advice
left out.

## Rules between fields

A comparison of two properties, "at least, exactly or at most one of these", a condition, and a count of
links to one class go to the generator as Concord writes them, with their message. A record that breaks a
must is not read, and building one throws. [decisions/0003](../../decisions/0003-domain-model-codegen.md)
gives the details.

- A property in such a rule can't be bound with `also`.
- A count of links to a class whose things are `separate` counts any link, so only "at least" is taken.

A property that takes a link or text becomes a field of `{ iri }` or `{ text }`. If the link is to a
class, bind it as `"separate": true`, because that class isn't checked. `"links": "http"` limits the link
only.

## What changes

What changes between Concord's shapes and the generator's:

- A list of a datatype and the types derived from it becomes that datatype. Values an app writes use
  it, but data written elsewhere with a derived type (such as `xsd:dateTimeStamp` for
  `xsd:dateTime`) is not read.
- "An IRI or a blank node" becomes an IRI, and so do a code from a code list and a link to a class,
  for which Concord writes only the class.
- A whole number with bounds, which Concord writes as a decimal with a pattern, becomes
  `xsd:integer`. A value written elsewhere as `"4.0"^^xsd:decimal` is not read.
- "Has this value", when the property holds one value at most, becomes a list of that one value, of
  which exactly one is required.
- The whole-value pattern for "has a visible character" becomes `\S`.

- A rule keeps one message: the English one, or else the first.

Anything else the tool does not know is an error, never dropped. So is a release whose shapes Concord
marks as unable to check everything the ontology asks for.
`packages/solid-journal` is the reference.

A copied release is also a complete ontology file, so it can start the same model on another Concord
server (New ontology, from a file). Until the public server hosts these models, releases are cut on a
local one and pulled by path.
