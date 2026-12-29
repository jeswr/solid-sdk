// AUTHORED-BY Claude Opus 5.6
// sst-ans.274: the reply to an incomplete statement of a needed kind says what it leaves out.
import { expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";

it("asks the sender at once for a complete statement and goes on with it", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "mortgage-stale-evidence",
  );
  // The first statement now states no time at all, where the published scenario has an old one.
  const statements = Object.values(scenario.statements) as unknown as Record<string, unknown>[];
  const first = statements.find((s) => s.id === "stale-deposit")!;
  const value = first.value as Record<string, unknown>;
  delete first.asOf;
  delete value.issuedAt;
  delete value.period;
  const [result] = await runScenario(profile, scenario, {
    compare: false,
    testOnly: true,
    reportExpectationFailures: true,
  });
  const events = result!.trace!.events;
  const ask = events.find((e) => e.agent === "lender" && e.outcome === "ask-more")!;
  expect(ask).toMatchObject({ kind: "decision", reason: "missing-context" });
  const request = events.find(
    (e) => e.seq > ask.seq && e.kind === "message-out" && e.packet?.kind === "challenge",
  );
  expect(request?.packet?.layers.content.raw).toMatchObject({
    reason: "missing-context",
    detail: expect.stringContaining("does not say the time or the period it speaks of"),
    needs: { claim: "deposit.balance" },
  });
  const stored = events
    .filter((e) => e.kind === "store" && e.agent === "lender")
    .map((e) => e.fact?.id);
  expect(stored).toContain("urn:awp:evidence:harbourbank-deposit-fresh");
  expect(stored).not.toContain("urn:awp:evidence:harbourbank-deposit-stale");
}, 120_000);
