// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-b)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { scenarioSchema } from "../src/engine/schema.js";
import { type OutlineEntry, outlineOf } from "../src/trace/types.js";
import { requireLoopback } from "./helpers/direct-http-loopback.js";

const root = join(import.meta.dirname, "..");
const configuration = "transport-direct-http-live";

async function mortgage(directHttpListen = false) {
  const { profile, scenario } = loadCase(root, "mortgage-core");
  const [result] = await runScenario(profile, scenario, {
    configuration,
    directHttpListen,
    testOnly: directHttpListen,
  });
  if (!result?.trace) throw new Error(result?.blocked ?? "Missing mortgage-core trace");
  const baseline: { entries: OutlineEntry[] } | OutlineEntry[] = JSON.parse(
    readFileSync(join(root, "outlines/mortgage-core--baseline.json"), "utf8"),
  );
  const message = (event: OutlineEntry) =>
    event.kind === "message-in" || event.kind === "message-out";
  const expected = Array.isArray(baseline) ? baseline : baseline.entries;
  // The outline keeps the message event's position and fields but omits carriage metadata.
  expect(outlineOf(result.trace)).toEqual(expected);
  expect(result.trace.configuration.layers.transport).toBe("direct-http");
  const exchanged = result.trace.events.filter(message);
  expect(exchanged.length).toBeGreaterThan(0);
  for (const event of exchanged) {
    expect(event.packet?.carriage).toEqual({
      suite: "direct-http",
      summary: expect.stringMatching(/POST \/awp\/exchange .*202.*untrusted/i),
    });
  }
}

it("keeps the published mortgage-core outline through two separate HTTP handlers", async () => {
  await mortgage();
});

it("keeps the mortgage-core outline over real loopback sockets", async (context) => {
  await requireLoopback(context);
  await mortgage(true);
});

it("carries an injected reply's redelivery through the scenario runner", async () => {
  const { profile, scenario } = loadCase(root, "mortgage-reply-correlation");
  const branch = scenario.branches.find(({ id }) => id === "reply-to-another-request");
  const index = scenario.script.findIndex(({ id }) => id === "description-returned");
  const receive = scenario.script[index];
  if (!branch || receive?.type !== "receive") throw new Error("Missing reply fixture");
  scenario.inject = scenarioSchema.parse({ ...scenario, ...branch.change }).inject;
  scenario.branches = [];
  scenario.script = scenario.script.slice(0, index + 1);
  scenario.script.push({ ...receive, id: "repeat-description", redeliver: receive.id });
  scenario.stopAfter = "repeat-description";
  const [result] = await runScenario(profile, scenario, {
    configuration,
    compare: false,
    linked: false,
  });
  expect(result?.trace?.events.some(({ reason }) => reason === "wrong-audience")).toBe(true);
});
