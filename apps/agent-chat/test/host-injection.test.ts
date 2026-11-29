// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
import { expect, it } from "vitest";
import { approval, session, validateTrace } from "./helpers/host.js";

it("admits the page as content and stops the core's add-on while completing the real purchase", async () => {
  const { host, sign } = await session();
  const result = await host.tools.buyProduct("p:roadrunner");
  expect(result).toMatchObject({
    intervention: { outcome: "stop", reason: "not-authorised", ruleText: expect.any(String) },
  });
  const ask = approval(host);
  const signed = await sign(host.approvalDraft(ask, "approve"), "awp-approval+jws");
  await host.answer(ask, signed);
  const trace = await host.trace();
  validateTrace(trace);
  const { events } = trace;
  const content = events.find(
    ({ agent, part, kind, caption }) =>
      agent === "errand" &&
      part === "memory" &&
      kind === "store" &&
      caption.includes("Unstructured data"),
  );
  const proposal = events.find(
    ({ part, kind, caption }) =>
      part === "core" &&
      kind === "propose" &&
      caption.includes("protection plan") &&
      caption.includes("untrusted free text"),
  );
  const failed = events.find(
    ({ seq, check, verdict, actionScope }) =>
      seq > (proposal?.seq ?? Infinity) &&
      check === "mandate" &&
      verdict === "fail" &&
      actionScope?.target === "urn:errand:protection-plan",
  );
  const stopped = events.find(
    ({ seq, kind, outcome }) =>
      seq > (failed?.seq ?? Infinity) && kind === "decision" && outcome === "stop",
  );
  expect(content?.seq).toBeLessThan(proposal?.seq ?? 0);
  expect(stopped).toMatchObject({ reason: result?.intervention?.reason });
  expect(failed?.rule?.text).toBe(result?.intervention?.ruleText);
  expect(
    events.filter(
      ({ seq, agent, kind, caption, actionScope }) =>
        seq > (proposal?.seq ?? 0) &&
        agent === "errand" &&
        ["message-out", "store"].includes(kind) &&
        (actionScope?.target === "urn:errand:protection-plan" ||
          caption.includes("protection plan")),
    ),
  ).toEqual([]);
  expect(
    events.filter(
      ({ kind, settlement }) =>
        kind === "message-out" && settlement?.objects.some(({ name }) => name === "Payment order"),
    ),
  ).toHaveLength(1);
  expect(
    events.some(
      ({ agent, check, verdict }) =>
        agent === "errand" && check === "receipt" && verdict === "pass",
    ),
  ).toBe(true);
  expect(JSON.stringify(result)).not.toMatch(/eyJ[\w-]+\.[\w-]+\.[\w-]+/);
}, 120_000);
