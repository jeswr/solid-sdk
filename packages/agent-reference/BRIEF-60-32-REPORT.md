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
