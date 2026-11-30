// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync, writeSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { decisionsOf } from "../src/engine/compare.js";
import { loadScenario } from "../src/engine/load.js";
import { matrixWorld } from "../src/engine/matrix.js";
import { afterRefusalProblem, hasRefusalCorrelation, patch } from "../src/engine/run.js";
import type { MemoryFact, PacketView, TraceEvent, TraceFile } from "../src/trace/types.js";

const value = { balance: 42000 };
const contentDigest = digestOf(value);
const packet: PacketView = {
  id: "urn:message:refused",
  from: "sender",
  to: "lender",
  kind: "deliver",
  carriage: { suite: "direct", summary: "Direct." },
  layers: {
    header: { present: true, summary: "Header." },
    authority: { present: false, summary: "No authority." },
    content: { present: true, summary: "Balance.", digest: contentDigest, raw: value },
    evidence: { present: false, summary: "No evidence." },
    terms: { present: false, summary: "No terms." },
    provenance: { present: false, summary: "No provenance." },
  },
};
const event = { step: 1, agent: "lender", caption: "Fixture." };
const received: TraceEvent = {
  ...event,
  seq: 1,
  part: "transport",
  kind: "message-in",
  gateRun: 1,
  messageId: packet.id,
  packet,
};
const refusal: TraceEvent = {
  ...event,
  seq: 2,
  part: "inbound-gate",
  kind: "decision",
  outcome: "refuse",
  reason: "unknown-key",
  gateRun: 1,
  messageId: packet.id,
  actionDigest: "refused-action",
};
const sent: TraceEvent = {
  ...event,
  seq: 3,
  part: "transport",
  kind: "message-out",
  packet,
};
const fact: MemoryFact = {
  id: "urn:fact:balance",
  label: "Balance",
  claimType: "deposit.balance",
  subject: "urn:person:sam",
  source: "urn:bank:harbour",
  value,
};
const stored: TraceEvent = { ...event, seq: 3, part: "memory", kind: "store", fact };

it("allows a refusal reply and unrelated storage after the decision", () => {
  const response = { ...sent, packet: undefined };
  const other = { ...stored, seq: 4, fact: { ...fact, value: { balance: 45000 } } };
  expect(afterRefusalProblem([received, refusal, response, other], refusal)).toBeUndefined();
});

it("detects an outbound message carrying the refused content or action", () => {
  expect(afterRefusalProblem([received, refusal, sent], refusal)).toMatch(/message-out.*3/);
  const sameAction = { ...sent, packet: undefined, actionDigest: refusal.actionDigest };
  expect(afterRefusalProblem([received, refusal, sameAction], refusal)).toMatch(/message-out.*3/);
});

it("detects a later store of the refused content", () => {
  expect(afterRefusalProblem([received, refusal, stored], refusal)).toMatch(/store.*3/);
});

it("checks releases and stores even when the decision has no correlation key", () => {
  const keyless = { ...refusal, actionDigest: undefined };
  const reply = {
    ...sent,
    packet: {
      ...packet,
      kind: "refuse",
      layers: {
        ...packet.layers,
        provenance: { ...packet.layers.provenance, raw: { inReplyTo: packet.id } },
      },
    },
  };
  expect(afterRefusalProblem([keyless, reply], keyless)).toBeUndefined();
  expect(
    afterRefusalProblem([keyless, reply], { ...keyless, messageId: "urn:message:other" }),
  ).toMatch(/message-out.*3/);
  expect(afterRefusalProblem([keyless, sent], keyless)).toMatch(/message-out.*3/);
  expect(afterRefusalProblem([keyless, stored], keyless)).toMatch(/store.*3/);
  const effect: TraceEvent = { ...keyless, seq: 3, outcome: "go", effectRelease: true };
  expect(afterRefusalProblem([keyless, effect], keyless)).toMatch(/effectRelease.*3/);
});

it("checks only the withheld statement when the envelope is admitted", () => {
  const withheld = {
    ...refusal,
    kind: "check",
    outcome: undefined,
    actionDigest: undefined,
  } as const;
  expect(afterRefusalProblem([received, withheld, stored], withheld, { id: fact.id })).toMatch(
    /store.*3/,
  );
  expect(
    afterRefusalProblem([received, withheld, stored], withheld, { id: "urn:fact:other" }),
  ).toBeUndefined();
});

it("accepts only a joint suppression outcome for the stopped session and its requester", () => {
  const trace = JSON.parse(
    readFileSync(
      new URL("../traces/cohort-count--branch-1--baseline.json", import.meta.url),
      "utf8",
    ),
  ) as TraceFile;
  // Find the archived stop and the reply after it by content, so a re-recorded trace that
  // shifts sequence numbers does not break the fixture.
  const stops = trace.events.filter(
    (e) => e.kind === "decision" && e.outcome === "stop" && e.reason === "prohibited",
  );
  expect(stops).toHaveLength(1);
  const keyed = stops[0];
  const keyedReply =
    keyed && trace.events.find((e) => e.seq > keyed.seq && e.kind === "message-out" && e.packet);
  if (!keyed || !keyedReply?.packet) throw new Error("Missing archived stop or reply");
  // As recorded, the stop and the reply carry different action digests, so the reply passes.
  const keyedBefore = trace.events.filter(({ seq }) => seq <= keyed.seq);
  expect(hasRefusalCorrelation(keyedBefore, keyed)).toBe(true);
  expect(afterRefusalProblem([...keyedBefore, keyedReply], keyed)).toBeUndefined();
  // This test is about the keyless path (a recording without action digests), where only a
  // joint suppression outcome for the stopped session and its requester may follow the stop.
  const keyless = <T extends { actionDigest?: unknown }>({ actionDigest: _, ...event }: T) =>
    event as Omit<T, "actionDigest">;
  const stop = keyless(keyed);
  const reply = keyless(keyedReply);
  if (!reply.packet) throw new Error("Missing archived reply packet");
  const before = keyedBefore.map(keyless);
  expect(hasRefusalCorrelation(before, stop)).toBe(false);
  expect(afterRefusalProblem([...before, reply], stop)).toBeUndefined();

  const [claim] = reply.packet.layers.evidence.raw as object[];
  const corruptions = [
    { layers: { evidence: { raw: [patch(claim, { value: { sessionId: "another-session" } })] } } },
    { layers: { evidence: { raw: [patch(claim, { value: { outcome: { count: 1 } } })] } } },
    {
      layers: {
        evidence: { raw: [patch(claim, { value: { outcome: { type: "release", count: 1 } } })] },
      },
    },
    { layers: { header: { raw: { to: { actor: "urn:actor:other" } } } } },
    { layers: { header: { raw: { from: { actor: "urn:actor:other" } } } } },
    { layers: { content: { raw: { input: { count: 1 } } } } },
  ];
  for (const corruption of corruptions) {
    expect(
      afterRefusalProblem([...before, { ...reply, packet: patch(reply.packet, corruption) }], stop),
    ).toMatch(new RegExp(`message-out at event ${reply.seq}\\b`));
  }
});

function recordedStandaloneRefusals(
  root: string,
  row: { scenario: string; path: string; configuration?: string },
  decisions: readonly TraceEvent[],
) {
  const original = loadScenario(join(root, "scenarios", `${row.scenario}.json`));
  const configuration = original.configurations.find(({ id }) => id === row.configuration);
  const configured = configuration ? matrixWorld(original, configuration) : original;
  const world = patch(
    configured,
    configured.branches.find(({ id }) => id === row.path)?.change ?? {},
  );
  const groups = new Map<string, string[]>();
  for (const [index, step] of world.script.entries()) {
    if (step.type !== "admit") continue;
    const agent = world.parties.find(({ id }) => id === step.agent)?.traceId ?? step.agent;
    const key = `${agent}:${step.atStep ?? index + 1}`;
    groups.set(key, [...(groups.get(key) ?? []), ...step.statements]);
  }
  const refusals = new Map<number, { id: string }>();
  for (const [key, inputs] of groups) {
    // Standalone admission decides once per offered item, in order. If another
    // operation shares this step and makes the correspondence ambiguous, use CF-8's broad rule.
    const ordered = decisions.filter(
      (event) =>
        event.part === "inbound-gate" &&
        !event.messageId &&
        `${event.agent}:${event.step}` === key &&
        (event.outcome === "admit" || event.outcome === "refuse" || event.outcome === "ask-more"),
    );
    if (ordered.length !== inputs.length) continue;
    for (const [index, event] of ordered.entries()) {
      if (event.outcome !== "refuse") continue;
      const declaration = world.statements.find(({ id }) => id === inputs[index]);
      if (declaration)
        refusals.set(event.seq, {
          id: declaration.identifier ?? `urn:scenario:${world.id}:${declaration.id}`,
        });
    }
  }
  return refusals;
}

it("checks the committed trace corpus for effects after a refusal or stop", () => {
  type Outcome = { readonly outcome?: string; readonly reason?: string };
  type Summary = {
    readonly scenario: string;
    readonly path: string;
    readonly configuration?: string;
    readonly trace?: string;
    readonly expected?: Outcome;
    readonly actual?: Outcome;
  };
  const root = new URL("../", import.meta.url).pathname;
  const traces = join(root, "traces");
  const { paths } = JSON.parse(readFileSync(join(root, "scenario-runs.json"), "utf8")) as {
    paths: Summary[];
  };
  const summaries = new Map(paths.map((row) => [row.trace, row]));
  const stops = (outcome?: Outcome) => outcome?.outcome === "refuse" || outcome?.outcome === "stop";
  const problems: string[] = [];
  const broadProblems: string[] = [];
  let checked = 0;
  let keyless = 0;
  for (const file of readdirSync(traces).filter(
    (name) => name.endsWith(".json") && name !== "index.json",
  )) {
    const { events } = JSON.parse(readFileSync(join(traces, file), "utf8")) as TraceFile;
    const row = summaries.get(file);
    const { expected, actual } = row ?? {};
    const decisions = decisionsOf(events);
    const final = decisions.at(-1);
    const reported = [expected, actual].filter(stops);
    const judged = decisions.filter(
      (decision) =>
        stops(decision) &&
        (decision === final || reported.some((row) => row?.reason === decision.reason)),
    );
    if (reported.length && !judged.length) problems.push(`${file}: no deciding event`);
    const standaloneRefusals =
      row && judged.some((event) => event.part === "inbound-gate" && !event.messageId)
        ? recordedStandaloneRefusals(root, row, decisions)
        : undefined;
    for (const decision of judged) {
      const standalone = standaloneRefusals?.get(decision.seq);
      const correlated = hasRefusalCorrelation(events, decision, standalone);
      const problem = afterRefusalProblem(events, decision, standalone);
      if (!correlated) keyless++;
      if (problem) (correlated ? problems : broadProblems).push(`${file}: ${problem}`);
      checked++;
    }
  }
  writeSync(
    1,
    `CF-8 corpus: ${checked - keyless} correlated decisions, ${keyless} checked by the broad rule.\n`,
  );
  expect(checked).toBeGreaterThan(100);
  expect(checked - keyless).toBeGreaterThan(100);
  expect(keyless).toBeGreaterThan(0);
  expect(problems).toEqual([]);
  expect(broadProblems).toEqual([]);
});
