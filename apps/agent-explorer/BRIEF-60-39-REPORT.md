<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Brief 60-39 report

This report’s approver wording is superseded by J46 (designated approver). Its trust-store wording is superseded by the J44 trust-roots draft.

The spec and explorer now use the paper’s five inbound and five outbound check names. Outbound Mandate includes spending, rate and step limits. Step-up authorization holds the exact action for the principal to approve. The trust anchor store holds the principal’s own list with pinned keys, the roots they accept, and lookup answers the inbound gate caches until they expire.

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

## Brief 60-39c — review fixes

<!-- AUTHORED-BY Codex GPT-6 (Brief 60-39c) -->

- **CORE-IN-19.** The gate asks the principal whether to add the sender’s key to their own list. Approval adds a scoped entry with an expiry and triggers a fresh check of the message.
- **CORE-OUT-7.** The gate builds the step-up authorization request shown to the principal. The approval is bound to the exact action by digest, expires, and can be used once. The payment exception keeps its original scope.
- **CORE-OUT-8.** A request for stronger approval goes to the principal in the form the receiver asks for.
- **UNS-14.** The principal or the named role in an organization decides. The record keeps the digest of what that person saw and decided.
- **TF-2.** Each entry in the principal’s own list names the party, its key, what it is accepted for, and until when. An entry can also block a party.

The architecture and explorer show the principal’s own list with pinned keys, accepted roots and lookup answers cached by the inbound gate until expiry. The identity suite again describes key lookup from the principal’s list and from trust framework answers. The mortgage walkthrough names the inbound Trust framework check at step 4 and outbound Accountability at step 14.

The wording scan found zero matches with the requested exclusions. Comparing 299 full clause texts against `e815a5caa` found 18 clauses with check-name or outcome-name updates. All 109 explorer tests, the agent layer guard, and `git diff --check` passed. The full workspace gate stopped at `create-solid-app` because TypeScript could not resolve `jose`.
