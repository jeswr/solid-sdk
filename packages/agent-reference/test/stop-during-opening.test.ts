// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it } from "vitest";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { controlsFixture, operation, pausePoint, sender } from "./helpers/runtime-controls.js";

it.each([
  true,
  false,
])("records a principal stop during an opening (discover=%s)", async (discover) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const stop = await f.instruction("stop", 1);
  const start = f.ledger.entries().length;
  const stopping = runtime.stop(stop);
  const result = await runtime.startInvocation({
    peer: sender,
    operation,
    input: {},
    basis: { kind: "public" },
    models: [],
    configuration: CONFIG_ED25519,
    discover,
  });
  await stopping;
  const rows = f.ledger
    .entries()
    .slice(start)
    .map(({ record }) => record);
  expect(rows.map(({ type, check }) => check ?? type)).toEqual([
    "verification",
    "principal-instruction",
    "mandate",
    "recipient",
    "disclosure",
    "data-terms",
    "limits-approval",
    "gate-decision",
    "action-stopped",
    discover ? "message-held" : "authorisation-decision",
    "closed-locally",
  ]);
  expect(rows[7]).toMatchObject({
    outcome: "stop",
    reason: "stopped-by-principal",
    rule: "CORE-OUT-10",
  });
  if (!discover) expect(rows[9]).toMatchObject({ outcome: "deny" });
  expect(result).toMatchObject({
    reason: "stopped-by-principal",
    conversation: expect.any(String),
    outbound: [],
  });
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});
it("records the action checks again when a stop arrives during a record wait", async () => {
  const f = await controlsFixture();
  const instruction = await f.instruction("stop", 1);
  const pause = pausePoint();
  let writes = 0;
  const runtime = await f.make({
    gates: {
      recordMirror: {
        maxWaitMs: 60_000,
        flush: async () => ++writes !== 1,
        recover: pause.here,
      },
    },
  });
  const opening = f.start(runtime);
  const stop = await pause.during(() => runtime.stop(instruction));
  const result = await opening;
  await stop();
  expect(result).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(
    rows
      .filter(({ type }) => type === "gate-check")
      .slice(-5)
      .map(({ check }) => check),
  ).toEqual(["mandate", "recipient", "disclosure", "data-terms", "limits-approval"]);
  expect(rows.filter(({ type }) => type === "authorisation-decision").at(-1)).toMatchObject({
    outcome: "deny",
  });
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).not.toContainEqual(
    expect.objectContaining({ problem: "subject-placeholder" }),
  );
});
