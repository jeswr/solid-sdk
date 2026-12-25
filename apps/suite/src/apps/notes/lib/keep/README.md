<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# Google Keep Takeout drafts

`parseKeepNote(json: string)` parses one serialized note object and returns
`{ draft, warnings }`. `draft.body` is either `{ kind: "text", text }` or
`{ kind: "checklist", items: [{ text, checked }] }`. Lists win even when empty;
the displaced `textContent` is retained in a `TEXT_CONTENT_IGNORED` warning.
`textContentHtml` (and an item's `textHtml`) is carried as `html` and never rendered as it is:
the import plan rebuilds bold, italic, underline, strikethrough, links, headings and lists from
it (`rich-text.ts`), drops everything else, and falls back to the plain text whenever the words
of the two differ. Credentials in a link are removed.
Text and checklist whitespace is preserved. The parser never renders HTML, reads an
attachment, fetches a link, or writes to storage.

Omitted title/text/arrays default to empty, flags to false, colour to DEFAULT;
absent timestamps stay absent. Labels are trimmed, deduplicated with
`toLowerCase()`, and retain the first trimmed spelling and input order,
including one empty label. `colour` retains the recognized uppercase Keep
enum name. Unknown names produce DEFAULT and an `UNKNOWN_COLOR` warning.

Timestamps accept integer JSON tokens or decimal integer strings. A lexical
pass preserves numeric timestamp digits before JSON decoding, including escaped
property names; conversion uses BigInt. Exact microseconds must lie within
±8,640,000,000,000,000,000. ISO output truncates submillisecond precision toward
zero. Fractional/exponent spellings and malformed strings are rejected rather
than rounded. Boolean/null/array/object timestamps are wrong field types.

Annotations without a `url` are skipped; `title`, `description`, and `source` are optional
strings and remain plain text. Only valid absolute http(s) URLs without literal
whitespace, controls, or backslashes survive. Other destinations produce an
`UNSAFE_ANNOTATION_URL` warning. Accepted URLs retain their original spelling.
Attachment `filePath` and `mimetype` are required strings. Paths must be nonempty,
relative filesystem references with no leading slash/backslash, URI/drive
prefix, control characters, or `..` segment (either separator). References are
preserved without normalization or URL decoding; consumers must not treat them
as encoded URLs. No attachment content or MIME type is inferred.

`parseKeepBatch([{ fileName, json }])` returns one ordered result per input
entry: `{ index, fileName, ok: true, draft, warnings }` or
`{ index, fileName?, ok: false, error }`. Duplicate names are retained. Invalid
descriptors, sparse entries, and parsing failures are isolated; filename is
absent if it could not be validated. An invalid batch or a batch exceeding its
limit throws before entry access. Input objects/arrays are never modified.

All failures use `KeepImportError` with a machine-readable `code`; exception
messages contain no note content. Warnings intentionally contain their source
values for the importing caller to review, and must be handled as private text.

| Constant | Inclusive limit | Error on overflow |
| --- | --- | --- |
| `MAX_KEEP_NOTE_BYTES` | 1,048,576 UTF-8 bytes | `NOTE_TOO_LARGE` |
| `MAX_KEEP_LIST_ITEMS` | 2,000 raw items | `INVALID_KEEP_NOTE` |
| `MAX_KEEP_LABELS` | 200 raw labels, before deduplication | `INVALID_KEEP_NOTE` |
| `MAX_KEEP_BATCH_FILES` | 10,000 files | `BATCH_TOO_LARGE` |
| `MAX_KEEP_FILE_NAME_LENGTH` | 1,024 UTF-16 units per batch file name | `INVALID_KEEP_NOTE` |

Byte counting stops at the limit before JSON parsing. The pre-parse token scan
also counts the items of the top-level `listContent` and `labels` arrays, so
oversized collections are rejected before `JSON.parse` materialises them; file
names are length-checked before they are scanned; batch length
is checked before iterating files. Nonobject/malformed JSON, wrong types of known fields
and malformed Unicode fail with `INVALID_KEEP_NOTE`.
Invalid/out-of-range timestamps use `INVALID_TIMESTAMP`; unsafe attachment
references use `UNSAFE_ATTACHMENT_PATH`. Fields this parser doesn't know are ignored, because
Takeout adds new ones. These are plain TypeScript helpers with no dependencies.

The import planner optionally receives the selected folder’s files keyed by
relative path. It resolves each attachment relative to its JSON file and accepts
only the shared Docs image MIME types and 20 MB limit. Missing or unsupported
files remain in Takeout and are counted in the review. The folder import uploads
accepted images to `notes/media/` before creating the note, marking them
decorative because Takeout supplies no description. Descriptions can be edited
in Notes. Attachment-only notes are included when image bytes are available.
Choosing only JSON files cannot import the attachments. Takeout often names a `.jpeg` whose
file is a `.jpg` (or another picture type): the file with the same stem is used, with its own type.

`readKeepArchive` (`archive.ts`) reads the ZIP that Takeout gives, streaming it and unpacking only
Keep's notes and pictures: what is in a `Keep/` folder or, when there is none, the JSON files and
then the pictures beside files that read as notes. Photos from the rest of a full Takeout are not
unpacked. What is unpacked is limited to 512 MB in all; past that the dialog asks the person to unpack the ZIP and choose the Keep folder. Notes keep the dates Keep recorded; archived notes are created in the
archive.

Within one selection, duplicate detection compares the title, body, labels and
attachment paths and file sizes. Notes with different attachments are imported
separately. A note whose title, body and labels already match a note in Notes is
reported as "Already in Notes", also when it was imported before formatting was kept; the import leaves that note's images unchanged.

Deleting a note forever leaves its images in `notes/media/`. Orphaned images
stay there until someone uses Clean up unused images.
