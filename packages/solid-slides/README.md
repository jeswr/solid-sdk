<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY GPT-6.3 Astra -->
# @jeswr/solid-slides

Generated presentation and slide entities, Markdown interchange, immutable slide operations and atomic pod storage for Slides.

A release of the Slides ontology made in [Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and pinned in `codegen/concord.json` through [`@jeswr/concord-models`](../../tools/concord-models/README.md), and `codegen.config.json` generate every RDF accessor, guard and model declaration in `src/generated/`. `src/model.ts` is the thin document facade: it assembles generated Presentation and Slide entities in one document and validates hash-node membership. Parsing uses fetch-rdf; serialising uses rdf-serialize/N3 Writer. No runtime/generator modifications.

The presentation class is `http://schema.org/PresentationDigitalDocument`. Its name, description and parts use schema:name, schema:description and schema:hasPart; dates use dct:created/modified. Slides use `https://jeswr.org/ns/slides#Slide`, schema:position/name/text/image and suite layout/secondBody/imageAlt/speakerNotes/hidden/drawing. Presentation theme and aspectRatio are suite properties. The drawing value is an opaque IRI, without rendering or a class assertion on the linked document.

A slide can also hold objects placed freely on it: pictures, text boxes and shapes (`slides:SlideObject`, linked with schema:hasPart from the slide, in the order that says which covers which). Places and sizes are whole numbers on a slide 960 wide. Shape names and colours are plain text, so one a reader doesn't know is drawn as a rectangle or in a theme colour rather than making the file unreadable. A slide without objects is written exactly as before they existed. When an object shows the slide's own `image`, it says where that picture goes; an app that doesn't know objects still reads the title, text and that picture, but drops the objects if it saves the presentation. Objects came with release 0.2.0 of the ontology, and the looks and transitions with 1.0.0, both made with Concord's own release code from the pinned 0.1.0; they still have to be published on the Concord server that holds the model.

### Slides ontology 2.0.0

This package pins Concord release **2.0.0**. All four new fields are optional. Decks from earlier releases need no migration. The generated accessors, the document facade and the Markdown metadata keep the following values.

| Entity | Field | Meaning |
| --- | --- | --- |
| `SlideObject` | `group` | A string shared by members of a flat group on this slide. Each member keeps its own position, dimensions and appearance. |
| `SlideObject` | `entrance` | An effect name. Slides understands `appear`, `fade`, `rise` and `grow`. With a click number, an absent or unfamiliar effect appears immediately at that step. Unfamiliar names are preserved. |
| `SlideObject` | `entranceClick` | A non-negative integer. Without it the object is visible from the start. Zero plays the effect as the slide opens. Equal numbers appear together. A press skips unused numbers. |
| `Slide` | `pointByPoint` | When true, each top-level list item or other block of visible body text takes a click, starting at 1 and continuing into the second column. Objects may appear on the same clicks. |

The editor keeps members next to one another on the same side of the slide text. `copyObjectGroups` gives each group a fresh identifier and keeps membership and order intact. Duplicating slides does this independently for each copy. Reading, saving and exporting preserve identifiers. Invalid values for these fields are rejected on write so they cannot silently change a presentation.

### Storage and interchange

When editing a file, the reader keeps unfamiliar RDF properties on the presentation, its slides
and their objects, including repeated values and blank node descriptions. They stay with the
same identifiers even if the slide order changes. Removing an object removes its properties.
The repository uses the properties of the version being edited, reading the file again for a
draft restored from JSON. A conflict still requires the original version check. These properties
stay out of Markdown, clipboard data and copies made at another address. Earlier releases cannot
preserve fields they never read. Where version history is available, restoring a saved version
can recover those fields.

No federation presentation sector exists in this checkout. The profile has ten themes, optional typefaces, accent colour and transition, ratios 16:9/4:3 and six slide layouts. The generator can project exactly one child per composite link, so a repeated `hasPart` set uses generated flat entities and a document facade. Slides are hash IRIs. A whole deck saves with one If-Match. Positions determine order. Slide operations renumber without mutating their inputs.

`deckPalette(deck)` and `deckFonts(deck)` give the colours and typefaces to draw a presentation with. `accentColour` is free text in the model, because the generator admits no colour pattern: `deckPalette` ignores anything but `#rrggbb`, and moves an accent that could not be read on the theme's paper towards the text colour.

`deckFromMarkdown` splits lines exactly `---`, takes the first `# ` heading as title (or the smaller heading a slide starts with), and recognises `???` or `Note:` speaker notes. `deckToMarkdown` emits readable Markdown plus URI-encoded JSON comments for deck and layout metadata, escaping literal convention lines. Importing exported files revives dates and validates through the generated model. Standard Markdown has no front matter. Export requires at least one slide. Markdown preview uses marked and a strict sanitize-html allowlist. External images belong in the dedicated image field.

Word colours live inside the existing Markdown text. `TEXT_COLOURS` lists
the fixed swatches by name. The editor writes
`<span style="color:#2457c5">words</span>` for text and
`<mark style="background-color:#fff176">words</mark>` for highlights. When both
apply, the span sits inside the mark. `renderSlideMarkdown` rebuilds those styles
only from six-digit hex colours. It strips other declarations. `inkOnHighlight`
chooses black or white by contrast for text with no explicit colour. Older readers
keep the Markdown and show the words without the colours.

`createDeckRepository(storage, { profile })` uses the public storage client, registers `slides/` in the private Type Index and supports injected TypeIndex fixtures. Registration is best-effort discovery metadata: `initialise()` never fails because of it. `repository.registration` reports `pending`, `registered`, `unavailable` (a Solid WebID outside the storage, where the Type Index SDK throws a `scope` error at construction) or `failed` with only the error code as `reason`; `initialise({ deferRegistration: true })` lets it finish behind the first listing on Solid (`repository.registered` settles with it); `repository.register()` retries, and the decks stay readable and writable in every state. The Suite shows a warning toast for `failed`. `openDeckRepository({ fetch, storageUrl, profile })` opens it through `createPodClient` discovery, so Solid and LWS pods each get their own backend; `assumeSolidWhenUndescribed` opens a storage that advertises no description at all as plain Solid, and is meant only for transports known to be Solid (the Suite's demo pod).

`list()` returns `{ decks, broken }`: an unreadable (403, network) or invalid (broken Turtle, not a presentation, over `DECK_BYTE_LIMIT`, 4 MB, enforced while streaming) file is reported in `broken` and never hides the others. Reads run eight at a time. Only a zero-byte file counts as an empty placeholder from an interrupted two-step create: it is skipped and, once ten minutes old, deleted with If-Match. Any other file without triples (comment-only Turtle, JSON-LD with unmapped terms) is reported as `invalid`.

Unused uploads are not garbage-collected yet. Uploaded images (`<uuid>-<presentation file>-<name>` in `slides/`) stay in place when a slide stops using them or its presentation is deleted, because another window, device or unsaved draft may still show them; nothing in this package deletes an upload by itself. `discardImage(deck, url)` takes one back, for an import that fails before any slide shows it. `uploadImage(file, name, deck)` puts the presentation it is for in the file name; `isUploadedTo(deck, url)` and `pictures(deck)` read it back, so sharing covers a presentation's own pictures (also those no slide shows any more) and no other file a slide points at.

Weak or missing ETags are accepted for reading. Writes and deletes require one strong quoted entity tag. Wildcards and lists are rejected. A weak tag can be upgraded only when a HEAD returns the strong tag with the same opaque value. Without a strong version the operation throws `DeckVersionError` (RFC 9110 If-Match never matches a weak tag). A write whose response carries no strong ETag of its own is confirmed by re-reading. Conflicts throw `DeckConflictError` with both versions. A deck moved or copied to another URL keeps the absolute IRIs it was written with; when a document has exactly one presentation and none at its own URL, it is read at its original location and the next save rewrites it under the new URL. `ensure(deck, name)` keeps, creates or repairs an app-owned sample file (empty or invalid content is replaced) and is only for demo seeding. PNG/JPEG/WebP/GIF uploads are capped at 10 MB. Collection and upload identifiers always come from storage responses.

The repository rejects serialized decks over 4 MiB. Write receipts reflect the generated model’s text and position order, including ties broken by slide ID.

Saved and exported decks normalise CRLF and CR to LF. A multi-line slide title is exported as one heading line and travels exactly in the slide metadata comment.

The package deliberately does not supply PPTX interchange, collaboration, drawing rendering or comments. Suite UI graduation remains a separate change.

`openDeckRepository({ …, sharedFetch })` also reads, saves and deletes presentations in other people's storage: `read(url)` on an address outside `storageUrl` uses a client scoped to that file's folder over `sharedFetch`, which alone decides whether credentials are sent. Such a deck carries `canWrite` when the server answered with WAC-Allow, or says so when asked (`withWriteAccess` in `@jeswr/storage-client`); a file anyone may read carries none, because it is answered without knowing who is asking. Saving keeps the same If-Match conflict protection; `isOwn(url)` tells the two apart. `readSlideImage` throws `SlideImageError` with the HTTP status, so a caller can tell a private picture (401) from a missing one.
