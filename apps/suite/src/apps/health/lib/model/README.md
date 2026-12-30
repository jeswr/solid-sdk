<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# Health model (HLT-00)

Import from `./index.js`. This layer has no UI, session, global fetch or SDK facade dependency.
The typed entities and GPX scanner are ported from `apps/pod-health`; namespace constants and
read aliases come from `@jeswr/suite-vocab`. The original deployable is unchanged.

- `HealthDocument`, `parseHealth`, `toTurtle`: mutable typed RDF documents. Turtle writes reject
  named graphs and unsafe IRIs; unknown data, resource identities and literal contents survive.
- `addMeasurement`, `measurements`, `aggregateMetric`: canonical QUDT/UCUM values for steps,
  heart rate, sleep duration, weight, systolic/diastolic pressure, blood glucose, body
  temperature, oxygen saturation and height. Clinical codes use
  `health:CodeableConcept`; effective dates use `time:Instant`. Observation code/time links
  retain RDF terms, including blank nodes; resolution helpers accept terms or IRI strings.
  Timestamps use UTC for shard keys. For a reading with only a calendar date, pass the original
  `YYYY-MM-DD` as the third argument to `addMeasurement`. It writes `Instant.day` as an
  `xsd:date`. Readers use noon on that local day for grouping and set `untimed`.
  Range end is exclusive. Steps and sleep sum; other metrics average. Weeks start Monday.
- `../data/goals.ts` stores `schema:PropertyValue` entries in `goals.ttl`. The minimums are
  steps and sleep seconds per day, and minutes of exercise per Monday–Sunday week at
  `#weeklyExercise` (the same LOINC code and unit as the exercise duration in a Health export).
  The target weight is a single `schema:value` in kilograms.
- `addRecord`, `records`, `Reminder`: health records, conditions, medications and immunisations,
  with names/notes and `sched:Reminder` timestamps. Reminder delivery belongs to HLT-01.
- Each new Health dose keeps its medicine's name and the amount on the action with
  `Details.name` and `Details.note`. The medicine at the same address can be edited later.
  Its doses still answer their times, so that none looks due again, and one of another amount
  is listed for review.
  Doses without these details still use the statement link and the recorded due time.
- `gpxToWorkout`, `workouts`: ordered route points and segment-aware distance; also read
  `schema:ExerciseAction` connector documents. See root `QUESTIONS.md` for the vocabulary choice.
  A workout added by hand is one document, `workouts/<id>.ttl`, of the same shape without points
  (`../data/own-workouts.ts`). A kind that `ActivityType` lacks is "Other" with the kind as its name.
  The name, kind and note of an imported workout can be changed (`labelImportedWorkout`), so a
  deleted one comes back from its route together with the entry it had (`importGpx`'s `entry`).
  Workouts from Apple Health share one document a year, `workouts/apple-<year>.ttl`, each at the
  fragment `apple-<fingerprint>` (`../data/apple-workouts.ts`). A deleted one leaves the same mark
  as a deleted reading. Their calories (active energy) are `schema:calories`, as the Garmin and
  Fitbit imports write them ("312.5 kcal"). A workout that was saved without them gets them when a
  file that has them is imported again. Undo removes those calories if the value still matches.
  Undoing a newly added workout preserves it if someone else has since filled in or changed its
  energy. Pass the receipts for additions and updates from every attempt with the same file.
  Location tracks require a separate choice on each ZIP import. The first GPX reference on a
  workout can supply its missing `schema:encoding` and `schema:encodingFormat`. The address is
  `workouts/apple-<fingerprint>/route.gpx`. These folders have no per-workout index.
  The summary keeps Apple's distance and duration. Routes never contribute to the identity.
  The reader checks the track, byte count and checksum before uploading. An interrupted upload
  can resume from an identical file. Only confirmed year writes contribute to import Undo.
  A lost reply can leave a workout or a file in the pod. A retry recognises it without claiming
  it for Undo. Import Undo can remove the link. It always leaves the GPX file in place because
  another record may already link it. Explicitly deleting a workout with an attached route
  removes that file using a strong ETag. Undo restores both. Deleting an unlinked workout leaves
  any separate file alone. If cancelled, a retry finishes the links for the entire batch already sent.
- `importAppleHealth(chunks, iriFor, onWorkout?)`: an async generator over extracted XML string chunks,
  yielding canonical measurements. `onWorkout` is told of each workout (`appleWorkout`), or
  undefined for one without a usable time. It normalizes Apple dates/units, skips unsupported types and
  in-bed/awake sleep summaries, and throws for malformed supported measurements/XML. It does not
  retain/upload XML or write observations. Provide streaming text decoding before this function
  for byte streams. Consumers can add samples to month documents and persist each shard. Keep
  chunk sizes bounded; backpressure occurs between chunks. A late XML error may follow yielded
  samples, so callers choose preview/staging versus partial-import reporting.
  The `iriFor(index, attributes)` callback also receives the decoded source-record attributes,
  allowing callers to derive identities independent of export filename, ordering and chunking.
  `../data/import.ts` fingerprints `appleIdentity(attributes)` with injected SHA-256, so repeated or
  overlapping exports find the same observations without saving the XML or its attributes.
- Addresses of Apple Health readings (`../data/apple-readings.ts`): `#apple-v2-<fingerprint>` in the
  document of their month. The identity leaves out what differs between two exports of the same
  reading: the device's address in the phone's memory, the time zone, and for weight, height, blood
  glucose and body temperature the value and unit, which follow the unit that is set. Two readings
  that only their value sets apart are both kept, the second as `…-2`; values within two parts in
  100,000 are one value, written in two units.
  Readings saved before this have `#apple-<fingerprint>`, made from the attributes as written
  (`firstAppleIdentity`, which must not change), and keep it. The same file finds them by that,
  with their deletion marks and corrections. A newer export has other words, so there a reading
  counts as known when its month holds an old one of the same kind, moment, source and value; a
  corrected one when kind, moment and source agree. One whose time was corrected counts as known
  when kind, day, source and value agree and the file has no more such readings than are stored, or
  when it is the only one of that kind, source and value in the month, in the file and stored alike.
  Each stored reading stands for one reading of the file, across all batches of an import. A newer
  export can't recognise an old reading that was deleted (its mark says nothing of what was
  measured), moved to another month, corrected in both value and time, or corrected in time when
  others have its value. Those are saved again, once: deleted or corrected again they stay so. A
  month that comes in several batches is compared a batch at a time.
- Room in a month (`saveImported`): 10,000 readings from files (`MOST_IN_A_MONTH`), about 14 MB with
  a long pod address, of which at most 4,000 step counts (`MOST_STEPS`) and, a day, 80 heart rates,
  64 glucose and 12 oxygen readings (`MOST_A_DAY`), whatever the order of the file. That leaves
  over 1,100 for sleep and the other kinds, which have no limit of their own: only a month with more
  of those takes room from the sensors. Steps are saved from the start of the month, so one with
  more than fit lacks its last days. Of more than fit in a day, those saved are picked evenly along
  the day's readings, so a workout with one every few seconds gets more of them. What is stored
  stays, a deleted one of the same batch keeps its place, and the rest is reported as not saved, by kind (`tooManyOf`), each time the file is imported.
- Order and memory of an import (`importHealth`): workouts first when the preview's `found` is given,
  then the readings, a month at a time, with at most `mostHeld` (50,000) in memory. A month's
  document is written once unless there are more than that. `signal` cancels it: a write that has
  begun is waited for, no other starts, and the result says what was saved.
- `createHealthStore(fetch, storageRoot, owner)`: pod-scoped, redirect-refusing I/O;
  a fourth argument `{ demoSample: true }` is only for filling the in-browser demo pod: it sets
  folders up once and skips the check after each write, but not the one before it.
  Inline JSON-LD contexts are supported; external contexts/imports are rejected on resource
  reads. Privacy is `@jeswr/pod-access`'s (sst-3uu8): `initialize()` creates the fixed layout
  and gives only a container it created owner-only grants (`ensurePrivateContainerAccess`); an
  existing container is verified, never rewritten, and one whose setup failed is set up again
  on the next attempt in the same store. Before every write the destination container and any
  stored resource must be owner-only (`createOwnerOnlyDestinationChecks`; a new container's
  parent for container writes). After every document write the stored version is confirmed
  with `confirmPrivateWrite`, bound to the write's strong ETag; on refusal only a file this
  write created (201) is deleted, with If-Match. Refusals are `HealthPrivacyError` (`unwritten`
  before a write, `removed` after one). A missing resource's own pre-provisioned ACL, named the
  way its container names its own, must be absent or owner-only before the write too
  (`checkPresetAccess`, sst-88cf); the confirmation still checks the stored version. Each mutation uses `If-None-Match: *` or a strong ETag. Conflicts surface as
  `HealthIoError` with status 412; read errors retain `RdfFetchError` status. Missing list/shard
  documents are empty; other errors propagate. `write()` is the low-level conditional writer for
  existing paths and caller-batched documents; initialize containers before creating documents.
- Unsealed Health folder: a first run that made `health/` and then failed its owner-only setup
  (the tab closed before a retry) leaves a folder that later runs only verify, so it is refused
  for good. `inspectFolder()` reads why the folder is not private, fail closed: `repairable`
  only when the folder has no access document of its own (its ACL link HEADs 404) and lists
  nothing, or only Health's own folders (`observations/` … `diary/`) that are themselves empty;
  `own-policy` and `contents` are left as they are; any uncertainty is `unknown`.
  `sealFolder()`, called only after the owner confirms in `FolderRepair`, inspects again and
  then provisions owner-only grants as for a folder the store just created. It never touches a
  folder with its own policy or with files, and sealing does not undo any reading that the
  inherited policy allowed before. Only `health/`'s own access document is examined: an empty
  Health subfolder that has an access document of its own keeps it, so a wider policy there stays
  wide after sealing, and writes into it are refused because every write verifies its destination. A file added between the
  inspection and the ACL write ends up owner-only too.
- Store operations: `addObservation(id, sample)`, `metric(kind, range)`,
  `saveRecord(id, input, precondition)`, `loadRecords(kind)`, `importGpx(id, xml)`,
  `loadWorkouts(connectorPaths?)`, `read(path)`, `write(path, document, precondition, options?)`,
  `confirm(url, written)`, `migrate(path)`. `write(..., { confirm: false })` is only for a caller
  that runs `confirm` itself straight after (the diary, which finishes an unconfirmed move first).
  Workout reads merge native indexes with `health/workouts.ttl` (Apple Health) and
  `health/activities.ttl` (Garmin/Fitbit), or explicitly supplied in-scope connector paths.
  Missing connector files are empty; other read errors propagate. Results are unique by subject IRI.
  `importGpx` accepts an optional `onRouteSaved` callback after a route is saved or an identical
  existing route is verified, before writing its index. The data layer uses it to report partial
  imports; retrying with the same ID resumes that route without creating another resource.
  `saveRoute(id, xml)` writes only the file after the caller initialises Health. The destination
  checks run before upload and the private write is confirmed afterwards. An identical private
  file can be reused. `readRoute(id)` returns
  bounded text and a version for conditional deletion, or null if the file is missing.
  `migrate` rewrites vocabulary in an explicitly supplied existing resource once; repeat calls
  perform no PUT. Discovery of resources to migrate stays with the caller.

HLT-01 supplies hooks, subscriptions, Type Index discovery/registration, offline caching/outbox
and UI. This model does not assume their APIs. No new vocabulary terms or dependencies on the
old private deployable are introduced.

## Food and symptom diary

`lib/data/diary.ts` uses `@jeswr/solid-health-diary` builders, parsers and exposure derivation
for all diary entities. Health canonicalizes schema.org to HTTPS; a read-only adapter presents
HTTP schema.org predicates to the package parser. Thin typed accessors add optional
`schema:keywords` tags on meals and `schema:duration` (`PT<n>M`) on symptoms.
An omitted package severity remains “not recorded”; it is never converted to zero.

Entries occupy one resource each at `health/diary/<yyyy-mm>/<uuid>.ttl`, rooted at `#it`.
The package README specifies no mandatory storage layout, so Health uses the lane's default
month partition. Explicitly created intermediate containers inherit the verified owner-only
Health ACL; the diary writes no ACL. The month follows the entry's local date. Timestamp edits
across months create the destination conditionally and delete the source with its ETag;
a source conflict rolls back the destination. Undo moves the entry back conditionally.
Listing reads only month containers overlapping the requested local range (inclusive start,
exclusive end), with at most six entry reads in flight. Foreign resources are skipped;
malformed/inaccessible entries are collected and shown as a small unreadable-entry count.
Timeline dates, pagination, search links and displayed times all use the user's local zone;
the package stores absolute dateTime instants. Each signed-in account shares a lazy month cache
across diary pages, the recent dashboard summary and search. Diary writes and diary notifications
invalidate it; unrelated Health writes do not. Meal edits retain product metadata and per-item
ingredients, and derive exposures from the preserved items.

Creates/restores use `If-None-Match: *`; updates and deletes require a strong `If-Match`.
A 412 re-reads: an identical RDF graph (apart from creation time on create retries), or an
already absent deletion, succeeds. Other conflicts surface to the user. Undo is another
conditional operation and never overwrites a concurrent change.

Patterns are descriptive co-occurrences, not tolerance conclusions or a diagnosis. Names/tags
are trimmed and case-folded; each meal counts once per food/tag and symptom type, with onset
inside the inclusive configured window (default 2–48 hours). Meals without a complete follow-up
window are excluded. Both meals with/without a following symptom and symptom-entry counts are
shown; each symptom URL counts only once per food/tag, even across overlapping meal windows.
At the fixed demo clock 2026-11-01T12:00Z, the oats/bloating row is 3 meals followed, 2 without,
2 distinct symptoms; porridge/headache is 2, 3, 1. Ingredients are searchable text,
not automatically inferred food names. The existing FHIR R4 exporter does not include diary data.

<!-- AUTHORED-BY GPT-6.3 Astra -->
## Medicine calendars and allergy records

The optional fields in the Health readings 1.4.0 profile are bound in
`@jeswr/solid-health`. The existing daily and weekly repeats still use `P1D` and
`P1W`. Health keeps one linked Schedule per time for calendar rules. Its
`doseRule` holds an iCalendar rule value. The statement repeats that value with
an `RRULE:` prefix so a reader that knows only the old repeats sees an unfamiliar
schedule. The start and end days are inclusive. A monthly rule skips a month
without the requested date.

Edits to a calendar keep earlier versions in the medicine document as linked
`-past-` schedules. Each version ends at `supersededAt`, midnight in the previous
schedule's zone. A period without a time or repeat between schedules is as needed.
The dose month still holds the logged instant and regimen. Changing an amount
leaves the answer to that instant in place. A dose recorded on a day off has no
scheduled instant and goes through the same queue and Undo as an as-needed dose.

Each allergy or dated statement lives at `health/records/allergy-<id>.ttl#it`.
The name and note use the existing details fields. An empty folder makes no
statement about allergies. Edits and deletion require the original ETag.
Undo creates the original document only if the name is still available.
The appointment sheet has a separate choice for allergy notes. Health's FHIR
download includes those notes and the current medicine rules.
