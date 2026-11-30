<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-24) -->
# Brief 60-24 · Errand polish

## sst-ans.97 · Tool-gate notice

The host builds a plain agent message from the proposed tool name when the reference
outbound gate stops it. Errand saves the message with a blocked Activity entry that
opens the failed check through the trace. The same result crosses the worker boundary.

The app test scripts the model capability to propose an unlisted tool and return
empty text. It checks the host verdict, the one plain agent line and the resolved
Activity check through both hosts. Both variants failed on the original code because
the chat had no plain agent line for the refusal.

## sst-ans.115 · Session restore

On reload, Errand shows “Restoring your session” as a status from the shell’s first
render through publication of the saved state. The shell test originally received
“Starting the agent” and now checks the transition to the stopped banner. The demo
reload tests wait on the Stop button becoming enabled before asserting the restored
content, with a 15 s bound specific to checkpoint verification. They log first
contentful paint, worker startup through the first engine state, and chat publication.

The Pages worker probe used a saved, stopped demo session with one receipt and three
product searches. Each reopen launched the emitted worker module in a fresh Node
worker thread with fake IndexedDB seeded from the same saved rows. Worker startup
includes thread launch, fixture seeding and module evaluation. Engine restore ends
at the worker’s open reply. Chat projection includes that reply’s delivery, the
window-side chat read and publication by the Session engine.

| Pages worker, five interleaved samples per build | Before | After |
| --- | ---: | ---: |
| Worker startup, median | 339.9 ms | 338.6 ms |
| Engine restore, median | 1,798.1 ms | 1,756.5 ms |
| Chat projection and publication, median | 0.8 ms | 0.5 ms |
| Total, median | 2,139.0 ms | 2,118.0 ms |
| Total, range | 2,022.8–2,395.1 ms | 1,969.8–2,275.2 ms |

The profile identified a full checkpoint read after the restore commit. The host
now confirms the generation from the small IndexedDB control row. The profile
showed three full checkpoint reads per open after the change, down from four.
The post-commit read took about 4 ms before and less than 1 ms after in the first pair.
The total timing ranges overlap. Browser paint and real IndexedDB timing are for
the lead’s browser run. This sandbox rejected both Chromium startup and loopback
serving.

## sst-ans.95 · Saved-state checks

I temporarily removed each check in isolation and restored it after the targeted
test run.

| Removed check | Failure with the check removed |
| --- | --- |
| Host world’s sealed representation digest comparison | Both the missing and re-signed representation fixtures reopened without the discard notice. |
| Reference runtime’s paired representation check at startup | The restored runtime granted a newer mandate paired with the correctly signed representation for its previous version. |
| Host’s submitted representation bytes comparison | The host accepted a modified representation draft. |
| Host’s signed representation payload comparison | The host accepted a valid signature over a different payload. |
| Host’s saved Stop comparison | The three Stop mismatch cases reopened without the discard notice, including a stopped session before its first mandate. |

## Verification

- Errand’s full single-worker Vitest run passed all 254 tests in 14 files with
  `NODE_OPTIONS=--max-old-space-size=3072`. Coverage cleared every threshold at
  92.10% statements, 86.53% branches, 96.48% functions and 95.73% lines.
- Errand typecheck, `build`, `build:pages` and `build:artifact` passed. The Pages and
  regular builds reported the existing mixed-import and chunk-size warnings.
- The added `startup-representation.test.ts` passed with one Vitest worker. The
  reference package compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
- Biome at error level over the changed paths, RDF discipline, app duplication
  and `git diff --check` passed.
- Playwright execution and browser reload timing remain with the lead.
