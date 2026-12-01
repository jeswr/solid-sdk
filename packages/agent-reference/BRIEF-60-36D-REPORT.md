<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36d) -->
# Brief 60-36d refusal evidence

Four new fictional mortgage scenarios add seven refusal branches and four main paths, all under baseline. The expectations were written before the first preview. Each scenario was recorded separately with linked output and every entry in the final outlines was reviewed. The required baseline scenario list is unchanged.

## sst-ans.270 and sst-ans.276 decision-only refusals

The core reason registry classifies these refusals as interaction failures. No branch-base outline contained any of the four reason codes. A checkless branch expectation may now name an exact inbound refusal reason. The comparator requires a refusal decision by the judged agent with that reason. Checked expectations still require their own check witness. The engine retains the outcome and reason and omits the check field for a decision-only result.

Consecutive fixture edits to a typed message are now signed together before any wire edit. This lets a fixture replace a kind and its required body together. Each edit still requires explicit re-signing. The existing receive path, outbound gate and inbound gate behave as before.

The conversation main path discovers the lender and proposes a mortgage application. The terms scenario uses the separate main path needed to reach a valid acceptance of the lender's counter-offer. Its branch keeps the current proposal reference and substitutes the digest of the superseded opening terms. The CORE-M-12 branch checks the lender's conversation state before and after the invalid refusal and asserts exact equality.

## sst-ans.276 unpinned key

The main path sends an application after a mutual introduction. The branch retains the sender's pin of North Bank and removes North Bank's pin of Sam's agent through the existing trust fixture. Sam's agent sends the application with its regular signing key in both paths.

## sst-ans.273 task step budget

The scenario party may set a positive integer `maxStepsPerTask` bounded by the runtime default of 128. A supplied value overrides that agent's step count within the fixture limits already selected by the engine. The branch lowers Sam's agent to one step. The main path releases both proposals in a single task. The branch releases the first and stops the second. The scoped JSON-LD term, scenario vocabulary and pinned context digest were updated together. The package embedding script regenerated the browser's copy in `src/platform/package-files.ts`. Its decoded scenario context matches the JSON-LD file byte for byte, and all other embedded entries match the branch base.

## sst-ans.272 adapter failure

`adapter-fails` was left out. CORE-OUT-9 requires a durable decision before an effect and a durable result afterward. The adapter contract distinguishes a definite `not-executed` result from `uncertain`, which covers a throw or timeout. The generic effect path records those conclusions as effect outcomes. It has no `execution-failed` outbound evidence check or stop to witness after the adapter reports failure. A scenario enum alone would leave that outcome unchanged. CORE-OUT-9 stays partly.

## sst-ans.271 approval binding

`approval-for-another-action` was left out. An approval signed for another digest finds no matching pending action and returns `approval-denied` without releasing anything. The outbound `limits-approval` check emits `approval-mismatch` if the prepared message differs from the saved approved binding. The scenario approval API has no seam between that saved binding and message preparation. The existing tests vary the prepared message with a runtime spy. CORE-OUT-7 stays partly.

## Expected and observed outcomes

| Scenario and branch | Handwritten expectation | Recorded witness | Trace decision sequence |
|---|---|---|---:|
| `mortgage-conversation-refusals / after-close` | Lender inbound refuses with `conversation-closed` | Inbound decision, fail, `conversation-closed`, refuse | 50 |
| `mortgage-conversation-refusals / deliver-without-request` | Lender inbound refuses with `protocol-violation` | Inbound decision, fail, `protocol-violation`, refuse | 43 |
| `mortgage-conversation-refusals / operation-not-offered` | Lender inbound refuses with `unsupported-operation` | Inbound decision, fail, `unsupported-operation`, refuse | 43 |
| `mortgage-conversation-refusals / refuse-of-unsent-message` | Lender inbound refuses with `protocol-violation` | Inbound decision, fail, `protocol-violation`, refuse | 43 |
| `mortgage-terms-refusals / accept-of-earlier-terms` | Lender inbound refuses with `terms-digest-mismatch` | Inbound decision, fail, `terms-digest-mismatch`, refuse | 84 |
| `mortgage-unpinned-key / unknown-key` | Lender inbound `integrity` fails with `unknown-key` and refuses | `integrity`, fail, `unknown-key`, refuse | 13 |
| `mortgage-task-budget / task-budget` | Sam's outbound `limits-approval` fails with `budget-exceeded` and stops | `limits-approval`, fail, `budget-exceeded`, stop | 17 |

For CF-8, review of all seven trace tails found zero later stores or effect releases. Only `operation-not-offered` has a later `message-out`. It is a signed `unsupported` reply. Both the wire document and its signed JWS payload name exactly the deciding decision's refused message in `inReplyTo` and the body `ref`. The wire content has the reason code and reference, and the diagnostic detail stays in the lender's record. The refusal suite exercises the branch checks, decisions and reply bindings.

## Corpus totals

Before is `origin/main` at b6b7e68d9, after merging #743 and brief 60-28.

| Measure | Before | After |
|---|---:|---:|
| Scenarios in the refusal test | 3 | 7 |
| Refusal branches in that test | 11 | 18 |
| Manifest paths | 316 | 327 |
| Published traces and index rows | 311 | 322 |
| Baseline runs | 194 | 205 |
| Disagreements | 0 | 0 |
| Blocked paths | 5 | 5 |
| JSON-LD fixtures and pinned engine digests | 157 | 161 |
| Baseline decision oracle paths | 189 | 200 |
| Matrix rows marked `met` | 72 | 73 |
| Matrix rows marked `partly` | 87 | 86 |
| Matrix rows marked `document-only` | 64 | 64 |

The two indexes contain their exact branch-base rows in their original order followed by 11 new rows each. The worktree has four new linked tables, 11 new outlines and 11 new traces. Every pre-existing trace, outline and linked table in the worktree is byte-identical. All 157 existing engine digests and all 157 existing RDF expansions are identical. The new scenario, outline and trace envelopes carry this brief's authorship marker. The linked-table format contains only its digest-keyed entries. All 82 entries in the four new tables resolve to references in the new traces. The first conversation and terms recording pass picked up two configurations inherited from the source fixture. I removed those new outputs and the inherited configuration declarations. The final recordings use the finalized baseline-only scenario files, and their outline entries match the first baseline recordings.

## Conformance matrix

| Row | Status | Change |
|---|---|---|
| CORE-M-7 | partly | Cites the superseded-terms trace and refusal tests. The refusal is a decision without a separate deciding check. |
| CORE-M-12 | partly | Cites the unsent-reference trace and the conversation-state equality assertion. The refusal is a decision without a separate deciding check. |
| CORE-X-1 | partly | Cites the minimal unsupported reply, invalid closing reference and closed conversation traces. Evidence for minimal peer disclosure remains incomplete across all failures. |
| CORE-IN-1 | partly → met | Adds the failing `integrity` check with `unknown-key` to the existing proof verification evidence. |
| CORE-OUT-6 | partly | Adds the failing `limits-approval` check with `budget-exceeded` and cites the task and signed payment budget tests. Review kept it partly: no published trace yet shows the signed task-budget exception rejecting an approval for another task or releasing an approved over-budget payment. |
| CORE-OUT-9 | partly | Describes the definite adapter result and the missing published `execution-failed` conclusion. |

CORE-L-13 remains partly because its evidence needs a refusal to call a tool omitted from the signed implementation statement. The operation branch exercises the lender's inbound offer list. The matrix reason-coverage test now requires the six codes witnessed by these recordings. Five were absent from the branch-base outlines. The forged-source outlines already showed `unknown-key` at the source check, and the new recording shows it at envelope integrity. The five-code unproduced set stays unchanged.

## Preservation and tool results

Node 24 compilation and generated-file copy, `pnpm run typecheck`, Biome at error level over `src test scripts conformance`, schema export and `--check`, the embedded package file check, and `git diff --check` passed. The fixture tools checked 161 JSON-LD roots with zero failures and verified 161 pinned digests. The trace-preservation guard passed both of its runs with 320 runs, zero disagreements and five blocked paths.

The requested standalone `node scripts/generate-traces.mjs` completed in a disposable copy. It rewrote the five legacy baseline traces for `mortgage-core`, `mortgage-injected-fee`, `mortgage-main`, `mortgage-out-of-limit` and `mortgage-over-ask` and replaced the copied 320-entry index with its five reference entries. The worktree retains its 320-entry index. `git status --short traces outlines scenario-runs.json` lists the 26 new artifacts and only the two modified indexes.

### Vitest results

Node 24 ran one Vitest process at a time with one worker and a 2,048 MiB heap. The first run completed all ten files with 234 passes and the existing expected failure for warm-cache trace identity in `scenario-runs.test.ts` (sst-ans.74).

| Test file | Passed |
|---|---:|
| `test/refusal-scenarios.test.ts` | 7 |
| `test/conformance-matrix.test.ts` | 17 |
| `test/scenario-runs.test.ts` | 18, plus one existing expected failure |
| `test/labels.test.ts` | 5 |
| `test/fixtures-jsonld.test.ts` | 10 |
| `test/record-corpus.test.ts` | 1 |
| `test/branch-comparison.test.ts` | 153 |
| `test/inbound-closing.test.ts` | 8 |
| `test/approval-release.test.ts` | 9 |
| `test/task-budget.test.ts` | 6 |
| `test/engine.test.ts` with `-t "data contracts"` | 8 |
| `test/engine.test.ts` with `-t "loads every declared case"` | 1 |
| `test/platform/scenarios.browser.test.ts` with the browser config | 11 |
| `test/platform/embed.test.ts` | 3 |
| `test/oracle.test.ts` after the append-only update | 2 |
| `test/oracle-snapshot.test.ts` | 1 |

The record-corpus test round-tripped and verified 36,271 entries from 461 ledgers across 91 paths.

The broader 88-file run passed 811 tests, including 88 native-state, 43 configuration-matrix, ten confinement and one complete-model test. The existing conditional guards skipped 37 tests for absent optional proof adapters and 12 tests because the sandbox denied a loopback listener. The broader run initially found an outdated oracle path count. The oracle snapshot now appends the 14 paths from Brief 60-36 and this lane’s 11 paths from their recorded traces. All 173 historical decision sequences remain exactly as stored. The rerun passed the full comparison of all 198 paths and the separate snapshot-tool test.

## Schema, context and engine changes

```diff
diff --git a/packages/agent-reference/schemas/agent-scenario.schema.json b/packages/agent-reference/schemas/agent-scenario.schema.json
index 4330b2682..a24ec918f 100644
--- a/packages/agent-reference/schemas/agent-scenario.schema.json
+++ b/packages/agent-reference/schemas/agent-scenario.schema.json
@@ -5813,4 +5813,9 @@
             "type": "string",
             "pattern": "^[a-z0-9][a-z0-9-]*$"
+          },
+          "maxStepsPerTask": {
+            "type": "integer",
+            "exclusiveMinimum": 0,
+            "maximum": 128
           }
         },
@@ -12776,8 +12781,26 @@
             "required": [
               "outcome",
-              "check",
               "reason"
             ],
-            "additionalProperties": false
+            "additionalProperties": false,
+            "anyOf": [
+              {
+                "required": [
+                  "check"
+                ]
+              },
+              {
+                "properties": {
+                  "outcome": {
+                    "const": "refuse"
+                  }
+                },
+                "not": {
+                  "required": [
+                    "continues"
+                  ]
+                }
+              }
+            ]
           },
           "catalogueExpected": {
@@ -13494,5 +13517,5 @@
     }
   },
-  "x-authored-by": "Codex GPT-6; Codex GPT-6.2 Sol (Brief 60-11); AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)",
+  "x-authored-by": "Codex GPT-6; Codex GPT-6.2 Sol (Brief 60-11); AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14); AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36d)",
   "$id": "urn:agent-reference:schema:agent-scenario:0.2"
 }
diff --git a/packages/agent-reference/scripts/schema-authorship.mjs b/packages/agent-reference/scripts/schema-authorship.mjs
index 2bf92c790..de11eac77 100644
--- a/packages/agent-reference/scripts/schema-authorship.mjs
+++ b/packages/agent-reference/scripts/schema-authorship.mjs
@@ -3,5 +3,5 @@ export const schemaAuthorship = (name) =>
   ({
     "agent-scenario":
-      "Codex GPT-6; Codex GPT-6.2 Sol (Brief 60-11); AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)",
+      "Codex GPT-6; Codex GPT-6.2 Sol (Brief 60-11); AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14); AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36d)",
     "agent-trace-0.2": "AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32)",
   })[name] ?? "Codex GPT-6";
diff --git a/packages/agent-reference/src/engine/compare.ts b/packages/agent-reference/src/engine/compare.ts
index 1fc3c9270..25576f1b5 100644
--- a/packages/agent-reference/src/engine/compare.ts
+++ b/packages/agent-reference/src/engine/compare.ts
@@ -185,5 +185,5 @@ export interface ComparisonRun {
 interface DecisionWitness {
   readonly outcome: string;
-  readonly check: string;
+  readonly check?: string;
   readonly reason: string;
 }
@@ -207,4 +207,5 @@ function inMessageRun(run: ComparisonRun, check: TraceEvent): boolean {

 function witnessCheck(run: ComparisonRun, decision: TraceEvent, witness: DecisionWitness) {
+  if (witness.check === undefined) return false;
   return run.events.some(
     (check) =>
@@ -253,5 +254,10 @@ export function witnessedDecision(
       (!agent || decision.agent === agent) &&
       comparisonOutcome(decision.outcome) === comparisonOutcome(witness.outcome) &&
-      witnessCheck(run, decision, witness) &&
+      (witness.check === undefined
+        ? witness.outcome === "refuse" &&
+          decision.part === "inbound-gate" &&
+          decision.outcome === "refuse" &&
+          decision.reason === witness.reason
+        : witnessCheck(run, decision, witness)) &&
       (witness.outcome !== "go" ||
         decision.outcome !== "admit" ||
diff --git a/packages/agent-reference/src/engine/run.ts b/packages/agent-reference/src/engine/run.ts
index c8cf04cae..f6a4430bf 100644
--- a/packages/agent-reference/src/engine/run.ts
+++ b/packages/agent-reference/src/engine/run.ts
@@ -642,5 +642,6 @@ export async function runScenario(
   for (const path of paths) {
     const world = scenarioSchema.parse(patch(configured, path.change));
-    const guarded = path.kind === "branch" && (!!path.onlyUnder || !!path.expect?.continues);
+    const witness = path.expect;
+    const guarded = path.kind === "branch" && (!!path.onlyUnder || !!witness?.continues);
     const mainSteps =
       guarded && path.change.script !== undefined
@@ -772,10 +773,9 @@ export async function runScenario(
         ? compareBranch(proofVariant ? undefined : mainRun, run, {
             judgedAgent,
-            witness: path.expect,
+            witness,
             expectedOutcome: expected?.outcome,
             changedSteps,
           })
         : undefined;
-    const witness = path.expect;
     const statement = comparison?.judged?.kind === "check" ? comparison.judged : undefined;
     const withholding =
@@ -800,5 +800,6 @@ export async function runScenario(
     let expectationProblem: string | undefined;
     if (witness && !witnessed) {
-      expectationProblem = `expected ${witness.check}/${witness.reason} -> ${witness.outcome}`;
+      const expectedCheck = witness.check ? `${witness.check}/` : "";
+      expectationProblem = `expected ${expectedCheck}${witness.reason} -> ${witness.outcome}`;
     }
     // Protocol-specific outbound stops keep their checks. Inbound refusals always
@@ -880,5 +881,9 @@ export async function runScenario(
     const actual =
       !guardFailure && !firstDifference && witness && witnessed
-        ? { outcome: witness.outcome, reason: witness.reason, check: witness.check }
+        ? {
+            outcome: witness.outcome,
+            reason: witness.reason,
+            ...(witness.check ? { check: witness.check } : {}),
+          }
         : judged?.outcome && (guardFailure || judgedReason)
           ? {
@@ -2253,5 +2258,14 @@ async function runPath(
         });
   recorder.settlement(settlement);
+  const fixtureLimits = scenario.requiredMethods.length
+    ? DERIVATION_LIMITS
+    : profile.forum
+      ? RECORD_LIMITS
+      : undefined;
   for (const agent of agents) {
+    const limits =
+      agent.maxStepsPerTask === undefined
+        ? fixtureLimits
+        : { ...fixtureLimits, maxStepsPerTask: agent.maxStepsPerTask };
     cast.trust.set(agent.id, {
       ...required(cast.trust.get(agent.id)),
@@ -3160,6 +3174,5 @@ async function runPath(
             ? { bindings: carriage.advertisements(agent.id) }
             : {}),
-        ...(profile.forum ? { limits: RECORD_LIMITS } : {}),
-        ...(scenario.requiredMethods.length ? { limits: DERIVATION_LIMITS } : {}),
+        ...(limits ? { limits } : {}),
         disclosureChecks: Object.fromEntries(
           scenario.stores.map((store) => [
@@ -4161,5 +4174,6 @@ async function runPath(
         let wire = structuredClone(item.out.wire);
         let hostileMessage = structuredClone(item.out.message);
-        for (const injection of scenario.inject.filter((i) => i.step === step.id)) {
+        const injections = scenario.inject.filter((i) => i.step === step.id);
+        for (const [index, injection] of injections.entries()) {
           const target = injection.target !== "wire" ? structuredClone(hostileMessage) : wire;
           let at: Record<string, unknown> =
@@ -4184,4 +4198,8 @@ async function runPath(
             if (!injection.resign)
               throw new Error("body injection requires explicit hostile re-signing");
+            // A kind and its body can change together. Sign the complete message before any
+            // subsequent wire edits, without serialising intermediate message shapes.
+            const next = injections[index + 1];
+            if (next && next.target !== "wire") continue;
             const config = configurationById(hostileMessage.configuration);
             const key = cast.get(item.from).actorKey;
diff --git a/packages/agent-reference/src/engine/schema.ts b/packages/agent-reference/src/engine/schema.ts
index c3ddd0213..328f5b7b6 100644
--- a/packages/agent-reference/src/engine/schema.ts
+++ b/packages/agent-reference/src/engine/schema.ts
@@ -7,4 +7,5 @@
 import { z } from "zod";
 import { emailAddress } from "../bindings/email.js";
+import { DEFAULT_LIMITS } from "../core/limits.js";
 import { CORE_REASON_CODES } from "../core/types.js";
 import { queryPolicyOptions } from "../derive/adapters/sparq-zk-query.js";
@@ -269,4 +270,17 @@ const expectation = z.strictObject({
 });
 const catalogueExpectation = expectation.omit({ check: true, continues: true });
+const branchExpectation = expectation
+  .partial({ check: true })
+  .refine(
+    ({ check, outcome, continues }) =>
+      check !== undefined || (outcome === "refuse" && continues === undefined),
+    { error: "Only a refusal without continues may omit the deciding check", path: ["check"] },
+  )
+  .meta({
+    anyOf: [
+      { required: ["check"] },
+      { properties: { outcome: { const: "refuse" } }, not: { required: ["continues"] } },
+    ],
+  });
 const party = z.strictObject({
   id: slug,
@@ -296,4 +310,5 @@ const party = z.strictObject({
   runs: z.enum(["agent", "issuer-only", "mailbox"]),
   actsFor: slug.optional(),
+  maxStepsPerTask: z.number().int().positive().max(DEFAULT_LIMITS.maxStepsPerTask).optional(),
 });
 const ownEntry = z.strictObject({
@@ -1192,5 +1207,5 @@ export const scenarioSchema = z.strictObject({
         .meta({ not: { required: ["profileChange"] } }),
       profileChange: object.optional(),
-      expect: expectation,
+      expect: branchExpectation,
       catalogueExpected: catalogueExpectation.optional(),
       outline: outlineSchema,
diff --git a/packages/agent-reference/src/wire/store-contexts.ts b/packages/agent-reference/src/wire/store-contexts.ts
index d2bcd0b58..5caa837e3 100644
--- a/packages/agent-reference/src/wire/store-contexts.ts
+++ b/packages/agent-reference/src/wire/store-contexts.ts
@@ -15,5 +15,5 @@ export const STORE_CONTEXT_SHA256 =
 export const SCENARIO_CONTEXT = "https://w3id.org/jeswr/awp/context/scenario/v1";
 export const SCENARIO_CONTEXT_SHA256 =
-  "aef0198253ce16176bccc0487e6a3f98f54dd68e80154d7b9e0547df5ae13aad";
+  "37138225110d93287fabcf23ea30f373a433ac92b074d8f1899022f2c4af458a";

 let storeContext: Record<string, unknown> | undefined;
diff --git a/packages/agent-reference/vocab/context/scenario-v1.jsonld b/packages/agent-reference/vocab/context/scenario-v1.jsonld
index 5703565ec..377713eb7 100644
--- a/packages/agent-reference/vocab/context/scenario-v1.jsonld
+++ b/packages/agent-reference/vocab/context/scenario-v1.jsonld
@@ -1079,4 +1079,5 @@
       "@context": {
         "id": "awps:slug",
+        "maxStepsPerTask": "awps:maxStepsPerTask",
         "configurations": {
           "@id": "awps:partyConfigurations",
diff --git a/packages/agent-reference/vocab/scenario.ttl b/packages/agent-reference/vocab/scenario.ttl
index 3f251f087..409937df3 100644
--- a/packages/agent-reference/vocab/scenario.ttl
+++ b/packages/agent-reference/vocab/scenario.ttl
@@ -1195,4 +1195,9 @@ awps:maxStatusAgeSeconds a rdf:Property;
     rdfs:domain rdfs:Resource;
     rdfs:range xsd:decimal.
+awps:maxStepsPerTask a rdf:Property;
+    rdfs:label "max steps per task";
+    rdfs:comment "Lowers the number of proposals an agent can make for one scenario task.";
+    rdfs:domain rdfs:Resource;
+    rdfs:range xsd:integer.
 awps:mayDelegate a rdf:Property;
     rdfs:label "may delegate";
```

## Review notes

The published JSON Schema treats a branch `change` patch as opaque, so it accepts a patched `maxStepsPerTask` of 0, 0.5 or 129. The engine parses every patched scenario with the runtime schema before running it and rejects those values, so the ceiling of 128 holds at run time. The same holds for any other value set through a patch.
