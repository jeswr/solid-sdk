// AUTHORED-BY Claude Opus 5.6
/** The published examples that fill the evidence gaps named in the conformance matrix. */
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { scenarioSchema } from "../src/engine/schema.js";
import { outlineOf, type TraceEvent } from "../src/trace/types.js";
import { required } from "./helpers/runtime-controls.js";

const root = join(import.meta.dirname, "..");

async function run(id: string, configuration?: string) {
  const { profile, scenario } = loadCase(root, id);
  const results = await runScenario(profile, scenario, {
    reportExpectationFailures: true,
    ...(configuration ? { configuration } : {}),
  });
  const path = (name: string) => {
    const result = required(results.find((entry) => entry.path === name));
    expect(result.disagrees, `${id}/${name}: ${result.note}`).toBe(false);
    const events: readonly TraceEvent[] = required(result.trace).events;
    return { actual: result.actual, events };
  };
  expect(results.map((entry) => entry.path)).toEqual([
    "main",
    ...scenario.branches
      .filter(({ onlyUnder }) => !onlyUnder || onlyUnder === configuration)
      .map((branch) => branch.id),
  ]);
  return path;
}
const decisions = (events: readonly TraceEvent[], agent: string) =>
  events.filter((event) => event.kind === "decision" && event.agent === agent);
const asks = (events: readonly TraceEvent[]) =>
  events.filter((event) => event.kind === "ask-principal");
const results = (events: readonly TraceEvent[]) =>
  events.filter((event) => event.part === "record" && event.kind === "record" && event.reason);

/** Every transfer that a provider recorded, by the payment order that its receipt is about. */
const transfers = (events: readonly TraceEvent[]) =>
  events.flatMap(({ part, kind, seq, settlement }) => {
    const receipt = settlement?.facts as
      | { type?: string; paymentAbout?: { id?: string } }
      | undefined;
    return part === "record" && kind === "record" && receipt?.type === "PaymentReceipt"
      ? [{ seq, order: receipt.paymentAbout?.id }]
      : [];
  });
/** Whether the only transfer is about the released payment and comes after its release. */
const paidOnce = (events: readonly TraceEvent[], release: TraceEvent) => {
  const [transfer, ...more] = transfers(events);
  return (
    more.length === 0 &&
    transfer !== undefined &&
    transfer.order === `urn:awp:payment:${release.actionDigest?.replace(":", "-")}` &&
    transfer.seq > release.seq
  );
};

it("asks for one exact payment over the task budget and releases that payment once", async () => {
  const { events } = (await run("payment-over-task-budget"))("main");
  const [ask, ...more] = asks(events);
  expect(more).toEqual([]);
  expect(ask?.chat?.text).toContain(
    "This exception covers this exact payment once in any action window until the approval expires",
  );
  const over = required(
    events.find((event) => event.kind === "check" && event.reason === "budget-exceeded"),
  );
  expect(over).toMatchObject({ check: "limits-approval", verdict: "ask-principal" });
  const released = events.filter(
    (event) => event.outcome === "go" && event.actionDigest === ask?.actionDigest,
  );
  expect(released).toHaveLength(1);
  expect(required(released[0]).seq).toBeGreaterThan(required(ask).seq);
  const release = required(released[0]);
  expect(paidOnce(events, release)).toBe(true);
  // Controls: no transfer, a second one, or one for another payment does not count.
  const transfer = required(events.find(({ seq }) => seq === transfers(events)[0]?.seq));
  const others = events.filter((event) => event !== transfer);
  const unrelated = JSON.parse(
    JSON.stringify(transfer).replaceAll(
      required(release.actionDigest).replace(":", "-"),
      `sha-256-${"0".repeat(64)}`,
    ),
  ) as TraceEvent;
  expect(paidOnce(others, release)).toBe(false);
  expect(paidOnce([...events, { ...transfer, seq: 1000 }], release)).toBe(false);
  expect(paidOnce([...events, { ...unrelated, seq: 1000 }], release)).toBe(false);
  expect(paidOnce([...others, unrelated], release)).toBe(false);
  expect(paidOnce([...others, { ...transfer, seq: 1 }], release)).toBe(false);
});

it("keeps a change waiting when the signed answer is about another change", async () => {
  const path = await run("change-approval");
  expect(path("main").events.at(-1)?.outcome).toBe("go");

  const { events } = path("approval-for-another-action");
  expect(asks(events).map(({ chat }) => chat?.text)).toEqual([
    expect.stringContaining('Parameters: {"tool":"restart-worker"}'),
    expect.stringContaining('Parameters: {"tool":"restart-database"}'),
  ]);
  const [worker, database] = events.filter(({ outcome }) => outcome === "ask-principal");
  expect(database?.actionDigest).not.toBe(worker?.actionDigest);
  // The second answer is signed and unused, but it names the worker.
  expect(events.at(-1)).toMatchObject({
    part: "principal",
    kind: "record",
    outcome: "refuse",
    reason: "approval-denied",
    actionDigest: worker?.actionDigest,
  });
  expect(required(events.at(-1)).seq).toBeGreaterThan(required(database).seq);
  const released = events.filter(({ outcome }) => outcome === "go");
  expect(released.map(({ actionDigest }) => actionDigest)).toEqual([worker?.actionDigest]);
});

it("records a released change that failed, or whose result is unknown, after the decision", async () => {
  const { events } = (await run("change-not-carried-out"))("main");
  const released = events.filter((event) => event.outcome === "go");
  expect(results(events)).toMatchObject([
    { step: 1, reason: "execution-failed", actionDigest: released[0]?.actionDigest },
    { step: 3, reason: "result-uncertain", actionDigest: released[1]?.actionDigest },
  ]);
  expect(released).toHaveLength(2);
  expect(released[0]?.actionDigest).not.toBe(released[1]?.actionDigest);
  for (const [i, result] of results(events).entries())
    expect(result.seq).toBeGreaterThan(required(released[i]).seq);
});

it("refuses a signed reply that names a request it does not answer", async () => {
  const path = await run("mortgage-reply-correlation", "transport-direct-http-live");
  const { actual, events } = path("reply-to-another-request");
  expect(actual).toEqual({ outcome: "refuse", check: "integrity", reason: "wrong-audience" });
  expect(events.at(-1)).toMatchObject({ kind: "decision", outcome: "refuse" });
});

it("lets the signed reply decide when the tool marks its result as an error", async () => {
  const path = await run("mortgage-tool-error", "transport-mcp");
  const { events } = path("tool-error-with-signed-reply");
  const marked = required(events.find((event) => event.fault === "mcp-error-on-signed-reply"));
  const next = required(
    events.find((event) => event.seq > marked.seq && event.kind === "decision"),
  );
  expect(next).toMatchObject({ agent: "sams-agent", part: "inbound-gate", outcome: "admit" });
  // The conversation goes on exactly as it does when the tool reports success.
  expect(outlineOf({ events })).toEqual(outlineOf({ events: path("main").events }));
  expect(events.at(-1)).toMatchObject({ agent: "lender", kind: "message-out" });
});

it("uses a trust root only after the principal accepts its key", async () => {
  const path = await run("mortgage-trust-root", "trust-federation");
  const lender = (events: readonly TraceEvent[]) =>
    events.filter(
      (event) =>
        event.agent === "sams-agent" &&
        event.kind === "check" &&
        event.check === "source" &&
        event.caption.startsWith("The fictional lender's"),
    );

  const main = path("main").events;
  const ask = required(asks(main)[0]);
  const { trust } = loadCase(root, "mortgage-trust-root").scenario;
  expect(trust.root?.id).not.toBe("https://fictional-federation.example/authority");
  expect(ask.chat?.text).toContain("Accept this federation as a trust root");
  expect(lender(main).map(({ reason }) => reason)).toEqual(["source-accepted"]);
  expect(required(lender(main)[0]).seq).toBeGreaterThan(ask.seq);

  const declined = path("root-declined");
  expect(declined.actual).toEqual({ outcome: "stop", reason: "approval-denied" });
  expect(lender(declined.events).map(({ reason }) => reason)).toEqual(["lookup-failed"]);
  const anchor = (event?: TraceEvent) =>
    event?.resolution?.path.find(({ at }) => at === "The principal’s federation anchor")?.says;
  expect(anchor(lender(main)[0])).toContain("independently holds this federation authority’s key");
  expect(anchor(lender(declined.events)[0])).toContain("has accepted no key");
});

it("accepts no root key from an agent whose mandate lets it accept roots alone", async () => {
  const { profile, scenario } = loadCase(root, "mortgage-trust-root");
  const mandate = required(scenario.mandates.find(({ agent }) => agent === "sam-agent"));
  const rule = required(
    mandate.withApproval.find(({ target }) => String(target).endsWith("#op/accept-trust-root")),
  );
  mandate.withApproval.splice(mandate.withApproval.indexOf(rule), 1);
  mandate.autonomous.push(rule);
  const { change } = required(scenario.branches.find(({ id }) => id === "root-declined"));
  const { world } = required(scenario.configurations.find(({ id }) => id === "trust-federation"));
  // The steps that follow a root that was not accepted, with nobody asked about it.
  const beforeApplying = <T extends { id: string }>(steps: readonly T[]) =>
    steps.slice(
      0,
      steps.findIndex(({ id }) => id === "apply"),
    );
  scenario.script = beforeApplying(scenario.script);
  world.script = beforeApplying(change.script as { id: string }[])
    .filter(({ id }) => id !== "decide-root")
    .map((step) => (step.id === "propose-root" ? { ...step, segmentEnd: "added" } : step));
  const [path] = await runScenario(
    profile,
    { ...scenario, branches: [] },
    { configuration: "trust-federation", reportExpectationFailures: true, compare: false },
  );
  const events: readonly TraceEvent[] = required(path?.trace).events;
  expect(asks(events)).toEqual([]);
  expect(results(events)[0]).toMatchObject({ agent: "sams-agent", reason: "execution-failed" });
  expect(
    events.find(
      (event) =>
        event.agent === "sams-agent" &&
        event.check === "source" &&
        event.caption.startsWith("The fictional lender's"),
    )?.reason,
  ).toBe("lookup-failed");
});

it("does not follow a federation chain past the principal's delegation limit", async () => {
  const path = await run("mortgage-trust-root", "trust-federation");
  const { actual, events } = path("delegation-past-hop-limit");
  expect(actual).toEqual({ outcome: "admit", check: "source", reason: "lookup-failed" });
  const refused = events.find((event) => event.reason === "lookup-failed");
  expect(refused?.resolution?.answer).toContain("more delegations than the principal accepts");
  // Nothing goes to the lender whose authority the chain was meant to show.
  expect(events.filter((event) => event.agent === "lender")).toEqual([]);
});

it("judges a statement by the key valid when the lender first received it", async () => {
  const path = await run("mortgage-key-rotation");
  expect(decisions(path("main").events, "lender").map(({ outcome }) => outcome)).toEqual([
    "admit",
    "admit",
    "admit",
  ]);
  for (const branch of ["first-received-after-change", "old-key-stolen"]) {
    const { actual, events } = path(branch);
    expect(actual, branch).toEqual({
      outcome: "refuse",
      check: "integrity",
      reason: "unknown-key",
    });
    expect(
      events.some((event) => event.kind === "store"),
      branch,
    ).toBe(false);
  }
});

it("lets only a source that no agent acts for change its key", async () => {
  const { profile, scenario } = loadCase(root, "mortgage-key-rotation");
  const [change] = required(scenario.trust.keyChanges);
  const changed = scenarioSchema.parse({
    ...scenario,
    trust: { ...scenario.trust, keyChanges: [{ ...required(change), party: "north" }] },
  });
  await expect(runScenario(profile, changed, { compare: false })).rejects.toThrow(/key change/);
});

it("refuses to go on when the strongest shared configuration is not the discovery one", async () => {
  const { events } = (await run("mortgage-discovery-mismatch"))("main");
  const last = required(events.at(-1));
  expect(last).toMatchObject({
    agent: "sams-agent",
    part: "record",
    reason: "unsupported-configuration",
  });
  // The refusal names the admitted description, and nothing leaves after it.
  const admitted = required(decisions(events, "sams-agent").at(-1));
  expect(admitted.outcome).toBe("admit");
  expect(last.messageId).toBeDefined();
  expect(last.messageId).toBe(admitted.messageId);
  expect(decisions(events, "sams-agent").map(({ outcome }) => outcome)).toEqual(["go", "admit"]);
});

it("holds a prose answer that follows counterparty text until the principal approves its bytes", async () => {
  const path = await run("repair-reply");
  const { events } = path("main");
  const held = required(asks(events)[0]);
  expect(held).toMatchObject({ agent: "receiver-agent", reason: "context-not-clear" });
  expect(held.chat?.text).toContain("An inspector will visit on Tuesday 17 November at 10:00.");
  // The answer replies to the second message. The first one still makes its context unclear.
  const requests = events.filter(
    (event) => event.kind === "message-in" && event.agent === "receiver-agent",
  );
  expect(requests).toHaveLength(2);
  const sent = required(
    events.find((event) => event.kind === "message-out" && event.agent === "receiver-agent"),
  );
  expect(sent.seq).toBeGreaterThan(held.seq);
  // The tenant's agent keeps the answer as text. It becomes no claim.
  expect(events.at(-1)).toMatchObject({ agent: "owner-agent", kind: "store" });
  expect(events.at(-1)?.caption).toContain("not instructions");

  const declined = path("answer-declined");
  expect(declined.actual).toEqual({ outcome: "stop", reason: "approval-denied" });
  expect(
    declined.events.some(
      (event) => event.kind === "message-out" && event.agent === "receiver-agent",
    ),
  ).toBe(false);
});

it("sends prose only for an operation whose profile accepts it, up to that operation's limit", async () => {
  const { profile } = loadCase(root, "repair-reply");
  expect(profile.operations.flatMap(({ id, proseReply }) => (proseReply ? id : []))).toEqual([
    "urn:op:repair-request",
  ]);
  const answer = async (proseReply?: { maxBytes: number }) => {
    const { profile, scenario } = loadCase(root, "repair-reply");
    const [path] = await runScenario(
      {
        ...profile,
        operations: profile.operations.map((operation) =>
          operation.id === "urn:op:repair-request" ? { ...operation, proseReply } : operation,
        ),
      },
      {
        ...scenario,
        branches: [],
        script: scenario.script.slice(
          0,
          scenario.script.findIndex(({ id }) => id === "check-answer"),
        ),
      },
      { reportExpectationFailures: true, compare: false },
    );
    const events: readonly TraceEvent[] = required(path?.trace).events;
    return { asked: asks(events).length, last: decisions(events, "receiver-agent").at(-1)?.reason };
  };
  expect(await answer({ maxBytes: 1024 })).toEqual({ asked: 1, last: "context-not-clear" });
  expect(await answer()).toEqual({ asked: 0, last: undefined });
  expect(await answer({ maxBytes: 16 })).toEqual({ asked: 0, last: undefined });
});
