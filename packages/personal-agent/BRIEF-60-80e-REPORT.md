<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80e) -->

# Brief 60-80e: portable sandbox outcome for personal-agent tests (sst-ans.100)

## Gap as confirmed

The gap still existed on `main` at `3ea647f7`. I reproduced it with a preload, kept outside
the repository, that makes this process behave like a sandbox. The preload makes
`net.Server.prototype.listen` emit an asynchronous `listen EPERM` error. It makes `spawn`,
`execFile` and `exec` throw `spawn EPERM`, and makes `spawnSync`, `execFileSync` and
`execSync` report `spawnSync <file> EPERM`. These are the errors Node raises for a real EPERM.
I loaded the preload as both a Vitest `globalSetup` and a `setupFiles` entry in a temporary
config. An `EPERM_FORBID` variable restricted it to one capability for the per-capability
mapping runs.

| Run (same 603 tests, HEAD config) | Result |
| --- | --- |
| Listen and spawn forbidden | 79 failed, 4 skipped after a failed `beforeAll`, 520 passed, 2 unhandled errors, 18 failing files. Duration 1,640 s. |

Most failures did not say why:

- `No free port found below the ephemeral range` came from 39 tests (the dashboard, A2A, public
  reply, energy and protected-disclosure tests). The free-port helper retried a refused listen
  50 times, as if each port were taken.
- 21 tests hit their 90-second budget instead of failing: 20 dashboard tests and one
  provider-HTTP test. The guarded-fetch `beforeAll` also timed out, which skipped four tests. In the dashboard
  files the `afterEach` awaited `server?.close(cb)`. When no server existed, the callback never
  ran, so every test also waited out the hook timeout.
- Other failures read `SPARQ policy module not usable: ... indeterminate`,
  `expected { effect: 'indeterminate' } to match { effect: 'permit' }`,
  `The property "kill" is not defined on the object`,
  `The "emitter" argument must be an instance of EventEmitter`,
  `awp-credentials: file system error (EPERM)`, or an assertion on the demo report.

Two of the 83 non-passing tests did not depend on a capability. They failed whenever the
suite ran as root, in the listen-only and the spawn-only mapping runs alike. Their HEAD
versions also fail as root with both capabilities present: running a HEAD copy of each gave
`2 failed`.

- `credentials.test.ts` › "writes are complete before the rename ...". It sets `chmod 0500` on
  `grants/` and expects the write to fail, but root ignores directory modes.
- `custody.test.ts` › "colocated compatibility: the runtime works with the owner key
  unreadable". It sets `chmod 000` on the key file and expects `readOwnerKey` to reject, but
  root reads it. Under root, this test therefore proved nothing about the runtime not reading
  the key.

## Change

**One probe, once per run.** `src/test-support/capability-setup.ts` is the Vitest global setup.
It calls `probeCapabilities()` (`src/test-support/capabilities.ts`), which listens on
`127.0.0.1:0` and runs `spawnSync(process.execPath, ["-e", ""])`, each with a 5-second bound.
The setup then provides the result to every worker as `awpCapabilities`. It also refuses a
malformed `AWP_TEST_SANDBOXED` before any test runs.

**Declared needs.** `needs("listen" | "spawn", ...)` from `src/test-support/requires.ts` can be
a `beforeEach` or the first line of a test. If a capability is missing, the test stops before it
starts, with an error such as

```
sandbox forbids listen: EPERM (listen EPERM: operation not permitted 127.0.0.1:0). This test
needs a listening socket on 127.0.0.1. Run it where that is allowed, or set AWP_TEST_SANDBOXED=1
to record it as not run (the run summary lists every test that did not run).
```

With `AWP_TEST_SANDBOXED=1`, and only the exact value `1`, the test is recorded as skipped with
that reason. Any other non-empty value fails the run. `available()` lets a `beforeAll`
(guarded-fetch) return early without starting a server, so each test reports its own reason.
A config without the global setup makes the guard probe once in the worker, so it never
assumes a capability.

**One summary.** `src/test-support/capability-reporter.ts` is registered beside `default` in
`vitest.config.ts`. It prints nothing when both capabilities are present and nothing was
refused. Otherwise it prints the probe result and up to four lists:

- tests that did not run (sandboxed run);
- tests that failed because a declared capability is missing;
- other failing tests whose error shows a `listen`/`spawn` EPERM or EACCES without declaring
  it;
- unhandled errors that show one.

An undeclared refusal therefore still fails the run and is named in one place.

**Declarations.** 81 tests in 17 files declare what they need, based on the per-capability
mapping runs, so a test that runs fine without a capability does not declare it. 65 need
listen only, 13 need spawn only, and 3 need both: the A2A policy-binary denial and the two
industrial protected-disclosure cases.

- Whole-file `beforeEach(needs("listen"))`: dashboard `server` and `actions-api`, `public-reply`,
  `energy-durable`.
- Describe-level: the `credentials` Google login and Microsoft blocks, and both
  `protected-disclosure` blocks.
- Per test: everything else.

**Hangs removed.** The dashboard `afterEach` closes a server only if one was started. The
free-port helper retries only `EADDRINUSE`. Any other listen error is reported at once as
`listen EPERM while looking for a free port (...)`, which the reporter classifies even in a
test that does not declare it.

**Permission tests that hold for root and non-root.**

- `credentials.test.ts`: the store is opened, then `grants/` is renamed away. The temporary
  file cannot be created for any account. The test expects `ENOENT` and checks that the moved
  directory holds only the original record. The checks that the previous record is unchanged
  and that no temporary file remains are kept.
- `custody.test.ts`: the key's content is moved away, and a mode-000 directory stands at the
  key path. Every read fails for every account, so the test again shows that opening, status
  and card never read the key.

**One product fix found by the reproduction.** Node throws EPERM from `spawn()` itself rather
than emitting `error` on the child. `runHelper` (`src/actions/providers/credentials.ts`)
therefore rejected with a raw `Error: spawn EPERM` instead of the typed
`CredentialError("unavailable")` its callers branch on. It now catches the synchronous throw
and rejects with the same typed error before any deadline exists. The new test "a
synchronous spawn refusal (a sandbox's EPERM) is a typed start failure with no deadline left"
failed before the fix (`expected Error: spawn EPERM to be an instance of CredentialError`) and
passes after.

The README ("Tests in a sandbox") and `SKILL.md` describe the rule, the variable and the
summary.

## Tests

`src/test-support/capabilities.test.ts` (15 tests) covers the following:

- Probe: a real run; an asynchronous listen EPERM; a synchronous listen throw; a listener that
  never answers (timeout); a spawn error result; a synchronous spawn throw; a child killed by
  a signal.
- Marker: only `1` counts, and `0`, `true`, `yes`, ` 1` and `1 ` are refused.
- `needs()`: it passes when the capability is present, fails with the exact reason when the run
  is not sandboxed, skips with the reason only when sandboxed, and refuses a malformed marker.
- Classifier: listen/spawn refusals are recognised, and file EPERM, EADDRINUSE and ordinary
  assertions are not.
- Summary: it prints nothing when clean, names a missing capability with no affected test,
  keeps the three groups and stray unhandled errors apart, and covers the unsandboxed hint and
  a missing probe.

Every run used Node 24, at most two workers, `NODE_OPTIONS=--max-old-space-size=3072`, and no
network.

| Run | Result |
| --- | --- |
| Before, listen and spawn forbidden (HEAD) | 79 failed, 4 skipped, 520 passed (603), 2 unhandled errors, 1,640 s |
| After, listen and spawn forbidden | 81 failed, 538 passed (619), no unhandled errors, 194 s. Every failure is a declared missing capability, and the reporter lists none undeclared. |
| After, forbidden, `AWP_TEST_SANDBOXED=1` | 538 passed, 81 skipped (619), exit 0. The summary lists all 81 as not run. |
| After, normal run as root | 619 passed (59 files) |
| After, normal run as a throwaway non-root user | 619 passed (59 files) |
| HEAD copies of the two permission tests, as root | 2 failed (the root assumption) |
| Package typecheck (`tsc -p tsconfig.json --noEmit`) | passed |
| Biome on the changed files | no errors. One warning predates this change: a non-null assertion in `custody.test.ts`. |

The 619 tests are the 603 existing tests, the 15 capability tests and the new `runHelper` test.
Comparing before and after: `custody` and "loads the pinned patched undici release" now run
under the sandbox. The guarded-fetch `beforeAll` no longer stops them.

The non-root run used a copy of the worktree without `.git`, with only the package directory
owned by the throwaway account. I removed the account and the copy afterwards.

## Remaining limits

- The probe checks only a listener on 127.0.0.1 and a child `node`. A sandbox that allows these
  but forbids, for example, a FIFO (`mkfifo`) or a specific executable still shows up as an
  undeclared failure in the summary, not as a declared capability.
- A `--reporter` flag on the command line replaces the configured reporters, so it drops the
  summary. The per-test messages remain, and so does the free-port helper's fail-fast message.
- The reproduction preload only emulates the sandbox. The 36J runner's real sandbox was not
  available here.

## Follow-ups recommended

- `credentials/cli.ts` `defaultOpen` calls `spawn` without a `try`. In a sandbox,
  `awp-credentials login` would throw `spawn EPERM` instead of printing the URL for manual use.
  The dashboard's `openInBrowser` already catches the throw. I did not change the credentials
  CLI because it is outside this brief's test scope; it should get the same `try` and a test.
- Other workspace packages with loopback or subprocess tests could adopt the same probe,
  `needs()` guard and reporter. They would need to be shared from a common test-support
  location rather than copied.

## Review fixes (round 1, `reviews/60-80e-gpt-review-1.md`)

- **`runHelper` maps only EPERM.** Only a synchronous `EPERM` from `spawn()` becomes
  `CredentialError("unavailable")`. Any other synchronous throw is rethrown as the identical
  object: a `TypeError` with `ERR_INVALID_ARG_TYPE`, `EACCES`, `ENOENT`, or an error without
  a code. Node emits EACCES asynchronously, which the existing `error` handler already maps.
  The new test "any other synchronous spawn throw is passed through unchanged" failed before
  the change: the `TypeError` came back as a `CredentialError`.
- **The failed-write test keeps the live record in place.** The grant stays at
  `grants/personal.json`. A partial `node:fs` mock in `credentials.test.ts` passes every call
  through, except that while `failTempWrites` is set, writes to a file opened under a `.tmp`
  name fail with an injected `EIO`. This holds for every account. The test checks that
  exactly one temporary file was hit, that the live record is byte-identical, and that no
  temporary file remains. I also ran a mutant that writes an existing grant in place, without
  the temporary file. Under that mutant the previous rename-away version passed and the new
  version fails (`expected [Function] to throw an error`).
- **The policy-engine process cases are split.**
  - "a missing binary is indeterminate" stays independent of spawn.
  - The hang case declares `needs("spawn")` and must report `ETIMEDOUT` after at least the
    300 ms deadline.
  - The oversized-reply case declares `needs("spawn")` and must report `ENOBUFS`.

  With spawn forbidden, the old combined test passed. The new cases fail with the declared
  reason, and the missing-binary case still passes.
- **A sandboxed run skips only on a permission denial.** With `AWP_TEST_SANDBOXED=1`, a
  test is skipped only when every missing capability was refused with `EPERM` or `EACCES`
  (`isPermissionDenial`). Any other probe failure still fails, and its message says so: a
  timeout, a child exiting nonzero, a `SIGSYS` kill, or a denial beside such a failure. The new
  test failed before the change: the ETIMEDOUT probe produced a plain capability error
  rather than the "not a permission denial" refusal.
- **Lows.**
  - The reporter group now reads "other failing test(s) hit a listen/spawn refusal during
    execution". The summary test failed on the old label.
  - `src/test-support/free-port.test.ts` checks the retry rule with a scripted `node:http`.
    Two `EADDRINUSE` errors followed by a bind succeed after three attempts. `EPERM`, `EACCES`
    and `EADDRNOTAVAIL` each reject after one attempt with the stated message. This behaviour
    already existed, so the test passed at once. A mutant that retries every error fails two
    of its three cases.

README and SKILL.md now state the EPERM/EACCES rule.

Round 1 verification: package suite `pnpm -w exec vitest run --root packages/personal-agent --maxWorkers=2`, 626 passed in 60 files. Package `tsc -p tsconfig.json --noEmit` passed. Biome reported no errors on the changed files.

## Review fixes (round 2)

<!-- AUTHORED-BY Codex GPT-6 -->

- The SPARQ stand-ins now use short executable paths relative to the test runner's working
  directory. Both limit tests failed with a `TMPDIR` longer than 200 characters before the
  change and passed afterward. A direct `spawnSync` check confirmed that truncating the Node
  error message to 200 characters cuts off `ETIMEDOUT` and `ENOBUFS` for the long paths.
- The oversized-reply fixture writes synchronously to stdout with `fs.writeSync(1, ...)`.
  The async fixture returned `EPERM` with zero bytes in this runner. The synchronous fixture
  exceeded the output limit and returned `ENOBUFS`, satisfying the existing assertion.
- The capability summary suggests `AWP_TEST_SANDBOXED=1` only when every failed capability
  probe reports `EPERM` or `EACCES`. A listen timeout is identified as a non-permission
  failure, including when the spawn probe reports `EACCES`. Without a probe result, the summary
  omits the hint. The timeout and missing-probe regression cases failed on the old hint and
  now pass. All 18 capability tests pass.

The requested package Vitest run finished with 548 passed, 80 failed, and 0 skipped across
60 files. Both SPARQ limit tests and all capability tests passed. The runner denied loopback
listening with `EPERM` for 68 tests. The other 12 failures were in subprocess tests, including
the canned SPARQ round trip that also failed before these changes, six SPARQ configuration
tests, FIFO creation, and four credential helper tests. Package TypeScript checking and Biome
checking on the changed paths both passed.
