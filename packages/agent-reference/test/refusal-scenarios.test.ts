// AUTHORED-BY Claude Opus 5.5 (Brief 60-36)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import type { TraceEvent } from "../src/trace/types.js";

const root = join(import.meta.dirname, "..");

interface Expected {
  agent: string;
  part: "inbound-gate" | "outbound-gate";
  outcome: "refuse" | "stop";
  check: string;
  reason: string;
}

const inbound = (agent: string, check: string, reason: string): Expected => ({
  agent,
  part: "inbound-gate",
  outcome: "refuse",
  check,
  reason,
});
const outbound = (agent: string, check: string, reason: string): Expected => ({
  agent,
  part: "outbound-gate",
  outcome: "stop",
  check,
  reason,
});

// Brief 60-36 part B. The conversation file and the approval-mismatch, terms-digest-mismatch,
// missing-context, task-budget and adapter-fails branches are not published; see
// BRIEF-60-36-PART-B.md for the reason each was left out.
const table: Record<string, Record<string, Expected>> = {
  "mortgage-envelope-refusals": {
    "wrong-audience": inbound("lender", "integrity", "wrong-audience"),
    expired: inbound("lender", "integrity", "expired"),
    "not-yet-valid": inbound("lender", "integrity", "not-yet-valid"),
    "lifetime-too-long": inbound("lender", "integrity", "lifetime-too-long"),
    malformed: inbound("lender", "integrity", "malformed"),
    "too-many-items": inbound("lender", "integrity", "bounds-exceeded"),
  },
  "mortgage-fee-refusals": {
    "agreement-expired": outbound("sams-agent", "P1", "expired"),
    "order-repeated": outbound("sams-agent", "P7", "replay-conflict"),
    "receipt-differs": inbound("sams-agent", "receipt", "receipt-mismatch"),
  },
  "mortgage-approval-refusals": {
    "mandate-invalid": outbound("sams-agent", "mandate", "mandate-invalid"),
    "representation-expired": inbound("lender", "authority", "representation-expired"),
  },
};

// A refusal may only be answered with a reply bound to the refused message (CF-8).
const refusalReplies = new Set(["refuse", "challenge", "unsupported", "indeterminate"]);

describe.each(Object.keys(table))("%s", (id) => {
  it("refuses each branch at the check, verdict and reason in the table, and nothing follows", async () => {
    const { profile, scenario } = loadCase(root, id);
    const expected = table[id] ?? {};
    expect(scenario.branches.map((branch) => branch.id).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    expect(scenario.useCase).toBe("mortgage-in-principle");
    const results = await runScenario(profile, scenario, { reportExpectationFailures: true });
    const main = results.find((result) => result.pathKind === "main");
    expect(main?.disagrees, `${id}/main`).toBe(false);
    expect(main?.trace?.configuration.id, `${id}/main`).toBe("baseline");
    for (const [branch, want] of Object.entries(expected)) {
      const label = `${id}/${branch}`;
      const result = results.find((path) => path.path === branch);
      expect(result?.disagrees, label).toBe(false);
      expect(result?.actual, label).toEqual({
        outcome: want.outcome,
        check: want.check,
        reason: want.reason,
      });
      const events: readonly TraceEvent[] = result?.trace?.events ?? [];
      const decision = events.find(
        (e) =>
          e.kind === "decision" &&
          e.agent === want.agent &&
          e.part === want.part &&
          e.outcome === want.outcome &&
          e.reason === want.reason,
      );
      expect(decision, `${label}: deciding decision`).toBeDefined();
      if (!decision) continue;
      const check = events.find(
        (e) =>
          e.kind === "check" &&
          e.seq < decision.seq &&
          e.agent === want.agent &&
          e.part === want.part &&
          e.gateRun === decision.gateRun &&
          e.check === want.check,
      );
      expect(check, `${label}: deciding check`).toMatchObject({
        verdict: "fail",
        reason: want.reason,
      });
      // CF-8: the deciding agent stores nothing and releases no action or effect after the
      // refusal; at most it answers with a refusal bound to the refused message.
      const later = events.filter((e) => e.seq > decision.seq && e.agent === want.agent);
      expect(
        later.filter((e) => e.kind === "store"),
        `${label}: later store`,
      ).toEqual([]);
      const replies = new Set(
        later
          .filter((e) => e.kind === "message-out" && refusalReplies.has(e.packet?.kind ?? ""))
          .map((e) => e.messageId),
      );
      expect(
        later.filter(
          (e) =>
            e.kind === "decision" &&
            e.part === "outbound-gate" &&
            e.outcome === "go" &&
            !replies.has(e.messageId),
        ),
        `${label}: later release other than a refusal reply`,
      ).toEqual([]);
      for (const out of later.filter((e) => e.kind === "message-out")) {
        expect(refusalReplies.has(out.packet?.kind ?? ""), `${label}: ${out.packet?.kind}`).toBe(
          true,
        );
      }
      if (want.outcome === "stop") expect(later, `${label}: events after the stop`).toEqual([]);
    }
  }, 300_000);
});
