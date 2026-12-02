<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Brief 60-39 report

The spec and explorer now use the paper’s five inbound and five outbound check names. Outbound Mandate includes spending, rate and step limits. Step-up authorization holds the exact action for the principal or an approver named in the mandate. The trust anchor store describes direct trust and the frameworks and registries consulted, with keys held separately by the identity verifier.

The reference architecture maps the ten named checks to all eleven trace IDs. The explorer shows the more severe recorded verdict from `mandate` and `limits-approval` on the Mandate row and lists both sub-results in its tooltip. The trace IDs and conformance clause IDs retain their original values.

The engine import completed after the catalogue sorter was updated to accept mortgage runs outside its curated list. The import brought in a newer set of recordings, so the final catalogue and run manifest were regenerated for the checked-in recordings. The ignored bundle was removed. The wording scan found legacy names in 166 checked-in explorer trace files, whose recorded captions and payloads were preserved. The scan found zero matches in the spec or maintained explorer text.

## Verification

- Explorer `pnpm test` passed all 108 tests, including both five-row gates, the recorded `limits-approval` failure, and the eleven-ID table.
- `node scripts/check-agent-layers.mjs` and `git diff --check` passed. Fixture generation in a temporary directory preserved all eleven trace IDs.
- The requested Biome command reported 557 errors, the same total as the starting commit. The comparison of changed files found zero added diagnostics.
- The full workspace gate stopped at `@jeswr/suite-native` because TypeScript could not resolve `@capacitor/core`.
- The final diff is limited to the agent spec and explorer source and data. Packages, guard scripts, explorer recordings, paper and media match the starting commit. All changes are in the working tree.

## Brief 60-39b — identifiers first

<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39b) -->

| File and section reordered | Change |
|---|---|
| `00-overview.md`, The documents and How the layers and the checks fit together | The document map and accompanying property list start with identifiers and use Derived data and inference for provenance. The layer lists in the right column follow property order. |
| `01-core.md`, The eleven layers | Identity leads the table. The old gap numbers are dropped from the row labels. |
| `20-baseline.md`, The Answerable baseline, What it does not give, and The entry configuration | Both configuration tables and the list of alternative suites follow the property sequence. |
| `50-requirements.md`, Words used here and in existing standards and What each layer reuses | The terminology rows and standards table follow property order. The standards table gives provenance its own PROV-O row. |
| `data/model.json`, `layers` and `requirements.terms`; `js/views.js`, Layers and Evaluation; `js/explore.js`, Configuration | Layer rows, badges, selectors, configuration labels and opened-file configuration use property order. Transport and data access follow the property layers. Settlement remains under commitments. Provenance is carried by the message and has no configuration selector. |
| `js/requirements.js`, Words we use and the standard words | The view uses the reordered terminology in `data/model.json`. |
| `js/specs.js`, specification navigation; `js/conformance.js`, Reference implementation requirements | The shared document order in `js/util.js` places the ten property documents before bindings. The matrix orders the documents for which it has requirements. |
| `js/usecases.js`, Beyond the baseline | Suite chips follow layer order when rendered. |

| Candidate left alone | Reason |
|---|---|
| `00-overview.md`, check rows and gate summary; `01-core.md` §§5 and 9; `02-reference-architecture.md` §§2 and 6; `03-derived-data.md` §6; `04-unstructured-content.md` §§3–4; `tours/intro.json`, gate stops; `data/model.json`, gate arrays; explorer gate diagrams and inspector | These follow execution order or describe gate verdicts. |
| `00-overview.md`, message summary; `01-core.md` §4; `05-model-and-wire.md`, model and wire examples; `data/model.json`, `message.layers`; `js/views.js`, Message; `js/explore.js`, packet, raw trace and check references | These show message structure, wire fields or recorded evidence and citations. |
| `03-derived-data.md` §10; `10-transport.md` through `19-accountability.md`, suite tables; `30-profile-mortgage.md`, Variants under other suites; `40-conformance.md`, scenario coverage tables | These catalogue mechanisms, variants and scenarios. The comparable properties in the derived-data mechanism table already appear in relative order. |
| `35-use-cases.md`, Coverage; `data/use-cases.json`, `stress` and `suites`; `js/usecases.js`, gate check chips and coverage bars | Coverage counts gate checks. The generated data supplies gate check references and suite maps, and the renderer orders the suite chips. |
| `50-requirements.md` §§2–4 and §7; `data/model.json`, `requirements.owaspAgentic`, `requirements.added` and `requirements.sources`; `js/requirements.js`, Where chips | These follow risk IDs, requirements, open issues, source lists or supporting references. |
| `data/roadmap.json` and its view; `60-evaluation.md` and Evaluation matrix; `data/scenarios.json`, `data/scenario-runs.json`, and evaluation data; explorer top navigation, final tour stop, `index.html` and `README.md` | These list work phases, benchmarks, scenarios, configurations or site sections. |

Explorer `pnpm test` passed all 109 tests. The bundled-view regression checks the complete property sequence in the overview, Specs navigation and standards table, plus the corresponding conformance groups, Layers rows, Explore controls, Requirements terms and use-case chips. The agent layer guard and `git diff --check` passed. The full workspace gate stopped at `@jeswr/app-shell` because TypeScript could not resolve `react`, `react/jsx-runtime` and `lucide-react`.
