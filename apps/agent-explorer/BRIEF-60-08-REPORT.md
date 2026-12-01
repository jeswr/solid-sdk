<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-08) -->

# Brief 60-08 report

Explore opens local files in the browser and consumes same-tab session handovers from
`#/explore?local=session`. The Errand writer should store the serialized trace under
`agent-explorer:local-trace`, exported by Explore as `AX.LOCAL_TRACE_SESSION_KEY`.
Explore removes the stored value before validating it, including when the trace is invalid.

Local validation checks the trace schema, event fields used by the views, a 12,000,000-byte
UTF-8 limit, a 20,000-event limit, and a JSON nesting limit of 100 levels. Local runs show
their own configuration and provenance, and the phone replays recorded chat. Inline RDF
tables work with local traces. The local replay stays in page memory, so reloading its hash
returns to indexed Explore with a note.

## Files changed

- `js/util.js` shares trace preparation between indexed and local replay and validates local inputs.
- `js/explore.js` adds the file picker, session routing, local configuration, and reload fallback.
- `js/app.js` and `styles.css` show the local evidence banner, fixture label, and file controls.
- `js/linked.js` reuses the existing RDF table checks for inline data.
- `js/phone.js` renders recorded local chat without illustrative screens.
- `test/open-trace.test.mjs` and `test/fixtures/errand-session.json` exercise the local routes.
  The tests read the committed engine trace directly from `packages/agent-reference/traces/`.

## Verification

- `node --test --test-isolation=none apps/agent-explorer/test/open-trace.test.mjs` initially
  failed all eight new tests. The original explorer had no file control, local validation
  or replay, session consumption, or stale-hash fallback. All eight now pass.
- `pnpm --filter @jeswr/app-agent-explorer test` passed all 80 tests, including the existing
  indexed trace loading, retry, and linked RDF tests.
- A read-only sweep accepted 277 committed engine traces. Both
  `mortgage-main--authority-mandate-credential.json` and `mortgage-main--settlement-ap2.json`
  exceeded the required file limit.
- `pnpm exec biome check --diagnostic-level=error` passed for `js/linked.js` and both new test
  files. Across all changed source and fixture files, Biome reported 110 existing errors
  against 114 on `HEAD`, with no new diagnostics.
- `git diff --check` passed.

## Remaining work

- The Errand-side handover button and its test belong to the Errand lane. The reader has
  fixture coverage. The end-to-end handover from Errand awaits that lane's implementation.
- The optional Playwright smoke check could not start Chromium. The lane sandbox rejected
  a browser startup syscall with `Operation not permitted`.
- The full-workspace gate was omitted because it can build `agent-reference`, which regenerates traces.

A proposed tracker bead would clear the existing Biome errors in the explorer's classic
scripts and stylesheet.

Changes are uncommitted.
