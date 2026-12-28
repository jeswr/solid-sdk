---
name: solid-places
description: Use when importing Google Timeline exports, modelling private saved places and visits or journeys, calculating travel distances and UTC period statistics, or using the generated @jeswr/solid-places model and repository.
---
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->

<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

Read [README.md](README.md) for the parser contract, limits, vocabulary and storage guarantees.

All domain entities are generated. Change the model in Concord and take the new release with `pnpm run concord pull <release>` (never edit `codegen/concord/` or `codegen/shapes.ttl`), or change the field names in `codegen/concord.json` or `codegen.config.json`, then regenerate with `pnpm run codegen --update-lock`. Never edit `src/generated/`. Keep the byte-for-byte drift test green. Read the federation-codegen and model-runtime package skills before changing model inputs. `src/model.ts` stays a thin validation/serialisation facade.

`parseGoogleTimeline(jsonText)` is a pure synchronous parser intended for the future Timeline connector as well as the Places app. It accepts on-device semanticSegments and old monthly timelineObjects, returns stable canonical keys with Date-valued data, performs no I/O and enforces byte, record and path-point caps. Use it in a worker for browser file imports. Do not add geocoding, Google requests or browser-specific APIs to the parser.

`parsePlacesFile(text, filename)` also accepts GeoJSON, KML and GPX saved places, chosen by content, and a Google Takeout list as CSV, whose name only the file has. Places that a list gives no position for come back in `unplaced`; never look them up here. Its XML reader must stay a bounded forward pass that refuses a DOCTYPE.

Every write to one record goes through `requireCurrent` (own folder, owner-only now, unchanged version) and is conditional. Delete a place's visits before the place.

Inject the account's storage/fetch/owner into the repository; initialise privacy before saving. Use the shared `checkOwnerOnly` for every privacy decision. Cache successful container observations only within one operation; clear them on initialise and at the start of every import, drop observations from checks that straddle a reset, and keep checking file ACL overrides. Each load uses one new `createOwnerOnlySweep()`; never pass a sweep to a check that guards a write. A load reads containers and files alongside their checks, twelve at a time, and keeps nothing from one that fails. With the `opening` option `initialize()` starts that load beside its folder checks for the next `load()`, and Type Index registration runs without being awaited. Keep owner-only WAC and ACP checks fail-closed, seal only through pod-access (`setGrants`; never write an access document here), treat Type Index registration as best-effort (`initialize()` returns `registrationWarning`; never fatal), serialise records against the server-assigned URL, Type Index writes private, exact-name imports create-only and edits conditional. IDs become SHA-256 file names at persistence time; retries must preserve existing manual edits. Treat partial import failure/cancellation as resumable. The explicitly marked suite demo adapter never establishes real access enforcement.

WAC remains the default. Both `openPlacesRepository` and the optional fourth argument to `createPlacesRepository` take `{ acpDialect }` from trusted deployment configuration. Require an advertised ACP model and an explicit CSS or ESS dialect for ACP. Pin the role writer to the model and dialect. On ACP reserve empty records, provision only missing policies, then verify each assigned file and its additive inheritance afresh before the conditional content write. Preserve conditional cleanup and recheck private index destinations before mutations.

No third-party requests occur by default. Map helpers construct links only; the UI must explain coordinate disclosure and get an explicit opt-in before loading map images.

Run the package lint, dependency-first build, typecheck and tests on Node 24, plus root codegen/RDF/duplication guards. Add invalid, boundary and hostile-input tests when changing parsing or validation.

All schema.org writes use the suite's canonical HTTPS namespace. Generated SHACL aliases read legacy HTTP Place types and unshared fields. Shared-predicate aliases (notes, visit/journey dates) are currently rejected by codegen; see README before changing compatibility. Never hand-migrate RDF to bypass that restriction.

Use local calendar days/months/years for presentation and statistics; keep stored Date instants and shard paths UTC.
