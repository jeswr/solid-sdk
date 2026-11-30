// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it } from "vitest";
import { controlsFixture, principal, required } from "./helpers/runtime-controls.js";

it.each([
  "relative-task",
  "task-0123abcd",
  "urn:task#first#second",
])("starts with a configured task ID that is not an IRI (%j)", async (taskId) => {
  const f = await controlsFixture();
  // Plain task ids (the daemon's task-<hex>) stay valid; a budget exception names a derived URN.
  await expect(f.make({ gates: { taskId } })).resolves.toBeDefined();
});

it("persists the step budget and gives another task a fresh budget", async () => {
  const f = await controlsFixture();
  const limits = { maxStepsPerTask: 2, maxActionsPerTaskWindow: 10 };
  const gates = { taskId: "urn:task:first-catalogue", sink: f.trace.sink("receiver") };
  let runtime = await f.make({ limits, gates });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  runtime = await f.make({ limits, gates });
  expect(await f.start(runtime)).toMatchObject({ reason: "budget-exceeded", outbound: [] });
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({
      check: "limits-approval",
      verdict: "fail",
      reason: "budget-exceeded",
    }),
  );
  runtime = await f.make({ limits, gates: { ...gates, taskId: "urn:task:second-catalogue" } });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
});

it("limits action rate in a sliding window independently of the step budget", async () => {
  const f = await controlsFixture();
  const limits = { maxActionsPerTaskWindow: 1, actionWindowMs: 1000, maxStepsPerTask: 10 };
  const runtime = await f.make({ limits, gates: { taskId: "urn:task:catalogue" } });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  f.advance(999);
  expect(await f.start(runtime)).toMatchObject({ reason: "budget-exceeded", outbound: [] });
  f.advance(1);
  expect((await f.start(runtime)).outbound).toHaveLength(1);
});

it("asks for approval only where the mandate allows it and resumes just the approved action", async () => {
  const f = await controlsFixture(true);
  const runtime = await f.make({
    limits: { maxStepsPerTask: 1 },
    gates: { taskId: "urn:task:catalogue", sink: f.trace.sink("receiver") },
  });
  expect((await f.start(runtime)).outbound).toHaveLength(1);
  const held = await f.start(runtime);
  expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({
      check: "limits-approval",
      verdict: "ask-principal",
      reason: "budget-exceeded",
    }),
  );
  const pending = required(held.pendingApproval);
  expect(pending).toBeDefined();
  const approval = await f.cast.approval(
    principal.name,
    pending.actionDigest,
    pending.intent.conversation,
  );
  expect((await runtime.submitApproval(approval)).outbound).toHaveLength(1);
  expect((await runtime.submitApproval(approval)).outbound).toHaveLength(0);
  expect((await f.start(runtime)).disposition).toBe("pending-approval");
});
