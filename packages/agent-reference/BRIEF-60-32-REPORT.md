<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32) -->
# Brief 60-32 report

## Changes

- Added the public compact trace types and schema, and exported `compactTrace`, `expandTrace`,
  `readTrace` and `TraceRecordError`. The writer interns the three permitted value positions
  using UTF-8 canonical JSON and sorted digest keys. The reader validates the table and all
  references before copying records, and can enforce an expanded-size limit. Canonicalization
  treats an ordinary `toJSON` member as data and rejects invalid JSON record values.
- Added the scenario writer's `--compact` opt-in after the principal-question rewrite.
  Default scenario output and recorder events retain the inline format.
- Errand now uses the package writer for downloads and hand-overs, preserving `droppedEvents`.
  Removed the first-copy lookup rules. The main thread loads the runtime lazily.
- The explorer verifies and expands compact local files and hand-overs before rendering any
  event. It uses Web Crypto and a 48 MB expanded-size limit.
- Added the published schema and the CF-13 through CF-17 text below. The prior schema remains
  available at its original path.

## Round-trip and size results

All 295 committed traces expanded to deeply equal JSON, including the largest five, all
scenarios, and traces with shared linked tables. Pretty-printed expansion matched 282 files
byte for byte. The remaining 13 repeat objects with the same canonical digest and different
member insertion order. The digest intentionally ignores that order, so the single record
retains the first occurrence's order. The test pins the exact affected files and verifies
deep equality for every trace. The committed traces, outlines and run manifest have an empty
git diff, and the regeneration guard passed.

| Input | Inline 0.1 bytes | Compact 0.2 bytes |
|---|---:|---:|
| Largest committed file, `mortgage-main--authority-mandate-credential` | 13,903,432 | 2,893,724 |
| Errand five-flow worker fixture, final checkpoint | 22,549,705 | 3,427,698 |

The corpus comparison uses two-space JSON and a trailing newline. The Errand comparison uses
minified UTF-8 JSON from the same worker-backed fixture. All five checkpoints opened through
the explorer's session hand-over and fit its hand-over budget. The largest checkpoint took
32 ms to compact on the worker message handler and 57 ms for the export call, including host
trace copying and transport, in the coverage run. The earlier 60-06h report measured
3,521,122 bytes for its final export under the former dropping rules, in a separate session.

## Verification

- Agent-reference compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  Package typecheck, schema export `--check` and `node scripts/check-no-trace-change.mjs` passed.
- The compact, trace schema, linked trace, labels and JSON-LD fixture Vitest files passed
  37 tests. The selected engine data-contract group passed 5 tests.
- Errand lint and typecheck passed. The first coverage run passed 247 tests and exposed
  an eager engine import in the startup bundle and the approval suite. After switching the
  export path to a lazy import, all 13 tests in the fresh bundle, approval and trace rerun
  passed. A clean `pnpm test --maxWorkers=1` then passed all 253 tests and the coverage
  thresholds.
- Explorer `node --test --test-isolation=none test/*.test.mjs` passed all 91 tests. Ran
  `git clean -fdXq apps/agent-explorer/data` afterward.
- The workspace duplication check passed.
- Biome lint at error level found no new diagnostics. The 39 errors in `explore.js` and the
  21 in `util.js` also occur on the baseline.
- Playwright could not start because binding the local Vite server returned `EPERM`.
  The worker-backed Vitest fixture exercised the same hand-over parser with session storage.
- Independent review and the proposed checkpoint-format follow-up remain open.

On the baseline explorer, both new local-open regressions failed. The old parser rejected a
valid compact session at the version check and gave that same version error for a compact
file whose expansion exceeded the limit. The legacy local-file and hand-over tests passed on
the baseline. The ordinary `toJSON` digest vector also failed with the old canonical serializer,
which bypassed key sorting for objects with that data member. The compact engine API and
schema are new in this change.

## Conformance text

Updated the schema row in section 1.

> | `schema` | `"agent-trace/0.1"`, or `"agent-trace/0.2"` for the compact form (1.1) |

Inserted after CF-6.

> ### 1.1 The compact form, `agent-trace/0.2`
>
> A long run repeats large values, above all the payment document that each check of a payment
> was run against. The compact form writes each such value once.
>
> A compact trace has `schema` `"agent-trace/0.2"` and may have `records`: a map from a key to
> a value. A key is `sha-256:` and the SHA-256 digest, in lowercase hex, of the value's
> canonical JSON (RFC 8785).
>
> | Place | Inline member | Reference member |
> |---|---|---|
> | An event | `settlement` | `settlementRef` |
> | A `packet` | `jsonld`, `context`, `rdf` and `attachments`, together | `documentRef` |
> | A part of a `packet` | `raw` | `rawRef` |
>
> - **CF-13.** A reference MUST appear only in the three places above, and its value MUST be a
>   key of `records`. A member with one of these names anywhere else is data.
> - **CF-14.** Before it uses any event, a reader MUST check that every key is the digest of
>   its value, that every reference has a record, that every record is referenced, and that no
>   place holds both the inline member and the reference. If a check fails, the reader MUST
>   refuse the whole trace.
> - **CF-15.** Expanding a compact trace replaces each reference with its record and gives an
>   `agent-trace/0.1` trace. A compact trace is evidence of exactly what its expansion is
>   evidence of. CF-1 to CF-9 apply to the expansion.
> - **CF-16.** A writer MUST produce a compact trace only by replacing values in a complete
>   trace. It MUST NOT leave out an event or a value. So that CF-4 holds, it replaces every
>   value in the three places whose canonical JSON is 256 bytes or longer, and writes
>   `records` in key order.
> - **CF-17.** A reader that takes a trace from an untrusted source MUST work out the expanded
>   size before it expands, and MUST refuse a trace over its limit.
>
> A reference shows that an event and a record belong together. Like the rest of a trace, it
> does not show who wrote the file.

## Review fix (60-32b)

<!-- AUTHORED-BY Codex GPT-6.2 Sol -->

This section supersedes the original digest and round-trip results above.

1. **Existing digests.** Restored `src/core/canonical.ts` byte for byte from main. The
   compact writer and package reader use the existing canonical bytes, and the explorer
   mirrors them for JSON data. The shared digest vector failed against the reviewed code
   because it sorted an object containing a non-null `toJSON` data member. The replacement
   vector pins main's bytes and digest. Two other vectors cover lone surrogates, including
   the escaped member name that triggered the regression. Changing this behavior is a
   breaking digest change and belongs in the separate decision the lead will file.
2. **Duplicate JSON members.** Added `readTraceText` at the package root and host entry
   point. It uses the wire strict JSON checker and measures the original UTF-8 bytes.
   Explorer file import and hand-over reject duplicate names before hashing. Regressions
   for duplicate `schema`, escaped-equivalent record members, and reference fields failed
   against the reviewed code. Errand sends text to the explorer and has no production
   trace-text reader of its own. Its five-flow test also reads the exported text through
   `readTraceText`.
3. **Explorer limits.** The compact decoder caps the record table at 20,000 entries
   before hashing. The JSON-LD inspector checks 100 container levels before parsing text
   for display and keeps the RDF pane available. The previous decoder failed the
   record-count and nested JSON-LD tests. The local import limits still allow 12,000,000
   file bytes, 48,000,000 bytes with expansion, 20,000 events, and a maximum outer depth
   of 100 with the root at depth zero. The expansion test observes the clone function
   and fails if a record is copied before the budget check. An in-memory mutation that
   cloned during reference accounting triggered the assertion.
4. **Package limits.** Both versions default to 128,000,000 bytes, including the input
   bytes and each resolved occurrence, and 100 input container levels including the root.
   Callers can raise `maxExpandedBytes` and `maxDepth`. The reviewed reader failed the
   default expansion-bomb, oversized 0.1, and pre-hash depth regressions. The bound covers
   the committed corpus and the five-flow Errand export with room for longer sessions.
5. **Record shape.** Both readers reject an own `__proto__` member at the root of any
   referenced object and enforce the allowed settlement and document members. The
   installed strict-object schema alone accepted the correctly hashed packet document
   with an extra own `__proto__` member. Added correctly hashed wrong-settlement and
   wrong-document fixtures in the engine and a wrong-settlement fixture in the explorer.
   The wrong-settlement regressions failed against the reviewed code. A verified 0.2
   settlement containing markup also exercises the explorer's escaping sink.
6. **Byte-for-byte expansion.** A repeated digest is reused only for an occurrence with
   identical `JSON.stringify` bytes. The writer also leaves a packet document group
   inline when it spans other members. The focused member-order regression and the
   corpus byte comparison failed against the reviewed code. All 295 committed traces
   now expand to their exact original bytes, including the trailing newline.

### Verification

- Agent-reference compile, schema export check, typecheck, and trace regeneration guard
  passed. The 17 compact tests, 142 label, JSON-LD fixture, wire and ledger tests
  (including strict JSON tests), and 5 engine data-contract tests passed.
- Errand lint and typecheck passed. All 253 tests and coverage thresholds passed,
  including the five export checkpoints and their hand-overs.
- All 96 explorer tests passed. Removed ignored explorer data generated by the suite.
- The app duplication gate passed. Error-level Biome reported the same 21 diagnostics
  in the explorer's `util.js` as the baseline.

## Review fix (60-32b)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32b) -->

This pass addresses the Fable review of merged PR #732.

1. **Expansion budget.** The engine and explorer each charge the input's objects, arrays
   and primitive values plus the full node count of every resolved record occurrence. Both
   default to 2,000,000 nodes and retain their existing byte limits. Across all 295 committed
   traces, `salary-benchmark--baseline.json` had the most nodes, with 48,887 inline and a
   59,249-node charge after compaction. The largest file by bytes,
   `mortgage-main--authority-mandate-credential.json`, had 25,678 inline nodes and a
   28,456-node charge after compaction. The engine and explorer tests each construct the
   million-empty-object record with 40 references and assert refusal before the first hash
   or copy. A separate process with a 256 MiB V8 old-space limit refused the probe in
   2.23 seconds at 493 MiB peak RSS in the engine and 0.36 seconds at 301 MiB peak RSS in
   the explorer. An explicit-limit test pins the count for nested containers and primitives
   and the charge for each repeated occurrence.
2. **Settlement shape.** The writer and engine record verifier share the settlement predicate.
   Writing a settlement that fails it raises `TraceRecordError` at the event's settlement
   path. The writer tests first validate the inline form, then assert refusal for an extra
   settlement member, an extra settlement object member, and a non-string origin. The
   corpus test compacts and reads back every committed trace byte for byte.
3. **Undefined object members.** The writer omits undefined object members when preparing a
   record. The test checks the stored values and digest keys for raw and settlement records
   against their JSON round trips, including members inside arrays of objects.
4. **Linked views and compact integrity.** `readTrace` and `readTraceText` share the linked-view
   validation in `traceFileSchema`. An optional `resolveLinkedTable` lookup supports the
   committed traces that name external tables. `traceFileSchemaWithLinkedTable` reuses the
   CF-14 verifier for compact inputs, and the corpus test parses every file through it.
   The tests reject missing linked views from both versions and reader entry points, and
   reject wrong digests, missing records and unused records through the schema.
5. **Expansion input shape.** `expandTrace` uses the reader's shape validation. The tests
   assert a typed error for a null event and for a packet with null layers.
6. **Nesting.** Both JSON text readers accept 100 containers including the root and refuse
   101. The engine also pins that boundary on its parsed-value entry point.

### Conformance wording

> - **CF-15.** Expanding a compact trace replaces each reference with its record and gives an
>   `agent-trace/0.1` trace. A compact trace is evidence of exactly what its expansion is
>   evidence of. CF-1 to CF-9 apply to the expansion. Compacting and expanding MUST preserve
>   the original JSON serialization, including member order. A reader MUST bound expansion
>   by materialised size, including every resolved occurrence.
> - **CF-16.** A writer MUST produce a compact trace only by replacing values in a complete
>   trace. It MUST NOT leave out an event or a value. So that CF-4 holds, it replaces every
>   eligible value in the three places whose canonical JSON is 256 bytes or longer, and
>   writes `records` in key order. When a key already has a record, a writer MUST leave
>   the occurrence inline unless its `JSON.stringify` bytes equal the stored record's.
>   The packet document group remains inline if its members are separated by other members.
>   A writer MUST refuse to compact a settlement that would be invalid as a settlement record.
>   The writer omits object members with JavaScript `undefined` values, as `JSON.stringify` does.
> - **CF-17.** A reader that takes a trace from an untrusted source MUST work out the expanded
>   size before it expands, and MUST refuse a trace over its limit. The calculation MUST
>   account for each object, array and primitive value that expansion would materialise.

### Verification

- Agent-reference compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  Typecheck, schema export check, and the trace regeneration guard passed. The guard's
  built-in scenario runs use `--no-linked`. The Vitest corpus and linked trace tests checked
  the committed shared tables and the linked writer separately.
- All 68 agent-reference tests passed across the compact, corpus, conformance matrix,
  linked trace and trace schema files with one worker and a 2,048 MiB V8 old-space limit.
- All 98 explorer tests passed. Removed the ignored test data afterward.
- All 7 Errand trace tests passed, including the five-flow export and hand-over. The
  worktree lacked Errand's local dependency links, so this run temporarily linked
  already-installed dependencies from the adjacent worktree and used this worktree's
  freshly compiled agent-reference.
- The agent layer guard, app duplication gate, error-level Biome lint and `git diff --check`
  passed. The committed trace, outline and manifest files have an empty diff.

## Re-review fix (60-32c)

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c) -->

1. **Writer budget.** The writer starts with the inline trace's size and charges the
   references, newly stored records and resolved occurrences as it interns values. It
   leaves a value inline when the next charge would exceed the default limits. The
   scenario writer serializes compact files without indentation or a trailing newline
   so the encoded bytes match the writer's calculation. The million-number raw array
   and a separate 64 MB UTF-8 raw value both stay inline and round-trip byte for byte.
2. **Expansion depth.** The engine and explorer check each record at its destination
   before hashing or copying. The raw-record regression accepts 100 container levels
   and refuses 101, even though both compact inputs fit within the encoded depth limit.
   The engine regression fails on the parent commit, which accepts the 101-level result.
3. **Pre-parse node budget.** The engine and explorer count containers and scalar
   values during the duplicate-member scan. The engine also checks numeric finiteness
   during the scan, eliminating the reviver. Prototype-named data members still follow
   the existing inline and record rules. The generated inline-file regressions verify
   refusal within three seconds and assert that the full JSON parse is never called.
   In a separate 256 MiB V8 old-space process, a 24 MB probe was refused in 247 ms by
   the engine and 150 ms by the explorer's JSON decoder.
4. **Inline settlements.** The writer applies the settlement predicate after checking
   eligibility and budget. The short `{ suite: "x402", extra: 1 }` settlement stays
   inline and round-trips. The existing invalid-record settlement tests still pass.
5. **Linked-table schema.** The schema checks node and byte budgets before the Zod
   shape parse and deducts the encoded bytes from the expansion budget. It returns the
   original verified compact value, including an extension packet layer whose reference
   would otherwise be stripped. A separate test verifies that the linked table resolver
   is never called for an over-budget input.
6. **Explorer local traces.** File imports and session hand-overs reject references
   to missing linked views when the inline table is absent. Both formats are covered.
   The successful local import test supplies the committed shared views inline.

### Conformance wording

> - **CF-16.** A writer MUST produce a compact trace only by replacing values in a complete
>   trace. It MUST NOT leave out an event or a value. So that CF-4 holds, it replaces every
>   eligible value in the three places whose canonical JSON is 256 bytes or longer, and
>   writes `records` in key order. When a key already has a record, a writer MUST leave
>   the occurrence inline unless its `JSON.stringify` bytes equal the stored record's.
>   The packet document group remains inline if its members are separated by other members.
>   A writer MUST leave a value inline if replacing it would exceed the reader's default
>   size or nesting limit. A writer MUST refuse to compact a settlement if it would otherwise
>   replace it with a reference and the value is invalid as a settlement record.
>   The writer omits object members with JavaScript `undefined` values, as `JSON.stringify` does.
> - **CF-17.** A reader that takes a trace from an untrusted source MUST work out the expanded
>   size before it expands, and MUST refuse a trace over its limit. The calculation MUST
>   account for each object, array and primitive value that expansion would materialise.
>   A text reader MUST check the input node count before parsing the full JSON document.
>   A reader MUST apply its nesting limit to both the input and the expanded trace,
>   including each record at the depth where it is placed.

### Verification

- Agent-reference compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
  Typecheck, schema export check and the trace regeneration guard passed.
- All 99 trace, conformance and settlement HTTP tests and all 102 wire and ledger tests
  passed with one Vitest worker and a 2,048 MiB V8 old-space limit. All 295 committed traces
  expanded to their original bytes through both the object and text paths.
- All 101 explorer tests passed. Removed the ignored explorer test data afterward.
- Error-level Biome passed on all changed code and JSON files, including the formatted
  explorer JavaScript. The lint cleanup in `util.js` addressed its existing diagnostics.
  The agent layer guard, app duplication gate and `git diff --check` passed.
