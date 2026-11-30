<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-41) -->
# Brief 60-41 — Compact trace follow-ups

- **sst-ans.165.** The trace node count follows `JSON.stringify` for `undefined`. An omitted object member costs zero nodes and an array slot serialized as `null` costs one. Regression tests exercise both an interned and an inline settlement at exactly 2,000,000 nodes and verify refusal at 1,999,999.
- **sst-ans.166.** Settlements outside the record shape stay inline even when their canonical JSON reaches 256 bytes. CF-16 and its conformance entry now specify that fallback. Record sizing and hashing see normalized array values. Tests cover a small inline settlement and a large interned record containing an `undefined` array element.
- **sst-ans.166.** The JSON scanner reuses one lazily allocated set per nesting level. Callers with only a byte limit, including payment and recorded-message readers, retain their pre-#737 error order. The x402 payment-required parser test pins the syntax, duplicate-member and non-finite-number errors. The trace reader continues to enforce its node and depth limits before parsing the complete document.

## Scanner timing

A 37,888,891-byte UTF-8 object with 3,000,000 distinct names and a value of `0` for each name was fed to `strictJson` with the trace defaults. Every sample stopped at the 2,000,000-node limit. Node v24.22.3 used a 2 GB heap. The timer covered decoding and scanning, with input construction and warm-up outside the timer. Five paired samples ran in fresh processes.

| Scanner | Median | Range |
| --- | ---: | ---: |
| Before, `4191b9949` | 1,606.3 ms | 1,504.5–3,294.2 ms |
| After, Brief 60-41 | 1,564.0 ms | 1,390.8–2,347.3 ms |

## Verification

- All 133 tests passed across `trace-compact` (34), `traces` (16), `settlement/x402` (39), `settlement/http` (25), `recorded-joint` (3), and `conformance-matrix` (16). Vitest ran one file at a time with `--maxWorkers=1` and a 2 GB heap. All 295 committed traces round-tripped byte for byte through both reader entry points.
- The manual TypeScript compile and generated-file copy, package typecheck and lint, and root agent-layer guard passed. Lint reported warnings and informational diagnostics with zero RDF pipeline failures.
- `node scripts/check-no-trace-change.mjs` passed for both scenarios, each reporting 295 runs, zero disagreements and five blocked paths.
- `NODE_OPTIONS=--max-old-space-size=3072 node scripts/generate-traces.mjs` wrote five traces and exited 0. The requested `git checkout -- traces scenario-runs.json` and `git clean -fdq traces` both exited 0. The trace, outline and manifest paths have an empty diff against HEAD.
