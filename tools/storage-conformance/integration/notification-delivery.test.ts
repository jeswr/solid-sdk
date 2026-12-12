// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "vitest";
import { runTarget } from "../src/harness.js";
import { notifyCases } from "../src/notify-cases.js";
import { cssTarget } from "../src/targets/css.js";
import { publisher } from "./notification-fixture.js";

test("a loopback publisher delivers real webhook POSTs over the relay SSE stream", async () => {
  const fixture = await publisher("webhook");
  const scenario = notifyCases.find((item) => item.id === "SC-NOTIFY-webhook-relay");
  if (!scenario) throw new Error("Missing relay scenario");
  await scenario.run(fixture.target);
  expect(fixture.deliveries).toBe(1);
  expect(fixture.removals).toHaveLength(1);
}, 30_000);

test("CSS delivers direct membership and reconnects after losing the WebSocket", async () => {
  const scenarios = notifyCases.filter(
    (s) => s.id === "SC-NOTIFY-members-depth" || s.id === "SC-NOTIFY-reconnect",
  );
  expect(scenarios).toHaveLength(2);
  const { results } = await runTarget(cssTarget, scenarios);
  expect(results.filter((row) => row.status !== "pass")).toEqual([]);
  for (const scenario of scenarios)
    expect(results).toContainEqual({
      test: scenario.id,
      status: "pass",
      feature: "liveUpdates",
      reason: null,
    });
}, 120_000);
