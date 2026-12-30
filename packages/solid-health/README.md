<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# @jeswr/solid-health

Generated health-sector model for observations imported from devices and applications, and for
doses of a medicine, taken or skipped, and the times it is due. Experimental,
AI-authored. This package is not securityCritical. The generator and model-runtime own the
accessors, RDF datatype guards, cardinalities and linked-node class checks.

```ts
import { buildObservation, HEALTH, loincCode, monthlyDocumentPath, parseObservations } from '@jeswr/solid-health';
const at = new Date('2026-06-01T00:00:00Z');
const path = monthlyDocumentPath('steps', at); // health/observations/steps/2026-06.ttl
const store = buildObservation(`https://pod.example/${path}#import-2026-06-01`, {
  type: HEALTH.Steps,
  ...loincCode('55423-8', 'Steps'),
  measuredValue: 1000,
  unitCode: '1',
  dateTime: at,
});
const observations = parseObservations(store);
```

`code(value, display?)` makes a source code without a scheme. `loincCode(value, display?)`
adds the real scheme `http://loinc.org`. Source field names must never become scheme IRIs.
QUDT units are limited to M, SEC and BEAT-PER-MIN from the sector's imported slims,
plus NUM used by the existing Health/Garmin importers;
UCUM strings cover other quantities. Heart rate, steps and sleep default to their sector
units, whose required membership is checked by the generated subtype models. Generic
observations permit a UCUM unit without a QUDT IRI.

The model is a release of the Health readings ontology made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/`
and pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md). It is an application profile: every
class and property comes from the health sector and its core, OWL-Time, QUDT, schema.org, Dublin Core
or RDF Schema, and the ontology says only which of them this package's files need, and in what form.
To change the model, change it in Concord, pull the release, then run
`pnpm run codegen --update-lock`. Never edit `codegen/concord/`, `codegen/ontology.ttl` or `codegen/shapes.ttl`.

For readings imported from devices and apps, it is stricter than
`solid-federation-vocab/sectors/health/health.shacl.ttl`, which it does not replace:

- Only observations, their heart rate, step count and sleep kinds, codes, the person and the moment
  are included, with vital signs named only as the parent of heart rates. The sector's other shapes
  (records, clinical entries and acts, vital signs, conditions, medication and immunization) are left
  out. Doses and schedules only belong to a medication record.
- An observation still needs a code, a patient and a time, but exactly one of each, as a link to
  something in the same file that is checked too. The patient is a document-local `#subject` typed
  `core:Person`. Importing an account establishes no link to the pod owner's WebID.
- `health:value` is exactly one `xsd:decimal`. The sector leaves the datatype open.
- The time is a `time:Instant` (`kind` in `codegen/concord.json`), where the sector also allows an
  interval. It is still typed `time:TemporalEntity` too. Daily step and sleep summaries use an
  instant; stage and window details remain source notes.
- `time:inXSDDateTimeStamp` holds an `xsd:dateTime`; see below.
- A QUDT unit is optional and one of four: `unit:M`, `unit:SEC` and `unit:BEAT-PER-MIN`, which the
  sector imports, and `unit:NUM`, which the Health and Garmin importers use. The list stands in for
  the sector's `qudt:Unit` class, so files don't describe units. The UCUM code, advice in the sector,
  is required.
- A heart rate has to be in `unit:BEAT-PER-MIN`, which is advice in the sector. Steps have to be in
  `unit:NUM` and sleep in `unit:SEC`, about which the sector has no rule.
- A code needs exactly one `core:value`, as text with a visible character, where the sector asks for
  at least one value of any kind. A label is added and optional. The scheme stays optional but can only
  be LOINC (`http://loinc.org`), never a source's own field name; the sector asks for a described
  `core:IdentifierScheme`, as advice.
- `schema:name`, `schema:description` and `dct:source` are added and optional, to keep what the
  source said.
- The shapes of the three kinds of observation have only their unit rule; see
  [Generator gaps](#generator-gaps).

The timestamp path is `time:inXSDDateTimeStamp` with `sh:datatype xsd:dateTime`, matching
the existing suite Health app and Garmin output. The generator cannot map
`xsd:dateTimeStamp`; the facade additionally requires an explicit `Z` or `+/-hh:mm`
timezone and validates the original lexical form before converting it. OWL-Time gives the
property the range `xsd:dateTimeStamp`; the profile does not repeat or change that. This is an
application write profile, not a claim of full OWL datatype-range conformance.

`buildObservation(id, data)` writes a deterministic fragment plus `<id>-code`,
`<id>-time` and the document's `#subject`, and parses the result through the generated
composite before returning it. The exported HealthObservation, HealthCode and
HealthInstant constructors are aliases of generated per-node wrappers. A read-only
focus adapter lets the composite's fixed `#it` entry point query arbitrary observation
IDs: it delegates match queries to the original subject and returns original quads
unchanged. All cross-node guards see the original terms, including malformed or
ambiguous links. There is no handwritten model manifest or accessor implementation.

`parseObservations(dataset, maxObservations?)` scans explicitly typed Observations and
returns valid projections with `id`; invalid records are omitted. It throws before
returning partial results if the document exceeds 100,000 quads or 5,000 candidates
(the caller may lower the candidate cap). Runtime graph traversal has its own bounds.
It never fetches linked nodes. Generated optional root fields retain the runtime's
policy of dropping invalid optional values. Use the facade for validated writes;
raw generated setters may drop invalid values and do not establish graph conformance.

## Doses

```ts
import { buildDose, DOSE_STATUS, parseDoses } from '@jeswr/solid-health';
const dose = buildDose('https://pod.example/health/doses/2026-11.ttl#d1', {
  statement: 'https://pod.example/health/medications/pill.ttl#it',
  patient: 'https://pod.example/profile#me',
  status: DOSE_STATUS.taken, // or DOSE_STATUS.skipped, without a startTime
  scheduledTime: '2026-11-10T08:00:00Z',
  startTime: '2026-11-10T08:05:00Z',
  created: '2026-11-10T08:05:00Z',
});
const doses = parseDoses(dose);
```

A dose is a `schema:ConsumeAction`, as the suite Health app stores it. The sector has no term for one
occasion of taking a medicine, and none is minted here:

| Field | Property | |
| --- | --- | --- |
| `statement` | `dcterms:references` | the `health:MedicationStatement` it belongs to, exactly one |
| `patient` | `health:patient` | who it is for, exactly one |
| `medication` | `health:medication` | the medicinal product, optional |
| `status` | `schema:actionStatus` | `schema:CompletedActionStatus` (taken) or `schema:FailedActionStatus` (skipped), exactly one |
| `scheduledTime` | `schema:scheduledTime` | when it was due, optional |
| `startTime` | `schema:startTime` | when it was taken, optional |
| `created` | `dcterms:created` | when it was recorded, optional |

The three links lead to other files, so what they lead to is not checked, and the patient is usually the
pod owner's WebID rather than the document's `#subject`. They have to be `http:` or `https:` addresses
and are read exactly as written. That is checked in `src/dose.ts`, because the generator's
`"links": "http"` reads an address in the browser's spelling, which may no longer match the medication
record. As an optional value, an unusable `medication` is left out and the dose is still read.

As the app does, `parseDoses` leaves out a dose without a time: a taken one needs `startTime`, a skipped
one `created`, or either `scheduledTime`. Times need a timezone. `buildDose` refuses all of these, and a
`startTime` on a skipped dose. `parseDoses` has the limits of `parseObservations`. It is stricter than
the Health app, which also reads a dose with a repeated value, a time without a timezone or no patient,
so that a dose already taken is never shown as due.

Older addresses of the vocabularies (`https://w3id.org/jeswr/…`, `http://schema.org/`) are not read, for
doses or observations. Replace them first with `canonicalize` from `@jeswr/suite-vocab`, as the Health
app does when it opens a file.

In the profile the patient of a dose is a `health:Patient`, the sector's class for a person in care, and
not the `core:Person` of observations: the generator takes a class in one composite record only, and
`health:patient`, a link followed in observations, has to be one in doses too.

## Times a medicine is due

```ts
import { buildSchedule, parseSchedules } from '@jeswr/solid-health';
const morning = buildSchedule('https://pod.example/health/medications/pill.ttl#it-schedule', {
  time: '08:00',
  repeat: 'P1D', // every day, or P1W for every week
  timeZone: 'Europe/London',
});
const schedules = parseSchedules(morning);
```

A medicine due at several times a day has one `schema:Schedule` for each, linked from its
`health:MedicationStatement` with `dcterms:hasPart`: `<record>-schedule`, `<record>-schedule-2` and so on.

| Field | Property | |
| --- | --- | --- |
| `time` | `schema:startTime` | the time of day, `HH:MM` on a 24-hour clock |
| `repeat` | `schema:repeatFrequency` | `P1D` or `P1W` |
| `timeZone` | `schema:scheduleTimezone` | such as `Europe/London` |
| `modified` | `dcterms:modified` | on the first one, when the schedule last changed, optional |

A medicine with one time has no schedule, as its record says it all, or only a first one that has just
`modified`. So every value is optional in the profile, and `src/schedule.ts` adds what the profile can't
say: a time comes with its repeat and time zone, and a schedule without a time has only `modified`. A time
zone's name is not checked, so a reader must expect one it does not know. The
link from the record is not checked, as other apps keep other parts there. The Health app reads more
forms than `parseSchedules`, so that a dose is never left out of the day.

## Garmin compatibility

Monthly paths, observation/helper identifiers, clinical types,
code values, optional schemes, UCUM/QUDT units, metadata predicates and timezone-bearing
`xsd:dateTime` timestamps are preserved. Measured values now use `xsd:decimal` instead
of the old `xsd:double`; strict reads reject the legacy datatype until that observation
is rewritten. Both behaviors are pinned in tests. Malformed JSON entries are now
omitted in their entirety rather than retaining already-yielded rows. Complete entries
are staged under the existing archive/row/observation budgets before any Pod write;
a later decoder failure leaves no earlier data writes. Transport failures during the
final write phase still propagate. Monthly shards retain the established layout for
interop; hosts discover containers through the connector's Type Index registration.
The suite Health charts still read their own native shards and do not automatically
discover connector metric directories.

## Generator gaps

- `xsd:dateTimeStamp` has no runtime mapping; see the timestamp paragraph above.
- Node-level composition. The sector composes the step, sleep and heart-rate shapes with
  `sh:node hsh:ObservationShape`, because SHACL targets do not inherit. Codegen admission
  rejects that `sh:node` ("no runtime projection"), and rejects repeating the Observation
  constraints on the subtype shapes ("runtime structural predicate"). The generated parser
  already enforces the Observation composite for subtypes. The generated `shapes.ttl`
  does not, so it alone accepts a subtype node carrying only a unit. The exported
  `@jeswr/solid-health/health.shacl.ttl` is therefore `dist/health.shacl.ttl`, which
  `scripts/build-shacl.mjs` builds at `pnpm run build` by merging `src/generated/shapes.ttl`
  with the three triples in `codegen/health.composition.ttl` (n3 parse, `n3.Writer`
  serialise). The script fails unless every composition triple is an `sh:node` link
  between generated NodeShapes. `test/shacl.test.ts` pins the export: it is the generated
  shapes plus exactly those triples, it rejects bare subtype nodes with code, patient,
  time, value and UCUM-unit violations, and it accepts `buildObservation` output. The
  gap is filed as tracker inbox note `personal-connectors-codegen-node-composition`
  under the codegen epic sst-ild; drop the composition file once the generator admits it.
  The exported class shapes now have the names Concord gives them, such as
  `https://jeswr.org/ns/profiles/health/shapes#ObservationShape`, in place of those under
  `https://jeswr.org/ns/sectors/health/import-shapes#`.

Run `pnpm run codegen` after reviewed input changes (`--update-lock` when needed).
`test/codegen.test.ts` regenerates every artifact and compares bytes, including the
lockfile. Generated files are never edited by hand. Build copies the generated JS and
declarations into dist; workspace glob registration and suite.json include this package.

<!-- AUTHORED-BY GPT-6.3 Astra -->
## Calendar rules and allergies in 1.4.0

A time can have a profile `doseRule` (an iCalendar recurrence rule value) and `firstDay`
instead of `repeat`. Calendar dates use UTC midnight as their JS representation.
`lastDay` is inclusive. `supersededAt` marks a previous schedule's exclusive cutoff.
An archived period with a first day and time zone but no time or repeat means as needed.
The facade preserves the rule text. The app checks which rules it understands.

`HealthAllergy` exposes the generated FHIR AllergyIntolerance entity with optional
Health profile fields for kind, reaction, severity, date, confirmation and statuses.
`NoKnownAllergies` is a separate dated statement. Neither an absent record nor a
refuted claim is such a statement.
