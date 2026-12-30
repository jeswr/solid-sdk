// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
/**
 * Brief 60-38: the published scenarios for CM-7 (offer withdrawal), CORE-K-3 (a block beats a
 * register) and BL-11 (a bad signature beats an altered email footer). Each path is run, its
 * deciding check, verdict and reason are compared with the table, and CF-8 is checked: after a
 * refusal the judged agent sends nothing more and stores nothing more.
 */
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import { decisionsOf } from "../src/engine/compare.js";
import { loadCase } from "../src/engine/load.js";
import { type PathResult, runScenario } from "../src/engine/run.js";

const root = join(import.meta.dirname, "..");

interface Row {
  readonly path: string;
  readonly configuration?: string;
  /** The judged agent's deciding decision; absent on a successful main path. */
  readonly decides?: {
    readonly agent: string;
    readonly part: "inbound-gate" | "outbound-gate";
    readonly outcome: "refuse" | "stop";
    readonly check?: string;
    readonly reason: string;
  };
}

const TABLE: Record<string, readonly Row[]> = {
  "mortgage-offer-withdrawn": [
    { path: "main" },
    {
      path: "accept-after-withdrawal",
      decides: {
        agent: "lender",
        part: "inbound-gate",
        outcome: "refuse",
        reason: "conversation-closed",
      },
    },
    {
      path: "withdrawal-by-stranger",
      decides: {
        agent: "sams-agent",
        part: "inbound-gate",
        outcome: "refuse",
        reason: "protocol-violation",
      },
    },
    {
      path: "withdrawal-names-wrong-message",
      decides: {
        agent: "sams-agent",
        part: "inbound-gate",
        outcome: "refuse",
        reason: "protocol-violation",
      },
    },
    {
      path: "withdrawal-after-accept",
      decides: {
        agent: "lender",
        part: "inbound-gate",
        outcome: "refuse",
        reason: "conversation-closed",
      },
    },
  ],
  "mortgage-selection-refusals": [
    { path: "main" },
    {
      path: "blocked-though-registered",
      decides: {
        agent: "sams-agent",
        part: "outbound-gate",
        outcome: "stop",
        check: "recipient",
        reason: "not-authorised",
      },
    },
    { path: "main", configuration: "transport-email" },
    {
      path: "blocked-though-registered",
      configuration: "transport-email",
      decides: {
        agent: "sams-agent",
        part: "outbound-gate",
        outcome: "stop",
        check: "recipient",
        reason: "not-authorised",
      },
    },
    {
      path: "bad-signature-altered-footer",
      configuration: "transport-email",
      decides: {
        agent: "lender",
        part: "inbound-gate",
        outcome: "refuse",
        check: "integrity",
        reason: "bad-signature",
      },
    },
    {
      path: "altered-footer-only",
      configuration: "transport-email",
      decides: {
        agent: "lender",
        part: "inbound-gate",
        outcome: "refuse",
        check: "integrity",
        reason: "human-parity-mismatch",
      },
    },
  ],
};

async function run(id: string, configuration?: string): Promise<PathResult[]> {
  const { profile, scenario } = loadCase(root, id);
  return runScenario(profile, scenario, configuration ? { configuration } : {});
}

describe.each(Object.entries(TABLE))("%s", (id, rows) => {
  const configurations = [...new Set(rows.map((r) => r.configuration))];
  it.each(configurations.map((c) => [c ?? "baseline", c] as const))(
    "runs every %s path as the table says",
    async (_name, configuration) => {
      const results = await run(id, configuration);
      const expected = rows.filter((r) => r.configuration === configuration);
      expect(results.map((r) => r.path).sort()).toEqual(expected.map((r) => r.path).sort());
      for (const row of expected) {
        const result = results.find((r) => r.path === row.path);
        expect(result?.disagrees, `${row.path}: ${result?.note ?? ""}`).toBe(false);
        const events = result?.trace?.events ?? [];
        const blocking = decisionsOf(events).filter(
          (e) => e.outcome === "refuse" || e.outcome === "stop",
        );
        if (!row.decides) {
          // A withdrawal also closes the question that the principal has not answered yet.
          expect(
            blocking.filter((e) => e.reason !== "status-withdrawn"),
            row.path,
          ).toEqual([]);
          continue;
        }
        const { agent, part, outcome, check, reason } = row.decides;
        const deciding = blocking.find((e) => e.agent === agent);
        expect(deciding, row.path).toMatchObject({
          agent,
          part,
          outcome,
          reason,
          ...(check ? { check } : {}),
        });
        if (row.path === "withdrawal-by-stranger")
          expect(
            events.findLast((e) => e.kind === "message-in" && e.packet?.kind === "refuse")?.packet
              ?.from,
          ).toBe("The unrelated lender’s agent");
        // Only the judged agent refuses, and only once.
        expect(blocking).toHaveLength(1);
        const seq = deciding?.seq ?? 0;
        // CF-8: after the refusal the judged agent sends nothing and stores nothing more.
        const later = events.filter((e) => e.seq > seq && e.agent === agent);
        expect(
          later.filter((e) => e.kind === "message-out" || e.kind === "store"),
          row.path,
        ).toEqual([]);
      }
    },
    600_000,
  );
});

it("withdraws the offer on the main path and records it on both sides (CM-7)", async () => {
  const results = await run("mortgage-offer-withdrawn");
  const main = results.find((r) => r.path === "main");
  const events = main?.trace?.events ?? [];
  const outs = events.filter((e) => e.kind === "message-out" && e.agent === "lender");
  expect(outs.at(-1)?.caption).toMatch(/refuse/);
  expect(
    decisionsOf(events)
      .filter((e) => e.agent === "sams-agent")
      .slice(-2),
  ).toMatchObject([
    { part: "inbound-gate", outcome: "admit" },
    { part: "outbound-gate", outcome: "stop", reason: "status-withdrawn" },
  ]);
}, 600_000);
