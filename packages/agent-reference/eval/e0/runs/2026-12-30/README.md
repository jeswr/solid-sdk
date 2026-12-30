<!-- AUTHORED-BY Claude Opus 5.6 -->
# The run of 30 December 2026

A second full run of E0, on commit `f5745cf6194974b83a0f498e91becd67351943f2`. The figures and how to
read them are in section 11.1 of [the evaluation](../../../../../../docs/specs/agent/60-evaluation.md),
the checks in [VALIDATION.md](../../VALIDATION.md). The files one folder up still describe the run of
29 December 2026.

| File | What it holds |
|---|---|
| `E0-SUMMARY.md`, `e0-compact.json` | The summary, and the counts of each path |
| `a-worst-case.json.xz` | Every finding of method A |
| `b-mutations.json.xz` | Every change of method B, with its expected and its actual result. The four false admits carry the message, the state before it and the events |
| `c-faults.json.xz` | Every fault of method C, with the checker's answer. The two complete records of each fault are left out, because they take 118 MB |
| `spec-clauses.json` | The digests of the specification files at that commit |

Unpack a file with `xz -dk <file>`. To make them all again, including the records, use Node 24 and
run `pnpm --filter @jeswr/agent-reference eval:e0 --seed=20261113 --n=200` at that commit with the
`run.mjs` of the commit that added this folder.

SHA-256 digests of the files as the run wrote them:

- a-worst-case.json: `089a420441b60fb7f47869216c2e9e9f9fe072ef14ea5ab2c42d3e17bc58ca51`
- b-mutations.json: `1396c2c8de737a82bb6f256a20c328f37aefa005cd6b1896f9365b640123ae80`
- c-faults.json, with the records: `d7e806492f8ef47df93a10db8d5a2c28601eae2a2e6650574d0a9cc75828f4e7`
- e0-compact.json: `548e7b9716702f691c2fd15e34c4b09a1ef737eccc28780e8ce84ebb8a76cec4`
