<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
# @jeswr/solid-journal

Generated journal entries, private pod persistence and pure journal statistics. The browser-safe root exports `EntryData`, `JournalEntry`, `MOODS`, `ENTRY_CLASS`, `entryEntity`, `validateEntry`, `serializeEntry`, `openJournal`, `createJournalStore`, `validatePhoto`, `PHOTO_TYPES`, `PHOTO_MAX_BYTES`, `JournalPrivacyError`, `JournalPhotoLeftError`, `NO_WORDS`, `fromStored`, `dayKey`, `daysWritten`, `calculateStreak`, `onThisDay`, `wordCount`, `markdownToPlainText`, `excerpt` and `exportMarkdown`.

The model is declared in [Concord](https://github.com/standards-concord/standards-concord), not here. `codegen/concord/` holds a copy of the release this package uses, `codegen/concord.json` pins it by version and hash and gives each property its field name, and `codegen/shapes.ttl` is made from the two by [`@jeswr/concord-models`](../../tools/concord-models/README.md). To change the model, change it in Concord, publish, and run `pnpm run concord pull <release>` then `pnpm run codegen --update-lock`. `pnpm run codegen` produces the committed `src/generated/` artifacts. The drift test regenerates every artifact and compares its bytes. Do not edit generated files.

The generated `Entry` class is `https://jeswr.org/ns/journal#Entry`, a subclass of `http://schema.org/CreativeWork`. Its subject is the resource URL plus `#it`. Fields are:

| Field | Property | Contract |
| --- | --- | --- |
| created | schema:dateCreated | Required xsd:dateTime |
| modified | schema:dateModified | Optional xsd:dateTime |
| title | schema:headline | Optional string |
| text | schema:articleBody | Nonblank Markdown string, which the shape requires. An entry without words, such as one of only photos, is stored as `NO_WORDS` ("(No words)") and read back with an empty `text` |
| tags | schema:keywords | String set, trimmed, deduplicated and sorted |
| mood | journal:mood | awful, bad, okay, good or great |
| location | schema:locationCreated | Optional location-name literal |
| weather | journal:weather | Optional string |
| images | schema:image | HTTP(S) IRI set |

The health and social federation sectors do not define a personal-journal entry. `diet:mood` in the health-diary nutrition vocabulary denotes a clinical symptom concept, so it does not substitute for a journal mood rating. This package defines only Entry, mood and weather. The profile narrows schema.org: the location is a literal, photos are HTTP(S) links and body text is required. All datatype, cardinality and enum accessors are generated; `src/model.ts` is a small facade that rejects invalid required data before publishing.

## Exact divergences

`validateEntry` retains a friendly error for invalid moods because the generated optional-enum writer otherwise drops them silently. Invalid image links also raise a validation error, using the generated image accessor's guarded membership check; valid links keep generated normalisation and deduplication. `serializeEntry` (including store saves) writes both `journal:Entry` and `http://schema.org/CreativeWork` explicitly, so readers need no ontology inference. The generator has no extra-write-type configuration, so the facade adds the standard type through the generated wrapper's `types` accessor. Reads still accept entries carrying only `journal:Entry`; the exported `entryEntity` remains the unmodified generated API. These behaviours are pinned in `test/compatibility.test.ts`.

The `n3` dependency supplies the facade's `DataFactory` and the `Store` type imported by generated declarations. `@rdfjs/types` supplies their `DataFactory`, `DatasetCore` and `Term` types. Both remain declared for consumers of those declarations.

## Pod persistence

```ts
import { openJournal } from '@jeswr/solid-journal';
const journal = await openJournal(authenticatedFetch, storageRoot, ownerWebId);
await journal.initialize();
const entry = await journal.save({ created: new Date(), text: 'A little time to think.', mood: 'good' });
const entries = await journal.list();
await journal.save({ ...entry, text: 'A little more time to think.' }, entry);
```

`createJournalStore(storage, typeIndex, ownerWebId, authenticatedFetch)` accepts public SDK interfaces for tests. The returned store has `initialize`, `makePrivate`, `list`, `read`, `save`, `remove`, `attach` and `photo`, with its authoritative `container` URL. `read(url)` verifies folder and entry privacy and returns that entry with its observed ETag, without listing other entries; missing, empty or malformed records reject. Real sessions use `createPodClient` discovery. An explicit `solidFixture: true` option on `openJournal` supports injected LDP fixtures that lack storage-discovery metadata; it does not bypass access checks. It must come from trusted application configuration.

`list({ onPrivacySkip, onProgress, onlyChanged })` reads the entries written last first. `onProgress` is called as each arrives, once the folder has passed its check, so a long journal can show its first page at once. `onlyChanged` lists the folder and checks it again, but reads (and checks the access of) only entries whose modified time differs from the last listing's; use it to catch up after a save or a notification, and a plain `list()` when opening. `photo(url)` shares folder policy reads between photos asked for within five seconds.

The repository creates an empty `journal/` container, seals it owner-only through `@jeswr/pod-access/roles` (only a folder it just created, or the user's explicit `makePrivate()` repair), verifies it with the shared fail-closed `checkOwnerOnly` from `@jeswr/pod-access` and registers Entry in the **private** Type Index. Journal has no verifier of its own: the shared one reads the raw effective WAC or ACP policy of the folder (and of every entry before it is read, written or deleted) including inherited ancestors, and refuses untyped WAC rules, non-canonical targets, unrepresentable modes, a looser inherited parent ACL and anything it cannot verify. Reopening an existing folder only verifies it: a folder that already exists is never rewritten, and one that inherits owner-only defaults is accepted without writing an ACL. Shared containers surface `JournalPrivacyError.canMakePrivate`; an explicit `makePrivate()` choice seals only this folder using a conditional owner-only snapshot and then verifies it again. Unreadable or unverifiable policies are refused. ACP pods are supported when the caller passes a trusted `acpDialect` (`"css"` or `"ess"`, from deployment configuration) to `openJournal` or `createJournalStore`; without it they fail closed. LWS provisioning is refused. Listing verifies the container once, then loads at most twelve entries concurrently. Entries are read alongside the folder and per-entry checks, and returned only once those pass. `initialize({ opening: true })` reads that first listing together with the folder check and leaves Type Index registration to `register()`. A shared/unverifiable entry is skipped only when `list({ onPrivacySkip })` can report it; otherwise listing throws to avoid incomplete exports. Editing, deleting and photo reads also check privacy. No sharing API is exposed. Access checks and content writes are separate HTTP operations; they cannot prevent another authorised client from changing access between them. The browser demo records ACLs but does not enforce authentication.

The Type Index SDK owns profile/preferences/index updates. As in its contract, those private index destinations must inherit owner-only access from pod provisioning. Registration never grants access to journal content. The journal's own access checks fail closed independently of discovery hints.

Each entry is one Turtle resource. Reads and writes have a 16 MiB limit per entry. Empty placeholders from interrupted creations are ignored; nonempty malformed entries fail the listing so exports never silently omit them. Edits/deletes require observed ETags and propagate conflicts. Retrying a failed new save with the same input object recovers a committed write whose response was lost, using its retained server-returned URL. Listing follows every storage page and returns newest-first data; Suite's timeline renders it incrementally. Search, statistics and export use the whole successfully loaded collection. Edits replace the entry document's generated fields; preservation of unrelated annotations is deferred.

Photos use the existing storage client and stay inside journal storage. JPG, PNG, GIF and WebP are accepted up to 10 MiB each; SVG is refused. Reads return authenticated blobs for local object URLs. Removing a reference or deleting an entry does not delete photo binaries, since another entry may refer to them. Export is a single Markdown document with entry dates, optional metadata and pod photo links; it does not embed binaries.

Statistics use explicit IANA time zones (UTC by default). Streaks count unique written days, ignore future dates and allow a current streak to end yesterday. On-this-day matches exact month/day in earlier years, including leap day. Excerpts are plain text and never executable HTML. Word counts count Unicode words, contractions and hyphenated words.

Suite's pending writes and failed drafts remain in the current tab for retry/download. They are not a durable offline outbox. Daily reminders, ZIP export, durable drafts, network pagination for large journals, photo cleanup, other access-control protocols and document-annotation preservation are follow-up work.

Agent maintenance guidance: keep complete policy checks alongside role checks, since role projections omit partial grants. Keep all access verification when adding another storage protocol. Generated files remain byte-reproducible through the drift test. See [SKILL.md](SKILL.md) for package maintenance guidance.
