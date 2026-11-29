// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { decisionsOf } from "../src/engine/compare.js";
import { afterRefusalProblem } from "../src/engine/run.js";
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

it("checks the committed trace corpus for effects after a refusal or stop", () => {
  type Outcome = { readonly outcome?: string; readonly reason?: string };
  type Summary = {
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
  let checked = 0;
  for (const file of readdirSync(traces).filter(
    (name) => name.endsWith(".json") && name !== "index.json",
  )) {
    const { events } = JSON.parse(readFileSync(join(traces, file), "utf8")) as TraceFile;
    const { expected, actual } = summaries.get(file) ?? {};
    const decisions = decisionsOf(events);
    const final = decisions.at(-1);
    const reported = [expected, actual].filter(stops);
    const judged = decisions.filter(
      (decision) =>
        stops(decision) &&
        (decision === final || reported.some((row) => row?.reason === decision.reason)),
    );
    if (reported.length && !judged.length) problems.push(`${file}: no deciding event`);
    for (const decision of judged) {
      const problem = afterRefusalProblem(events, decision);
      if (problem) problems.push(`${file}: ${problem}`);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(100);
  expect(problems).toEqual([]);
});
