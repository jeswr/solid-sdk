// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readdirSync, readFileSync } from "fs";
import { expect, it, vi } from "vitest";
import { readExpectedOutline } from "../../src/engine/outline.js";
import { outlineOf } from "../../src/trace/types.js";
import { controlsFixture, principal, required } from "../helpers/runtime-controls.js";

const root = new URL("../../", import.meta.url);

function readJson(name: string) {
  return JSON.parse(readFileSync(new URL(name, root), "utf8"));
}

function readFixture(kind: "profile" | "scenario", id: string) {
  const { "@context": context, ...fixture } = readJson(`${kind}s/${id}.json`);
  expect(fixture.schema).toBe(`agent-${kind}/0.2`);
  expect(context).toBe("https://w3id.org/jeswr/awp/context/scenario/v1");
  return { ...fixture, schema: `agent-${kind}/0.1` };
}

it.each([
  ["mortgage-core", "baseline"],
  ["mortgage-core", "authenticity-data-integrity"],
  ["mortgage-injected-fee", "baseline"],
  ["mortgage-out-of-limit", "baseline"],
  ["mortgage-over-ask", "baseline"],
  ["pay-an-invoice", "baseline"],
  ["shopping-agent", "baseline"],
])("matches every committed outline for %s (%s)", async (id, configuration) => {
  const scenario = readFixture("scenario", id);
  const profile = readFixture("profile", scenario.profile);
  // Import inside each case so a runner startup failure still reports every affected scenario.
  const { runScenario } = await import("../../src/engine/run.js");
  const paths = await runScenario(profile, scenario, {
    configuration: configuration === "baseline" ? undefined : configuration,
    // The browser bundle embeds no outline files; read the committed expectations here.
    expectedOutline: (scenario, path, selected) =>
      readExpectedOutline(scenario, path, selected, (file) =>
        readFileSync(new URL(file, root), "utf8"),
      ),
  });
  const names = paths.map((path) => {
    const stem = path.pathKind === "main" ? id : `${id}--${path.path}`;
    const name = `${stem}--${configuration}.json`;
    expect(path.blocked, name).toBeUndefined();
    const saved = readJson(`outlines/${name}`);
    expect(outlineOf(required(path.trace)), name).toEqual(
      Array.isArray(saved) ? saved : saved.entries,
    );
    return name;
  });
  const committed = readdirSync(new URL("outlines/", root)).filter(
    (name) => name.startsWith(`${id}--`) && name.endsWith(`--${configuration}.json`),
  );
  expect(names.sort()).toEqual(committed.sort());
});

it("propagates a platform signing failure from the comparator", async () => {
  const scenario = readFixture("scenario", "pay-an-invoice");
  const profile = readFixture("profile", scenario.profile);
  const { runScenario } = await import("../../src/engine/run.js");
  const crypto = await import("../../src/platform/browser-crypto.js");
  const error = new TypeError("injected platform signing failure");
  const sign = vi.spyOn(crypto, "sign").mockImplementation(() => {
    throw error;
  });
  try {
    const failure = await runScenario(profile, scenario).then(
      () => undefined,
      (cause: unknown) => cause,
    );
    expect(failure).toBe(error);
  } finally {
    sign.mockRestore();
  }
});

it("honours a signed stop across restart and resumes only on a newer principal instruction", async () => {
  const f = await controlsFixture();
  let runtime = await f.make();
  expect(await runtime.stop(await f.instruction("stop", 1, f.peer.ownerKey))).toMatchObject({
    disposition: "rejected",
  });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  const stop = await f.instruction("stop", 1);
  expect(await runtime.stop(stop)).toMatchObject({ disposition: "local" });
  runtime = await f.make();
  expect(await f.start(runtime)).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
  expect(await runtime.resume(stop)).toMatchObject({ disposition: "rejected" });
  expect(await runtime.resume(await f.instruction("resume", 2))).toMatchObject({
    disposition: "local",
  });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  expect(await runtime.stop(stop)).toMatchObject({ disposition: "rejected" });
});

it("persists the task step budget and keeps distinct task budgets", async () => {
  const f = await controlsFixture();
  const limits = { maxStepsPerTask: 1, maxActionsPerTaskWindow: 10 };
  const gates = { taskId: "urn:task:first-catalogue", sink: f.trace.sink("receiver") };
  const runtime = await f.make({ limits, gates });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  const restored = await f.make({ limits, gates });
  expect(await f.start(restored)).toMatchObject({ reason: "budget-exceeded", outbound: [] });
  const next = await f.make({ limits, gates: { ...gates, taskId: "urn:task:second-catalogue" } });
  expect((await f.start(next)).outbound).toHaveLength(1);
});

it("limits action rate and releases only the action approved over budget", async () => {
  const f = await controlsFixture(true);
  const runtime = await f.make({
    limits: { maxStepsPerTask: 10, maxActionsPerTaskWindow: 1, actionWindowMs: 1000 },
    gates: { taskId: "urn:task:catalogue", sink: f.trace.sink("receiver") },
  });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  f.advance(999);
  const held = await f.start(runtime);
  expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
  const pending = required(held.pendingApproval);
  const approval = await f.cast.approval(
    principal.name,
    pending.actionDigest,
    pending.intent.conversation,
  );
  expect((await runtime.submitApproval(approval)).outbound).toHaveLength(1);
  expect((await runtime.submitApproval(approval)).outbound).toHaveLength(0);
  f.advance(1000);
  expect((await f.start(runtime)).outbound).toHaveLength(1);
});
