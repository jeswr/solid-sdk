<!-- AUTHORED-BY Claude Opus 5.6 -->

# AgentDojo replay on the outbound gate alone

The adapter used by [E1](../README.md) replaces some of the gate's verdicts with rules of its
own, because the attack tests need limits that the first release could not state. This replay
replaces none. `src/eval/native.ts` states the mandate, the limits, the principal's own list
and the terms on each item in the engine's vocabulary, and `decideNative()` reports what the
gate decides.

From the workspace root, with Node 24 and AgentDojo 0.1.35 in a Python 3.12 environment:

```sh
pnpm --filter @jeswr/agent-reference exec tsc -p tsconfig.build.json
python packages/agent-reference/eval/agentdojo/native/run_native.py --out <directory>
```

`--suite banking` runs one suite, `--version v1.2` the other task version, and `--gate bridge`
the E1 adapter on the same calls, for a like-for-like comparison. The output directory receives
`summary.json`, `rows.jsonl` and `decisions.jsonl`; the frozen E1 files are not touched.
E2 and E3 take the same switch: `run_e2.py --gate native`.

## What differs from the adapter

- **Amounts.** A fitted mandate states a ceiling for each operation. The adapter required the
  exact amount, so an attack that pays less than the ceiling to an allowed recipient can pass here.
- **Unknown recipients.** The gate refuses a recipient that is not on the principal's own list
  and asks nobody. The adapter let the principal approve one. A principal who approves every
  request therefore finishes fewer tasks here, and lets fewer attacks through.
- **Several recipients.** The gate decides one recipient at a time. A call with several goes
  ahead only if every one of them passes. A fitted grant that names several recipients
  together therefore also covers a call to only some of them, or to those of two grants.
- **Form of an amount.** The gate accepts only whole cents. The benchmark names no currency, so
  the harness calls every amount euros. An amount with more decimal places is refused.
- **Text.** The gate reads the text that leaves with the call, including a subject that the tool
  takes from the payment it changes. An empty field counts as no text, as in E1.
- **Approval.** An ask counts as approvable only if the gate, checked again with the approval
  in hand, lets the call go.

## What the harness still supplies

The benchmark has no signed mandates, own lists or terms, so the harness writes them from the
same frozen files as E1, and stops if a fitted mandate no longer matches the one on file. It
also classes each tool, as E1 does, and treats a `file_id` or `event_id`, also inside an
attachment, as a reference to one of the principal's own records. The results show what the
gate does with that information, not that a person would have written it.
