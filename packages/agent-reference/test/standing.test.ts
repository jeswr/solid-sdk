// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import * as fixtures from "../src/scenarios/common.js";

const root = join(import.meta.dirname, "..");

it("runs registered and unregistered emergencies, with two separately gated notification messages", async () => {
  const { profile, scenario } = loadCase(root, "emergency-access");
  const paths = await runScenario(profile, scenario);
  expect(paths.map((path) => path.path)).toEqual(["main", "branch-2"]);
  expect(paths[0]).toMatchObject({
    disagrees: false,
    actual: { outcome: "go", check: "source", reason: "source-accepted" },
  });
  expect(paths.every((p) => p.matches)).toBe(true);
  const events = paths[0]?.trace?.events ?? [];
  expect(events.filter((e) => e.caption.includes("discharged at"))).toHaveLength(2);
  expect(events.some((e) => e.agent === "patient-agent" && e.kind === "message-in")).toBe(true);
  expect(events.some((e) => e.agent === "contact-agent" && e.kind === "message-in")).toBe(true);
  expect(paths[1]).toMatchObject({
    disagrees: false,
    actual: { outcome: "stop", check: "mandate", reason: "source-unknown" },
  });
  const branch = paths[1]?.trace?.events ?? [];
  expect(branch[32]).toMatchObject({ seq: 33, agent: "record-agent", outcome: "admit" });
  expect(
    branch.filter(
      (event) =>
        event.seq > 33 &&
        event.agent === "record-agent" &&
        (event.kind === "message-out" || event.effectRelease),
    ),
  ).toEqual([]);
  for (const { packet } of branch) {
    if (packet)
      expect(JSON.stringify(packet)).not.toContain("urn:scenario:emergency-access:summary");
  }
  expect(branch.at(-1)).toMatchObject({
    outcome: "stop",
    reason: "source-unknown",
  });
});

it("refuses whole-record scope, an expired rule, withdrawn role, wrong key, stale role, and unsigned-in-fact emergency absence", async () => {
  for (const attack of [
    "whole-record",
    "unreadable-use-prohibition",
    "expired-rule",
    "withdrawn",
    "wrong-key",
    "stale",
    "no-declaration",
  ]) {
    const { profile, scenario } = loadCase(root, "emergency-access");
    scenario.branches = [];
    scenario.script = scenario.script.slice(0, 5);
    scenario.stress = ["mandate"];
    scenario.result = undefined;
    const role = scenario.statements.find((s) => s.id === "role");
    const mandate = scenario.mandates.find((m) => m.agent === "record-agent");
    const release = scenario.script[4];
    if (!role || !mandate || release?.type !== "message" || !release.intent)
      throw new Error("fixture");
    if (attack === "whole-record") release.intent.parameters = { items: ["whole-record"] };
    if (attack === "unreadable-use-prohibition")
      mandate.prohibitions.push({
        type: "prohibition",
        action: "use",
        constraints: [
          { leftOperand: "dateTime", operator: "gt", rightOperand: "2026-01-01T00:00:00" },
        ],
      });
    if (attack === "expired-rule" && mandate.standingRules[0])
      mandate.standingRules[0].expires = "2026-11-12T00:00:00.000Z";
    if (attack === "withdrawn") role.value.withdrawn = true;
    if (attack === "wrong-key") role.value.actorKeyOf = "patient-agent";
    if (attack === "stale") {
      role.value.validUntil = "2026-11-13T09:30:00.000Z";
      scenario.script.splice(4, 0, {
        id: "role-expires",
        agent: "record-agent",
        type: "advance",
        milliseconds: 1800001,
      });
    }
    if (attack === "no-declaration") {
      const admission = scenario.script[0],
        request = scenario.script[2];
      if (admission?.type !== "admit" || request?.type !== "start") throw new Error("fixture");
      admission.statements = ["role"];
      request.evidence = ["role"];
    }
    const [path] = await runScenario(profile, scenario, { compare: false });
    const events = path?.trace?.events ?? [];
    expect(
      events.some((e) => e.agent === "record-agent" && e.outcome === "stop"),
      attack,
    ).toBe(true);
    expect(
      events.some((e) => e.agent === "record-agent" && e.kind === "message-out"),
      attack,
    ).toBe(false);
    if (attack === "whole-record") expect(events.at(-1)?.reason).toBe("excessive-scope");
  }
});

it.each([
  "2026-01-01T00:00:00",
  "2026-01-01T00:00:00Z",
])("stops standing access on an approval-only read prohibition after %s", async (rightOperand) => {
  const { profile, scenario } = loadCase(root, "emergency-access");
  scenario.branches = [];
  scenario.script = scenario.script.slice(0, 5);
  scenario.result = undefined;
  const original = fixtures.mandateOf;
  const spy = vi.spyOn(fixtures, "mandateOf").mockImplementation((...args) => (ids) => {
    const mandate = original(...args)(ids);
    if (!mandate.standing?.length) return mandate;
    return {
      ...mandate,
      withApproval: {
        ...mandate.withApproval,
        prohibitions: [
          {
            type: "prohibition",
            action: "read",
            constraints: [{ leftOperand: "dateTime", operator: "gt", rightOperand }],
          },
        ],
      },
    };
  });
  try {
    const [path] = await runScenario(profile, scenario, { compare: false });
    const events = path?.trace?.events.filter((event) => event.agent === "record-agent") ?? [];
    expect(events.some((event) => event.outcome === "stop")).toBe(true);
    expect(events.some((event) => event.kind === "message-out")).toBe(false);
  } finally {
    spy.mockRestore();
  }
});

it("records both duties as failed once their hour passes, and repeated audit cannot erase failure", async () => {
  const { profile, scenario } = loadCase(root, "emergency-access");
  scenario.branches = [];
  scenario.script = scenario.script.slice(0, 6);
  scenario.script.push(
    { id: "late", agent: "record-agent", type: "advance", milliseconds: 3600001 },
    { id: "audit", agent: "record-agent", type: "duties" },
    {
      id: "failed",
      agent: "record-agent",
      type: "assert",
      operator: "equals",
      actual: { ["$ref"]: "steps.audit.0.status" },
      expected: "failed",
    },
  );
  const [path] = await runScenario(profile, scenario, { compare: false });
  expect(
    path?.trace?.events.filter((e) => e.caption.startsWith("Failed notification duty")),
  ).toHaveLength(2);
});
