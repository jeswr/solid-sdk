---
name: solid-health
description: Use when writing or reading imported health-sector observations, recording doses of a medicine taken or skipped or the times it is due, selecting clinical codes and QUDT or UCUM units, choosing metric/month document paths, or regenerating the health measurement model.
---
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# Health observations

Read README.md before changing the write profile: it lists every difference from the sector source of
truth, ../solid-federation-vocab/sectors/health/health.shacl.ttl. The model is the Concord release
pinned in `codegen/concord.json`. Change the model in Concord and pull the release with `pnpm run concord pull <release>`; never edit
`codegen/concord/`, `codegen/ontology.ttl` or `codegen/shapes.ttl`.
Use buildObservation and parseObservations; never handwrite domain accessor classes
or model manifests. HealthObservation, HealthCode and HealthInstant are generated
constructor aliases. Keep the facade's patient locality, unit policy and explicit
lexical timezone check. Do not widen the profile to conceal a generator gap.

Use code for source field codes and loincCode only for real LOINC codes. Schemes are
coding systems, never source field identifiers. Preserve document-local patients;
account exports do not identify the pod owner. Generic HRV/VO2max use Observation
and UCUM strings; do not invent sector classes or unverified QUDT IRIs.

Use buildDose and parseDoses for one dose of a medicine, a schema:ConsumeAction with a DOSE_STATUS.
What they read and write has to stay what the suite Health app stores in health/doses/<YYYY-MM>.ttl;
test/dose.test.ts has those triples. Link addresses are read as written, never respelled.
Use buildSchedule and parseSchedules for one time of day a medicine is due, a schema:Schedule that the
medication record has as a part; test/schedule.test.ts has the triples the app stores.
Replace older vocabulary addresses with canonicalize before parsing.

Keep monthlyDocumentPath compatible with health/observations/<metric>/<YYYY-MM>.ttl.
parseObservations throws on document/candidate budget exhaustion and returns only
valid generated projections. The focus adapter must return original raw quads;
never reconstruct sanitized field values before validation.

Changes to inputs require pnpm run codegen and the byte-for-byte drift test. Never
edit src/generated. Read ../federation-codegen/SKILL.md before changing the profile
or config. Run lint, build, typecheck and test, then lint:root. Keep Garmin's fixture
expectations unchanged except for explicitly documented, tested behavior changes.
