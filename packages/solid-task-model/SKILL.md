---
name: solid-task-model
description: Use when reading or writing shared wf:Task data, regenerating the Task core, maintaining the public Task facade or hardened IRI reads, or distinguishing the generated Task from hand-written tracker and contacts models. Also covers contacts, including types of phones and emails, telephone addresses, birthdays without a year, job titles and websites.
---
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# Shared Task model

Task is generated from a Concord release pinned in `codegen/concord.json` and from
`codegen/codegen.config.json` by `@jeswr/federation-codegen`, interpreted by
`@jeswr/model-runtime`. Change the model in Concord and pull the release. Read both packages'
local skills before changing the config or facade. Never edit or format `src/generated/`,
`codegen/concord/`, `codegen/ontology.ttl` or `codegen/shapes.ttl` by hand.
Tracker and contacts remain hand-written; keep those models out of a Task-only change.

The public `Task` class extends the generated wrapper. Its small facade in `src/task.ts`
keeps lifecycle state/timestamps and writes both `wf:description` and `dct:description`.
`src/task-types.ts` preserves the public types. `src/task-policy.ts` carries only
compatibility policies, including priority normalization and Store order. Keep all
exports and standard vocabulary IRIs unchanged. `shapes/task.ttl` remains the published
SHACL contract, separate from the generation profile; every narrowing/omission is listed
in the README. No federation sector targets `wf:Task`; the scheduling sector
uses a distinct model and must not remint this package's identifiers.

Pod data is untrusted. `parseTask`/`parseTaskTtl` retain first-valid http(s) scalar reads,
filter each set member independently and return accepted IRIs exactly as stored. They
guard every dataset read. Do not replace this with generated scalar IRI reads: those
normalize spelling and drop ambiguous values. Generated literal parsing enforces the
profile, including exactly one string title. README "Exact divergences" and
`test/compatibility.test.ts` pin the edge behavior. Direct generated wrapper accessors
follow their stricter datatype/cardinality/IRI guards, with consumer-facing
exceptions. A scalar IRI accessor returns the stored spelling of the IRI the guard
accepted (set members still read normalized), and closing a task never replaces a
stored completion time, readable or not. A lone `xsd:dateTime` that `new Date()` cannot parse reads as an Invalid
Date (lenient non-XSD forms read as `undefined`), and a lone
lexically safe http(s) IRI that `URL` cannot parse keeps its stored spelling. Consumers
such as the suite's Tasks views reject or display these values instead of losing them.

All RDF writes go through the generated entity/accessors. State uses its live type set
and timestamp fields; descriptions use two independently generated properties, because
canonical-only aliases would lose dual writes. Preserve the generic Store serializer:
tracker and contacts also call it, and it must preserve their graphs and byte order.
The root, `/task`, `/tracker` and `/contacts` entries are browser-safe; filesystem shape
readers belong only to `/shape`.

## Contacts

`src/contacts.ts` has the wrappers, and `src/contact-points.ts` the phones, emails and websites. The
generator cannot write the blank nodes SolidOS reads, so these are hand-written (README, "Why
contacts are not generated").

- `phones` and `emails` are lists of `tel:` and `mailto:` addresses; `phoneTypes` and `emailTypes`
  hold the types by address. Show `contactPointKind(types)` and change it with
  `withContactPointKind(types, kind)`, which keeps types such as fax. An address without an entry
  keeps the types it has. `Contact.phoneTypes` always has every type; `parsePerson` leaves out a map
  of defaults.
- Make a `tel:` address from what a person typed with `phoneIri`; never strip `;ext=`.
- `birthday` is always a full date. A day without a year is in `birthdayMonthDay` (`--MM-DD`).
- Edit a stored contact through the setters of `Contact`. They keep nodes, types and statements that
  other apps wrote. Do not rebuild the nodes or delete links yourself: other apps use named nodes.
- Set `webId` before `websites`: a contact without a `vcard:WebId` node has its first `vcard:url`
  read as the WebID.

From the workspace root:

```sh
export PATH=/opt/node24/bin:$PATH
pnpm --filter @jeswr/federation-codegen... run build
pnpm --filter @jeswr/solid-task-model run codegen
# Accept a reviewed input edit:
pnpm --filter @jeswr/solid-task-model run codegen --update-lock
pnpm exec turbo run lint build typecheck test --filter=...@jeswr/solid-task-model
node scripts/check-codegen.mjs
```

Preserve all original `src/*.test.ts` files and snapshots verbatim. Drift tests regenerate
every artifact byte-for-byte; compatibility tests compile the built declarations with
`exactOptionalPropertyTypes` and pin both Turtle and JSON bytes. The build copies the
generated JS/declarations into `dist/generated/`; `dist/` is never committed here. Mirror
publishing must retain and pin `@jeswr/model-runtime`, because declarations import its
types; the generator is build-time only.
