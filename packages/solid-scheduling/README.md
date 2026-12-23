<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Claude Opus 5.5 (workspace import edits) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Suite Calendar model, sst-q6hu) -->

# @jeswr/solid-scheduling

> **Experimental, AI-agent-generated.** Lives in `packages/solid-scheduling` of the
> [`jeswr/solid-sdk`](https://github.com/jeswr/solid-sdk) workspace; the standalone
> `jeswr/solid-scheduling` repository becomes a read-only build mirror. Task and calendar
> build/parse now run on a model generated from `codegen/` by `@jeswr/federation-codegen`
> (codegen Phase S, bead sst-ild.7.5,
> [`decisions/0003-domain-model-codegen.md`](../../decisions/0003-domain-model-codegen.md));
> see [Exact divergences](#exact-divergences-from-the-hand-written-model).

The RDF model for **scheduling** — tasks and calendars, one task per pod resource,
owner-private. The data model a [Vikunja](https://vikunja.io)→Solid fork writes to
a pod, and the 2nd model package of the OSS-forks batch 2.

It **mints nothing.** A task is a `sched:Task`, a calendar a `sched:Calendar`,
repeats are a `sched:RecurrenceRule`, alarms a `sched:Reminder` — all from the
[`@jeswr/solid-federation-vocab`](https://github.com/jeswr/solid-federation-vocab)
**scheduling sector** — so the model reuses those terms verbatim.

Its load-bearing feature is **cross-sector serialisation**: a `sched:Task` written
here ALSO carries the shared **`wf:Task`** shape from the published
[`@jeswr/solid-task-model`](https://github.com/jeswr/solid-task-model) on the SAME
subject, so a Vikunja task surfaces **"assigned to me" in the Pod Manager /
solid-issues** — the first external app on the shared task model, and the concrete
demo of the data-federation vision.

Beyond that it gives you typed read/write accessors that **never hand-build a
triple** (parse via [`@jeswr/fetch-rdf`](https://github.com/jeswr/fetch-rdf),
serialise via `n3.Writer`), a focused SHACL shape, an owner-only fail-closed WAC
ACL helper, and — the ontology-test-rig payoff — a set of **`fedcon:Proposal`
candidates** for the scheduling-sector gaps that modelling real Vikunja/kanban data
surfaced.

## Install

Inside the workspace, depend on it as `"@jeswr/solid-scheduling": "workspace:*"`.
Outside it, install the read-only mirror once it is published
(`github:jeswr/solid-scheduling#<sha>`); mirrors carry the built `dist/`.

## The model — one task document (dual-vocab, same subject)

```turtle
<#it>  a sched:Task, wf:Task, wf:Open ;           # BOTH vocabularies, same node
  sched:summary "Ship v1" ;  dct:title "Ship v1" ;              # sched + wf title
  sched:dueTime "2026-07-10T17:00:00Z"^^xsd:dateTime ;
  wf:dateDue    "2026-07-10T17:00:00Z"^^xsd:dateTime ;
  wf:assignee <https://bob.pod/profile/card#me> ;               # the federation edge
  sched:organizer <https://alice.pod/profile/card#me> ;
  dct:subject "backlog", "urgent" ;                             # labels (reuse dct:subject)
  schema:position 3 ;                                           # kanban order (via wf:Task)
  sched:recurrence <#recurrence> ; sched:hasReminder <#reminder0> .
<#recurrence> a sched:RecurrenceRule ; sched:frequency "WEEKLY" ; sched:interval 2 .
<#reminder0>  a sched:Reminder ; sched:triggerOffset "-PT15M"^^xsd:duration .
```

The `sched:*` triples are the **native scheduling** view; the co-located `wf:Task`
/ `dct:` / `schema:` triples are the **federation** view (owned by
`@jeswr/solid-task-model`). Both live on `<#it>`, so a scheduling consumer reads
`sched:Task` and the Pod Manager reads `wf:Task` from the very same resource.

> **Persistent IDs.** The `sched:` / `core:` IRIs are historically minted under
> `w3id.org/jeswr` — legacy identifiers that re-mint to the maintainer's live
> `jeswr.org` persistent-ID layer per the staged migration (minted IRIs in code
> are not hand-edited). `fedcon:` (`https://jeswr.org/fedcon#`) is already
> `jeswr.org`-rooted. This package mints no new persistent identifier.

## Usage

```ts
import {
  buildSchedulingTask,
  serializeSchedulingTask,
  parseSchedulingTask,
  parseSchedulingTaskTtl,
  serializeCalendar,
  writeOwnerOnlyAcl,
} from "@jeswr/solid-scheduling";

// Build + serialise one task to Turtle (BOTH sched:Task and wf:Task on #it)
const ttl = await serializeSchedulingTask("https://alice.pod/vikunja/tasks/42", {
  summary: "Review the PR",
  dueTime: new Date("2026-07-09T12:00:00Z"),
  assignee: "https://bob.pod/profile/card#me",  // → wf:assignee (assigned-to-me)
  organizer: "https://alice.pod/profile/card#me",
  priority: "high",
  position: 2,
  labels: ["review"],
  recurrence: { frequency: "WEEKLY", interval: 1 },
  reminders: [{ triggerOffset: "-PT15M" }],
});

// Parse it back as a scheduling task (native sched: view)
const task = await parseSchedulingTaskTtl("https://alice.pod/vikunja/tasks/42", ttl);
//   → { summary, dueTime, assignee, organizer, priority, position, labels, recurrence, reminders }

// The federation demo — the Pod Manager reads the SAME resource as a wf:Task:
import { parseTask, isAssignedTo } from "@jeswr/solid-task-model/task";
import { parseRdf } from "@jeswr/fetch-rdf";
const wf = parseTask("https://alice.pod/vikunja/tasks/42",
  await parseRdf(ttl, "text/turtle", { baseIRI: "https://alice.pod/vikunja/tasks/42" }));
isAssignedTo(wf?.assignee, "https://bob.pod/profile/card#me"); // → true

// Schedules are owner-private — write an owner-only, fail-closed ACL first
await writeOwnerOnlyAcl("https://alice.pod/vikunja/", "https://alice.pod/profile/card#me", authedFetch);
```

`parseSchedulingTask` returns `undefined` for anything that is not a usable task
(not a `sched:Task`, or no `sched:summary`), and its untrusted-input hardening
drops a hostile / malformed field (a non-http(s) organizer/calendar/assignee IRI, a
malformed date/number literal, an ill-formed duration, an unknown frequency) rather
than aborting the parse.

## The point — scheduling-sector extension needs (fedcon proposals)

This package is an **ontology test rig**: as it maps concrete Vikunja/kanban data
onto the scheduling sector, it discovers fields the sector lacks. Rather than
editing the sector `.ttl`, each gap is written up as a concrete **`fedcon:Proposal`
candidate** — machine-readable in
[`scheduling.proposals.ttl`](./scheduling.proposals.ttl), with the rationale +
alternatives in [`DECISIONS.md`](./DECISIONS.md).

| # | Gap the sector lacks | Proposed additive term(s) / decision | Intent |
|---|---|---|---|
| 1 | Kanban **board / bucket / position** (ordering — the sector has only `sched:inCalendar`) | `sched:Bucket`, `sched:inBucket`, `sched:boardPosition` (order currently carried via `wf:Task`'s `schema:position`) | Extend |
| 2 | First-class **labels / tags** (Vikunja labels have a colour) | reuse `dct:subject` (this package's choice) vs a managed `skos:Concept` scheme vs a minted `sched:label` with colour | Extend |
| 3 | **Task relations** — the sector declares none; `wf:`/`dct:` cover parent/blocks/relates/duplicate but not sequencing | adopt the `wf:`/`dct:` relation alignment on `sched:Task` + add `sched:precedes` / `sched:follows` | Extend |
| 4 | **Percent-done** (the sector has only the boolean `sched:completed`) | `sched:percentComplete` ([0,1] decimal), complementing `sched:completed` | Extend |
| 5 | **Reconcile** `sched:CalendarEvent` with the `@jeswr/solid-dav-bridge`'s `schema:Event` + `ical:` mapping — two producers, two event classes | decide the canonical event class (recommend `sched:CalendarEvent`; dav-bridge grows a projection) | Reconcile |

These are **candidates**, not filed proposals — the sector is never edited here.

## Public API

`./` (main — **browser-safe, no `node:*`**): the task model `SchedulingTask`,
`RecurrenceRule`, `Reminder`, `SchedulingTaskData`/`RecurrenceData`/`ReminderData`,
`schedulingTaskSubject`, `schedulingNodeIris`, `reminderIri`,
`buildSchedulingTask`, `serializeSchedulingTask`, `storeToTurtle`,
`parseSchedulingTask`, `parseSchedulingTaskTtl`, `TaskPriority`; the calendar model
`Calendar`, `CalendarData`, `calendarSubject`, `buildCalendar`, `serializeCalendar`, `calendarStoreToTurtle`,
`parseCalendar`, `parseCalendarTtl`; the owner-only ACL helpers `buildOwnerOnlyAcl`,
`writeOwnerOnlyAcl`, `aclUrlFor`; the IRI filter `isHttpIri`/`httpIriOrUndefined`;
and the reused vocab constants/builders (`SCHED`, `TASK_CLASS`, `SCHED_SUMMARY`,
`ATTENDANCE_STATUS`, `PREFIXES`, …).

The Suite Calendar model (see [Suite Calendar](#suite-calendar)): `buildCalendarDocument`,
`parseCalendarDocument`, `isCalendarDocument`, `CalendarDocumentView`,
`CalendarDocumentData`/`CalendarDocumentInput`; `buildCalendarEventFields`,
`parseCalendarEventFields`, `isCalendarEvent`, `CalendarEventView`,
`CalendarEventFields`/`CalendarEventInput`; and `SUITE_SCHED`, `SUITE_CALENDAR_CLASS`,
`SUITE_EVENT_CLASS`, `SCHEMA_EVENT_CLASS`.

`./shape` (**Node-only** — `readFileSync`s the shipped `.ttl`s):
`schedulingShapeTtl`, `schedulingProposalsTtl`, `SCHEDULING_SHAPE_PATH`,
`SCHEDULING_PROPOSALS_PATH`. Kept off the root so a browser bundle never pulls in
`node:fs`.

`./events` (no network, no storage access): the Suite's whole event model, shared by the
Calendar app and the assistant server. `buildCalendar`/`parseCalendar`,
`buildEvent`/`parseEvent`, `serializeDataset`/`deserializeDataset`, the validators,
`expandEvent(event, from, to, timeZone, { maxDates }?)` for repeating events (pass `maxDates` for
events other people may have written: it throws a `RangeError` past that many candidate dates), `wallClock`/`fromWallClock`
for daylight-saving-safe conversion, and `computeFireTimes`. Its rules are described in
[the app's model README](../../apps/suite/src/apps/calendar/lib/model/README.md).

Subpath exports: `@jeswr/solid-scheduling/vocab`, `/shape`, `/events`,
`/scheduling.shacl.ttl`, `/scheduling.proposals.ttl`.

### Where the model comes from

The model is a release of the Calendar and tasks ontology made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and
pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md). It is an application profile: every
class and property comes from the Solid Scheduling
vocabulary, its core, schema.org or Dublin Core, except `jsched:timeZone`, which the Suite adds and the
sector does not declare. The ontology says only which of them this package's files need, and in
what form. Rules the sector grades SHOULD or MAY are marked `severity` in `codegen/concord.json`.

Tasks, recurrence rules and calendars follow this package's published `scheduling.shacl.ttl`, except:

- Reminders are left out. A task carries any number of them and a composite link follows exactly one, so
  they stay hand-written in `src/task.ts`.
- `sched:frequency` is a list of its four values where the published profile has the equivalent pattern.
- `sched:recurrence` has to link to a `sched:RecurrenceRule`. Builds already type the rule.

Compared with the sector's shapes (`sectors/scheduling/scheduling.shacl.ttl`), tasks, recurrence rules
and these calendars also:

- use the older w3id addresses;
- take only `xsd:dateTime` for `dueTime` and `until`, where the sector also allows `xsd:date`;
- have exactly one summary on a task, where the sector sets no maximum;
- need a `sched:summary` on a calendar, where the sector advises a `dcterms:title`;
- have no `schema:byDay`, `byMonthDay`, `byMonth` or `exceptDate` on a recurrence rule.

Suite calendar documents and events start from the sector's shapes:

- A calendar has exactly one `dct:title`, which the sector only advises. `schema:color` is added.
- An event has only the fields the generator can express exactly: `schema:name`, `schema:location`,
  `schema:description`, `schema:identifier` (as `uid`) and the added `jsched:timeZone`. The sector
  requires `sched:summary`; the app writes it beside `schema:name` and reads either, so neither is
  required.
- Start, end, recurrence end and exception dates are left out: each is a date or a date-time, and a
  field has one datatype.
- `jsched:summary` and `jsched:inCalendar` are left out: their older w3id addresses are current ones for
  tasks, and one address can't be both.
- Recurrence and reminders are left out: the app writes blank nodes, any number of them. So are the
  organiser and attendees.

Moving the w3id part of the package to the sector's current addresses is a decision tracked on
sst-ild.7.5.

### Exact divergences from the hand-written model

`buildSchedulingTask` / `parseSchedulingTask` and `buildCalendar` / `parseCalendar` now
go through the generated model, which runs on the audited `@jeswr/model-runtime` and follows its
profile exactly (see [Where the model comes from](#where-the-model-comes-from)). Compared with the
hand-written model imported in #279, they differ as follows, pinned in
`test/compatibility.test.ts`:

- A required `sched:summary` that is not exactly one `xsd:string` rejects the task or
  calendar: two summaries, a language-tagged summary, or a number, IRI or blank node. The
  hand-written model kept the first value or its string form. Whether the profile should accept `rdf:langString` is the same open
  normative question as bookmarks (sst-ild.7.7).
- An ambiguous or mistyped optional value drops that field: two descriptions, a
  language-tagged description, an `xsd:date` due time, an interval typed `xsd:integer`
  instead of `xsd:positiveInteger`, or a positiveInteger that is padded with whitespace
  or too large to be a safe integer.
- A recurrence is read only when the task links exactly one node typed
  `sched:RecurrenceRule` carrying exactly one canonical frequency. A lowercase frequency
  (`"weekly"`), an untyped rule node, two frequencies or two rules now drop the recurrence.
  Writes still trim and uppercase the frequency.
- A root typed by a data-graph subclass of `sched:Task` or `sched:Calendar` is
  recognised.
- Writes keep an empty summary (`sched:summary ""`), so the document reads back; the
  hand-written model wrote no summary, leaving an unreadable task. Control characters are
  stripped from the written summary and description, in the `sched:` and `wf:` triples
  alike.
- A resource URL that is not a canonical absolute http(s) URL without a fragment (a
  space, `>`, `#frag`, a relative path or another scheme) makes the subject helpers,
  build throw a `TypeError` (serialize rejects with one), and parse returns
  `undefined`. The hand-written model wrote such IRIs into Turtle unchecked.
  `isResourceUrl` and `assertResourceUrl` expose the check; pass `new URL(u).href` to
  canonicalise an IDN, uppercase-host or raw-Unicode URL first.
- One malformed federation (`wf:`) value now drops only that field, and accepted
  federation IRIs come back exactly as stored (task-model's `parseTask` filters them).

- Each label must be a literal and each reminder link an HTTP(S) IRI. Other term kinds
  are skipped individually so a malformed member cannot hide the valid alarms.

## Suite Calendar

The Suite Calendar app (`apps/suite`, Calendar) stores calendar documents and events on
the re-minted `https://jeswr.org/ns/sectors/scheduling#` namespace (`jsched:`) with
`https://schema.org/` and `dct:`. Pods already hold that data, so the generated
`CalendarDocument` and `CalendarEvent` entities keep those IRIs exactly; [Where
the model comes from](#where-the-model-comes-from) states each mapping from the sector shapes.

```turtle
<#it> a jsched:Calendar ; dct:title "Work" ; schema:color "#123abc" .        # calendar.ttl
<#it> a jsched:CalendarEvent, schema:Event ;                                  # event.ttl
  schema:name "Meeting" ; schema:location "Home" ; schema:description "Notes" ;
  schema:identifier "uid-1" ; jsched:timeZone "Europe/London" .
```

Reads accept the read-only aliases `http://schema.org/` for every schema.org field, the
w3id `sched:timeZone`, and the classes `schema:Event` (the Pod Manager form),
`http://schema.org/Event` and the w3id `sched:CalendarEvent`. Writes use only the
canonical IRIs. `buildCalendarEventFields` adds `schema:Event` beside the generated
`jsched:CalendarEvent` (facade policy: a generated entity stamps one class).

Editing a field through `CalendarEventView` preserves both types and leaves other
fields' aliases alone. On a single event with only its recognised types and no
subclass edges, the runtime can check the field without copying unrelated untyped
subjects. It checks again on every edit, including after the caller adds data. Other
typed subjects and subclass edges require the general migration audit, which can
still throw `MigrationError` before mutation at the shared 10,000-read limit.

The generator cannot express the rest of an event, so the app keeps it:

- start, end, recurrence `until` and exception dates are `xsd:date` OR `xsd:dateTime`
  (the sector's `sh:or` union); a generated field has one datatype.
- `jsched:summary` and `jsched:inCalendar` have legacy w3id aliases that are this
  package's canonical `sched:summary` / `sched:inCalendar`; one manifest cannot alias
  another owner's canonical predicate.
- recurrence and reminder nodes are blank nodes (any number of reminders, untyped legacy
  rules); composite links follow one named node per link.

`jsched:timeZone` is a Suite extension the sector does not declare.

### Exact divergences from the Suite Calendar's hand-written model

Pinned in `test/suite-calendar-compatibility.test.ts`:

- A calendar document typed only by the w3id `sched:Calendar` is no longer recognised
  (the app canonicalised every legacy namespace; that class is this package's Vikunja
  calendar).
- A root typed by a data-graph subclass of a calendar or event class is recognised.
- Two values, a language-tagged literal, an IRI or a non-`xsd:string` literal for
  `title`, `color`, `name`, `location`, `description`, `uid` or `timeZone` drop the field
  in this package's generated readers. The Suite Calendar app does not rely on that: its
  event and calendar readers fall back to the first term's lexical value, so a load, edit
  and full-document save keeps the value (and the event's time zone).
- Control characters are stripped from written titles, colours, locations and
  descriptions. Names (kept byte-equal to `jsched:summary`), UIDs and time zones are
  written as given.
- Built events list the generated fields first, so the written Turtle orders predicates
  differently; the triples are the same.
- A resource URL that is not a canonical absolute http(s) URL without a fragment makes
  build throw a `TypeError` and the readers return `undefined`/`false`.

## Develop

From the workspace root:

```bash
pnpm exec turbo run lint build typecheck test --filter=@jeswr/solid-scheduling
```

To change the model, change it in Concord and run `pnpm run concord pull <release>`, or edit
the `fields` in `codegen/concord.json` and run `pnpm run concord sync`. Then regenerate and
accept the input change:

```bash
pnpm --filter @jeswr/solid-scheduling run codegen --update-lock
```

`test/codegen.test.ts` fails if the committed `src/generated/` drifts from a fresh run.
`dist/` is built fresh and never committed here. `@jeswr/solid-task-model` is a
`workspace:*` dependency, so the `wf:Task` cross-serialisation always runs against the
workspace task model.

## License

[MIT](./LICENSE) © Jesse Wright
