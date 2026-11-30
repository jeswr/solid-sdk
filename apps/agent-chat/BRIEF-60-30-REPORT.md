<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-30) -->
# Brief 60-30 · Errand production smoke and browser timing

## sst-ans.137 · Production smoke

The pull request workflow runs both production variants in one Chromium worker and retains
Playwright traces on failure. The static server mounts the Pages build at
`/solid-sdk/agent-chat/` and serves the standalone file at `/app/`. The artifact's HTTP
CSP uses the hashes and blob worker rule from the generated meta tag, plus the
`frame-ancestors 'none'` directive from the Vercel header checked in `test/bundle.test.ts`.

Both projects check the worker URL and CSP diagnostics, a held approval with a virtual
passkey, a restored receipt and limit, Stop from a read-only tab while an approval is
pending, and trace download. The artifact project also verifies that the Explorer
handover carries the exact downloaded JSON through session storage.

Run from `apps/agent-chat` with workspace dependencies built and Chromium installed.

```sh
pnpm run test:smoke
```

The local smoke attempt took about 32 seconds through both builds. The sandbox denied
binding to the loopback listener, so the browser tests did not start and their runtime
could not be measured.

## sst-ans.136 · Browser timing

The local script drives the five demo flows on each build with a short history and with
several saved checkout conversations. It records Long Tasks during the flow and reload,
and uses the enabled composer as the restore timestamp. After each reload, it verifies
the completed outcome or the restored pending approval.

```sh
pnpm run time:browser /tmp/errand-timing.json
```

The script prints a summary and writes the full sample to the given path. Set
`PW_CHROMIUM` to use a preinstalled Chromium. Timing runs separately from the CI smoke
job. The local timing attempt built both variants and hit the same loopback restriction
before collecting samples.

## Verification

Lint, typecheck, Biome at error level for the supported changed files, and workflow YAML
parsing passed. The serial Vitest run passed all 248 tests across 14 files and met the
coverage thresholds. The workflow's dependency build and trace-preserving reference
compile also passed from a scratch copy without prebuilt outputs.

Playwright discovered both production tests and all 24 dev tests. The dev suite hit the
loopback restriction on its own port. A direct Chromium launch also failed because the
sandbox denied a socket operation.

## Lead follow-up (Claude)

- Run outside the sandbox, the artifact smoke found two real `securitypolicyviolation`
  reports (`script-src eval`): zod's `new Function` probe, which the strict artifact CSP
  blocks and zod then swallows. `@jeswr/agent-reference` now has `csp` (a
  `useStrictCspValidation()` helper that sets zod's `jitless` option) and a side-effect
  `strict-csp` module. The artifact entry and the worker entry import `strict-csp` first.
  The Pages page realm does not import it, so zod stays out of the Pages startup chunk
  (`test/bundle.test.ts`).
- The timing script needed three fixes to run to completion: `.last()` for the decline
  text, clicks scoped to the chat pane, and seeding with the Peak Supply product, because
  a second Roadrunner checkout in one profile never reaches the blocked-upsell card
  (filed as bead sst-ans.148).
- Both smoke projects pass locally, and the timing script writes entries for both builds,
  both histories and all five flows.
