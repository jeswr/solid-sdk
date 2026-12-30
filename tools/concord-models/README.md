<!-- AUTHORED-BY Claude Opus 5.6 -->
<!-- AUTHORED-BY GPT-6.3 Astra (OpenAI Codex) -->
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

## Build the SDK model

Concord can build the six files in `src/generated` with the package's installed
`@jeswr/federation-codegen`. Use Node 24, install both workspaces and build the
generator first. Run this from a trusted Concord checkout.

```sh
pkg=/path/to/solid-sdk/packages/solid-journal
pnpm --filter @concord/core run solid-model --package "$pkg" --out /tmp/journal-model
pnpm --filter @concord/core run solid-model --package "$pkg" --check
```

Concord derives the SHACL again. Add `--ontology /path/to/release.ttl` to use an
external ontology. The SDK checks both files against the pin and applies the
package's bindings. It uses the one `codegen.config.json` at the package root
or in `codegen/`. The same build works offline in the SDK with just the pin
and copied release. Use `pnpm run codegen` in the package. In place, the
generator still checks the previous manifest and lock.

For CI, run `pnpm run codegen --check --release /path/to/latest` in the package.
Give the path or HTTPS address of the **latest trusted release** without the
ending. The tool reads `.ttl` and `.shacl.ttl`. A different ontology or version
reports both identities. A change under the same version reports the file.
The check also verifies the pinned hashes and derived Turtle, regenerates in a
temporary folder and compares every file name and byte, including the lock.
It never imports the generated JavaScript or changes the pin. Without `--release`
it can detect local edits but cannot know a newer version exists.

### Move another pinned package

From the SDK checkout, give the two checkouts and package paths explicitly.

```sh
node tools/concord-models/src/adopt.ts /path/to/concord packages/solid-media-log
```

The script accepts one or more packages. It asks Concord to check the model
first. For a byte-for-byte match it changes only the standard `codegen` command
in `package.json`. It runs lint, types and the full package tests in turn and
undoes its change if any fail. Custom scripts are left alone.

### Why a separate build

Concord's public JavaScript gives live RDF classes and a dataset iterator.
The TypeScript source, declarations and npm archive describe those classes.
The JSON Schema and Rust types describe JSON. None supplies the SDK's
`entities` and `nodes` exports or its per-package choices about pod data.

We ran `toWrapperClasses` on each pinned ontology and put its bare JavaScript
and declarations in a temporary copy of each package. The counts include the
drift test and files that could not load. The original suites ran unchanged.

| Package and release | Useful in the public classes | What the SDK build keeps | Files failing with the public classes | Tests passing with the SDK model |
| --- | --- | --- | ---: | ---: |
| Journal 0.1.0 | Entry, dates and live sets | `text` for `articleBody`, the mood union and `#it` | 7 of 9 | 116 |
| Scheduling 1.0.0 | Calendar classes and recurrence links | Older event and property addresses, a task and its recurrence as one record | 12 of 16 | 138 |
| Media Log 0.2.0 | Linked reviews and list items | Numbers, older work codes, separate files and conditions as data | 5 of 9 | 299 |

The class iterator missed the old `http://schema.org/Event` fixture. The
task's recurrence link gave a `Thing` without a frequency. Media Log progress
came back as text. A module built for the package retains all these choices
without adding SDK-specific rules to the public classes.

## Profiles and advice

A release can mark a rule as advice (*should* or *may*). Its shapes then have `sh:severity
sh:Warning` or `sh:Info`, which goes to the generator as it is and needs no `severity` in
`concord.json`. Having both is an error.

Concord keeps advice, and a profile's rules about borrowed classes, on
[rule classes](https://github.com/standards-concord/standards-concord/blob/main/docs/profiles.md)
such as `Place-rules`. The generator would take these for kinds of record without a shape, so the tool
writes `codegen/ontology.ttl` without them. The `federation-codegen` command in this tool
makes that choice automatically. `packages/solid-photos` is an example.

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
