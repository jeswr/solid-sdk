<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
<!-- AUTHORED-BY Codex GPT-6 (Brief 60-39c) -->
# Answerable agent explorer

A no-build static site that replays `agent-trace/0.1` traces of software agents handling a mortgage request: every message, every inbound and outbound gate check, every decision. Each gate has five named checks. Outbound Mandate includes the limits verdict from the trace. The gate can hold the exact action for step-up authorization by the principal or a designated approver, as the mandate allows. The site also explains the reference architecture, the verifiable message, the spec layers and profiles, the requirements, the specifications and the roadmap.

- Run: `node scripts/bundle-data.mjs` once, then `python3 -m http.server` and open `http://localhost:8000/`, or serve the folder from any static host. No dependencies or external network calls. Trace loading needs HTTP; browsers block `fetch` from `file://`.
- Data: `node scripts/bundle-data.mjs` (or `pnpm run bundle`) writes `data/bundle.js` (metadata and trace summaries) and one JSON document per trace in `data/traces/`, from `data/model.json`, `data/scenarios.json`, `data/roadmap.json`, `traces/*.json`, `tours/*.json` and `../../docs/specs/agent/*.md`. It includes optional requirement matrices from `../../packages/agent-reference/conformance/*.json` or a local copy in `data/conformance/`. Rerun it after any change to those files.
- Real traces require a scenario run manifest. `pnpm run import` refuses standalone `aa-trace-*.json` recordings, which lack the scenario result needed for the index. Use the engine import command below with the corresponding manifest.
- Fixtures: `node scripts/make-fixture.mjs` writes development traces marked `generated.core: "fixture"`; it never overwrites a real trace.
- Links: the URL hash holds the state, for example `#/explore?scenario=mortgage-core&config=baseline&step=5&level=checks`; add `&play=1` to play and `&present=1` for a recording view.
- Navigation: every link and control goes through `AX.go` (js/util.js). The page routes from its own copy of the hash and mirrors it to the address bar, so it also works inside a framed viewer that passes only a plain `#name`.
- Hosted copy: `node scripts/build-artifact.mjs <out-dir>` writes a copy whose `index.html` has no document skeleton, for hosts that add their own.
- Specifications: `../../docs/specs/agent/`. Profile IDs in `data/model.json` must match the layer documents.

## Brief 30

The page loads a metadata index in `data/bundle.js`. Explore fetches the selected
`data/traces/<scenario>--<configuration>.json` by relative URL through `AX.loadTrace`.
In-flight and completed loads share a memory cache. Loading and retryable errors are
visible; navigating away prevents a late response from repainting the view. The matrix,
catalogue, architecture and requirements links use summaries computed when bundling,
so they do not fetch event data. Tours wait for the selected trace before placing a stop.
Publish the per-trace files beside the page, preserving their relative paths.

From this directory, refresh the recordings from the reference artifacts in the same checkout.

```sh
python3 scripts/import-engine-runs.py ../../packages/agent-reference/traces ../../packages/agent-reference/scenario-runs.json
```

The import refreshes the run manifest, catalogue and recordings. It leaves the
catalogue spec alone: run `python3 scripts/use-cases.src.py` to regenerate
`docs/specs/agent/35-use-cases.md` as well. The bundler requires every runnable
reference path in the explorer index, recordings and catalogue, and refuses an
indexed path the reference no longer runs unless its recording is a development
fixture. The import records the sha-256 of each source trace and linked table in
`data/scenario-runs.json`; the bundler hashes the reference's traces and refuses a
recording whose source changed since it was imported (re-import with the command
above), then compares the restored events with the corresponding reference outline
before writing a bundle. It also refuses an empty reference manifest (test fixtures set
`AX_ALLOW_EMPTY_REFERENCE=1`), fixture recordings in a public build (`AX_PUBLIC=1`), and
catalogue runs with no recording. The explorer's gate depends on
`@jeswr/agent-reference`, so a reference change runs these checks before it merges.

The explorer copy replaces attachment base64 `bytes` longer than 2 KB (2048 bytes)
with `null` and `bytesOmitted: true`, retaining `digest`, `mediaType` and `byteLength`.
The inspector explains the omission and points to the engine repository's full trace.
Smaller attachments are unchanged. Repeated objects and long strings are stored once
within each trace and restored before any view reads them. Packet `jsonld` and `rdf`,
checks, decisions, reasons, captions, and settlement `objects` and `facts` remain exact,
apart from the stated attachment-byte omission. This shrinks the published copy while
leaving the engine record untouched.

The explorer includes **336 recorded runs**. Both static build scripts print the
total bytes, file count and largest file.
Run regression checks with `pnpm test` (Node 24 and Python 3).
