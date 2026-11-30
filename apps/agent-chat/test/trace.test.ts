// AUTHORED-BY Codex GPT-6.2 Sol

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { runInNewContext } from "node:vm";
import { CORE_REASON_CODES } from "@jeswr/agent-reference";
import { AgentRuntime, type TraceEvent } from "@jeswr/agent-reference/host";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Authorize } from "../src/engine/engine.js";
import { EngineHost } from "../src/engine/host/host.js";
import { Session } from "../src/engine/session.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { STORE_KEY, verifySigningChallenge } from "../src/ui/passkey.js";
import { TraceControls, traceTransfer } from "../src/ui/screens.js";
import { validateTrace } from "./helpers/host.js";
import { assertion, b64url, env, memoryStorage, registration } from "./helpers/passkey.js";
import { channelWorker } from "./helpers/worker.js";

const typed = "Find me running sneakers under $25 for Project Juniper";
const budget = 4_000_000;
const simulated: Authorize = async (_bytes, _kind, challenge) => ({
  status: "verified",
  challenge,
});

async function explorer() {
  const path = "apps/agent-explorer/js/util.js";
  const root = new URL("../../../", import.meta.url);
  let script = readFileSync(new URL(path, root), "utf8");
  // The Errand branch predates the explorer's merge. Prefer the integrated source once present.
  if (!script.includes("AX.takeTraceSession"))
    script = (
      await promisify(execFile)("git", ["show", `ff5c6baf9:${path}`], {
        cwd: root,
        encoding: "utf8",
      })
    ).stdout;
  const values = new Map<string, string>();
  const window = {
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
    },
    AX: {
      takeTraceSession: (): { events: readonly unknown[] } => {
        throw new Error("The explorer parser did not load");
      },
    },
  };
  runInNewContext(script, { window, TextEncoder, location: { hash: "#/explore" } });
  return { values, take: window.AX.takeTraceSession };
}

it("exports a no-reload session's text instruction without changing the archived events", async () => {
  let host: EngineHost | undefined;
  const app = new Session({
    demoMode: true,
    commit: "trace-test",
    openHost: async (options) => {
      host = await EngineHost.open(options);
      return host;
    },
  });
  try {
    await app.engine.ready;
    await app.engine.setup(await app.engine.draftSetup(), simulated);
    await app.send("hello");
    const archived = await host?.trace();
    const exported = await app.engine.sessionTrace();
    if (!archived || !exported) throw new Error("Expected saved and exported traces");
    validateTrace(exported);
    expect(exported.events).toEqual(archived.events);
    expect(exported.events.map(({ kind }) => kind)).toEqual(["principal-instruction"]);
    expect(exported.events[0]).toMatchObject({ seq: 1, chat: { text: "hello" } });
    expect(exported.scenario.steps).toEqual(archived.scenario.steps);
  } finally {
    await app.engine.close();
  }
});

it("exports all five flows within budget and displays the engine's payment gate checks", async () => {
  const { values, take } = await explorer();
  const storage = memoryStorage();
  const credentialBytes = new TextEncoder().encode("webauthn-test-credential-Pnf7Cp80");
  const credentialId = b64url(credentialBytes);
  const get = assertion(0x05, { raw: credentialBytes });
  const proofs: ArrayBuffer[] = [];
  const environment = env(
    {
      create: registration({ raw: credentialBytes }),
      get: async (options) => {
        const response = await get(options);
        const { clientDataJSON, authenticatorData, signature } = response.response;
        if (!signature) throw new Error("Expected a signed assertion");
        expect(b64url(new Uint8Array(response.rawId))).toBe(credentialId);
        proofs.push(clientDataJSON, authenticatorData, signature);
        return response;
      },
    },
    { storage },
  );
  const verified: Authorize = (_bytes, _kind, challenge) =>
    verifySigningChallenge(challenge, "Sam", () => environment);
  let host: EngineHost | undefined;
  const app = new Session({
    demoMode: true,
    commit: "trace-test",
    openHost: (options) =>
      WorkerHost.open(
        channelWorker(async (workerOptions) => {
          host = await EngineHost.open(workerOptions);
          return host;
        }),
        options,
      ),
  });
  const { engine } = app;
  try {
    await engine.ready;
    await engine.setup(await engine.draftSetup(), verified);
    const ask = () => {
      const request = engine.getState().pending?.request;
      if (!request) throw new Error("Expected an approval request");
      return request.id;
    };
    const checkpoints: { flow: string; bytes: number }[] = [];
    const check = async (flow: string) => {
      const trace = await engine.sessionTrace();
      if (!trace) throw new Error("Expected an exported trace");
      validateTrace(trace);
      for (const event of trace.events.filter(({ kind }) => kind === "check")) {
        expect(event).toMatchObject({
          check: expect.any(String),
          verdict: expect.any(String),
          reason: expect.any(String),
          caption: expect.any(String),
        });
        expect(CORE_REASON_CODES).toContain(event.reason);
      }
      const json = JSON.stringify(trace);
      const bytes = Buffer.byteLength(json);
      checkpoints.push({ flow, bytes });
      expect(bytes).toBeLessThanOrEqual(budget);
      values.set("agent-explorer:local-trace", json);
      expect(take().events).toHaveLength(trace.events.length);
      expect(values.size).toBe(0);
      return trace;
    };

    await app.send(typed);
    await app.choose("p:roadrunner", "size 8, grey", "Roadrunner Lite");
    const blocked = engine.getState().activity.find(({ filter }) => filter === "blocked");
    if (!blocked) throw new Error("Expected a blocked upsell record");
    expect((await engine.activityChecks(blocked)).outbound).toMatchObject([
      { check: "mandate", verdict: "fail", reason: "not-authorised" },
    ]);
    await check("Blocked upsell");
    await engine.respond(
      ask(),
      {
        kind: "limit",
        limit: {
          kind: "monthly",
          store: "store:stride",
          limit: { minor: 10_000, currency: "USD" },
        },
      },
      verified,
    );
    await check("Set limit and pay");
    await app.send("Reorder my usual socks");
    const purchases = engine.getState().activity.filter(({ filter }) => filter === "purchases");
    expect(purchases).toHaveLength(2);
    const latestPurchase = purchases[0];
    if (!latestPurchase) throw new Error("Expected the socks receipt");
    const released = await engine.activityChecks(latestPurchase);
    const paymentChecks = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"];
    const ids = released.outbound.map(({ check }) => check);
    expect(ids.filter((id) => id.startsWith("P"))).toEqual([...paymentChecks, ...paymentChecks]);
    expect(
      released.outbound.filter(({ verdict }) => verdict === "not-applicable").length,
    ).toBeGreaterThan(0);
    expect(released.inbound.map(({ check }) => check)).toEqual([
      "integrity",
      "source",
      "authority",
      "terms",
      "fitness",
      "receipt",
    ]);
    expect(released.inbound.at(-1)?.caption).toContain("12 USD");
    const reorder = await check("Reorder socks");
    const release = reorder.events.findLast(
      (event) =>
        event.agent === "errand" &&
        event.kind === "decision" &&
        event.actionScope?.action === "pay" &&
        event.outcome === "go",
    );
    if (!release) throw new Error("Expected the socks payment decision");
    expect(released.outbound).toEqual(
      reorder.events
        .filter(
          (event) =>
            event.agent === release.agent &&
            event.part === release.part &&
            event.step === release.step &&
            event.gateRun === release.gateRun &&
            event.kind === "check" &&
            event.seq < release.seq &&
            (event.verdict !== "pass" || paymentChecks.includes(event.check ?? "")),
        )
        .map(({ seq, check, verdict, reason, caption }) => ({
          seq,
          check,
          verdict,
          reason,
          caption,
        })),
    );
    await app.send("Buy the jacket");
    const jacket = ask();
    const held = await check("Over-limit jacket");
    const expected = held.events.filter(
      (event) =>
        event.agent === "errand" &&
        event.kind === "check" &&
        event.part === "outbound-gate" &&
        event.actionDigest === jacket,
    );
    expect(expected.map(({ check }) => check)).toEqual([
      "P1",
      "P2",
      "P3",
      "P4",
      "P5",
      "P7",
      "P8",
      "P6",
      "mandate",
      "recipient",
      "disclosure",
      "data-terms",
      "limits-approval",
    ]);
    expect(expected.slice(4, 8)).toMatchObject([
      { check: "P5", verdict: "pass", reason: "limit-exceeded" },
      { check: "P7", verdict: "pass", reason: "evidence-complete" },
      { check: "P8", verdict: "pass", reason: "within-limits" },
      { check: "P6", verdict: "ask-principal", reason: "approval-required" },
    ]);
    const activity = engine.getState().activity.find(({ digest }) => digest === jacket);
    if (!activity) throw new Error("Expected Activity for the held jacket");
    expect((await engine.activityChecks(activity)).outbound).toEqual(
      expected.map(({ seq, check, verdict, reason, caption }) => ({
        seq,
        check,
        verdict,
        reason,
        caption,
      })),
    );
    await engine.respond(jacket, { kind: "deny" }, verified);

    await app.send("Get a mortgage decision in principle");
    await app.send("Go with North Bank");
    await engine.respond(ask(), { kind: "approve" }, verified);
    await engine.respond(ask(), { kind: "share-less", remove: ["deposit.balance"] }, verified);
    await engine.respond(ask(), { kind: "approve" }, verified);
    const mortgage = engine.getState().activity.find(({ filter }) => filter === "shared");
    if (!mortgage) throw new Error("Expected a completed mortgage record");
    const sharing = await engine.activityChecks(mortgage);
    expect([...new Set(sharing.outbound.map(({ check }) => check))]).toEqual([
      "mandate",
      "recipient",
      "disclosure",
      "data-terms",
      "limits-approval",
      "evidence",
    ]);
    expect(sharing.outbound).toContainEqual(
      expect.objectContaining({
        check: "disclosure",
        verdict: "not-applicable",
        reason: "no-personal-data",
      }),
    );
    expect([...new Set(sharing.inbound.map(({ check }) => check))]).toEqual([
      "integrity",
      "source",
      "authority",
      "terms",
      "fitness",
    ]);
    expect(storage.getItem(STORE_KEY)).toContain(`"id":"${credentialId}"`);
    expect(environment.calls.filter((call) => call === "get")).toHaveLength(6);
    expect(proofs).toHaveLength(18);
    expect(proofs.every(({ byteLength }) => byteLength > 0)).toBe(true);
    const trace = await check("Mortgage, with income only");
    if (!host) throw new Error("Expected the reference host");
    const raw = await host.trace();
    const withoutPayloads = ({
      settlement: _settlement,
      packet,
      ...event
    }: (typeof raw.events)[number]) => {
      if (!packet) return event;
      const {
        jsonld: _jsonld,
        rdf: _rdf,
        context: _context,
        attachments: _attachments,
        ...metadata
      } = packet;
      // RDF invocation payloads can also repeat in the raw content layer.
      const { raw: _raw, ...content } = metadata.layers.content;
      return { ...event, packet: { ...metadata, layers: { ...metadata.layers, content } } };
    };
    expect(trace.events.map(withoutPayloads)).toEqual(raw.events.map(withoutPayloads));
    expect(trace.events.filter(({ settlement }) => !!settlement).length).toBeLessThan(
      raw.events.filter(({ settlement }) => !!settlement).length,
    );
    expect(trace.events.filter(({ packet }) => packet?.rdf).length).toBeLessThan(
      raw.events.filter(({ packet }) => packet?.rdf).length,
    );
    const seenInvocations = new Map<string, string>();
    for (const [index, event] of raw.events.entries()) {
      const packet = event.packet;
      if (!packet) continue;
      const content = packet.layers.content.raw;
      const json = JSON.stringify(content);
      if (!json?.includes('"format":"awp-rdf-packet/0.1"')) {
        expect(trace.events[index]?.packet?.layers.content.raw).toEqual(content);
        continue;
      }
      const first = seenInvocations.get(packet.id) !== json;
      expect(trace.events[index]?.packet?.layers.content.raw).toEqual(first ? content : undefined);
      seenInvocations.set(packet.id, json);
    }
    expect(seenInvocations.size).toBeGreaterThan(0);
    console.table(checkpoints);

    expect(trace).toMatchObject({
      schema: "agent-trace/0.1",
      scenario: { id: "errand-session", steps: expect.any(Object) },
      configuration: { layers: expect.any(Object) },
      generated: {
        commit: "trace-test",
        core: "scripted",
        notice: expect.stringContaining("first"),
      },
      standIns: expect.arrayContaining([
        expect.objectContaining({ replacedBy: expect.stringMatching(/simulated passkey/i) }),
      ]),
    });
    const json = JSON.stringify(trace);
    expect(json).not.toMatch(/"d"\s*:/);
    expect(json).not.toContain(credentialId);
    expect(json).not.toContain(new TextDecoder().decode(credentialBytes));
    for (const proof of proofs) {
      const bytes = Buffer.from(proof);
      expect(json).not.toContain(JSON.stringify(bytes.toString("utf8")));
      expect(json).not.toContain(bytes.toString("base64"));
      expect(json).not.toContain(bytes.toString("base64url"));
    }
    expect(trace.events.filter(({ chat }) => chat?.text === typed)).toMatchObject([
      { chat: { who: "principal", text: typed } },
    ]);
    expect(
      JSON.stringify(trace, (key, value) => (key === "chat" ? undefined : value)),
    ).not.toContain(typed);
  } finally {
    await engine.close();
  }
});

it("links the blocked card to its own stop when a purchase records two stops with the same reason", async () => {
  const app = new Session({ demoMode: true });
  const { engine } = app;
  const runTask = AgentRuntime.prototype.runTask;
  const task = vi.spyOn(AgentRuntime.prototype, "runTask").mockImplementation(async function (
    this: AgentRuntime,
    input,
  ) {
    const result = await runTask.call(this, input);
    if (input.kind === "store-add-on") {
      const taskId = "urn:errand:test:second-add-on";
      await runTask.call(this, {
        ...input,
        taskId,
        plan: {
          ...input.plan,
          key: taskId,
          intent: { ...input.plan.intent, conversation: taskId },
        },
      });
    }
    return result;
  });
  try {
    await engine.ready;
    await engine.setup(await engine.draftSetup(), simulated);
    await app.choose("p:roadrunner", "size 8, grey", "Roadrunner Lite");
    const trace = await engine.sessionTrace();
    const stops = trace?.events.filter(
      (e) =>
        e.agent === "errand" &&
        e.kind === "decision" &&
        e.outcome === "stop" &&
        e.reason === "not-authorised",
    );
    expect(stops).toHaveLength(2);
    const [first, second] = stops ?? [];
    expect(first?.step).toBe(second?.step);
    expect(first?.actionDigest).not.toBe(second?.actionDigest);
    const card = engine.getState().activity.find(({ filter }) => filter === "blocked");
    expect(card?.traceSeq).toBe(first?.seq);
    if (!card) throw new Error("Expected a blocked card");
    expect((await engine.activityChecks(card)).outbound).toMatchObject([
      { check: "mandate", verdict: "fail", seq: (first?.seq ?? 0) - 1 },
    ]);
  } finally {
    task.mockRestore();
    await engine.close();
  }
});

it("shows the generic failure that stops a payment after P1 through P8 pass", async () => {
  let host: EngineHost | undefined;
  const { engine } = new Session({
    demoMode: true,
    openHost: async (options) => {
      host = await EngineHost.open(options);
      return host;
    },
  });
  try {
    await engine.ready;
    if (!host) throw new Error("Expected the reference host");
    const trace = await host.trace();
    const gate = {
      step: 1,
      gateRun: 1,
      agent: "errand",
      part: "outbound-gate",
      actionScope: {
        action: "pay",
        target: "payment",
        operation: "pay",
        conversation: "payment",
        evidence: [],
      },
    } as const;
    const checks = [
      "P1",
      "P2",
      "P3",
      "P4",
      "P5",
      "P6",
      "P7",
      "P8",
      "recipient",
      "limits-approval",
    ] as const;
    const events: TraceEvent[] = checks.map((check, index) => ({
      ...gate,
      seq: index + 1,
      kind: "check",
      check,
      verdict: check === "limits-approval" ? "fail" : "pass",
      reason: check === "limits-approval" ? "not-authorised" : "evidence-complete",
      caption: check,
    }));
    events.push({
      ...gate,
      seq: 11,
      kind: "decision",
      outcome: "stop",
      reason: "not-authorised",
      caption: "The separation of duties requirement is not met.",
    });
    vi.spyOn(host, "trace").mockResolvedValue({ ...trace, events });
    const result = await engine.activityChecks({
      id: "blocked-payment",
      at: new Date().toISOString(),
      outcome: "stop",
      filter: "blocked",
      summary: "Payment stopped",
      traceSeq: 11,
    });
    expect(result.outbound.map(({ check }) => check)).toEqual(checks);
    expect(result.outbound.at(-1)).toMatchObject({
      check: "limits-approval",
      verdict: "fail",
      reason: "not-authorised",
      seq: 10,
    });
  } finally {
    await engine.close();
  }
});

it("uses the admitted payment facts when the receipt's store-written ref points at another order", async () => {
  let host: EngineHost | undefined;
  const app = new Session({
    demoMode: true,
    openHost: async (options) => {
      host = await EngineHost.open(options);
      return host;
    },
  });
  const { engine } = app;
  try {
    await engine.ready;
    await engine.setup(await engine.draftSetup(), simulated);
    await app.choose("p:roadrunner", "size 8, grey", "Roadrunner Lite");
    const pending = engine.getState().pending?.request;
    if (!pending) throw new Error("Expected a payment approval");
    await engine.respond(
      pending.id,
      {
        kind: "limit",
        limit: {
          kind: "monthly",
          store: "store:stride",
          limit: { minor: 10_000, currency: "USD" },
        },
      },
      simulated,
    );
    await app.send("Reorder my usual socks");
    if (!host) throw new Error("Expected the reference host");
    const trace = await host.trace();
    const purchases = engine.getState().activity.filter(({ filter }) => filter === "purchases");
    expect(purchases).toHaveLength(2);
    const [latest] = purchases;
    const orders = trace.events.filter(
      (e) =>
        e.kind === "decision" &&
        e.outcome === "go" &&
        e.actionScope?.action === "pay" &&
        e.agent === "errand",
    );
    const [earlierOrder, latestOrder] = orders;
    expect(orders).toHaveLength(2);
    if (!latest || !latestOrder?.messageId || !earlierOrder?.messageId)
      throw new Error("Expected both payment orders");
    expect(latestOrder.messageId).not.toBe(earlierOrder.messageId);
    const delivered = trace.events.findLast(
      (e) =>
        e.step === latestOrder.step &&
        e.kind === "message-in" &&
        e.agent === "errand" &&
        e.packet?.kind === "deliver",
    );
    const packet = delivered?.packet;
    const content = packet?.layers.content;
    if (!packet || !content || !content.raw || typeof content.raw !== "object")
      throw new Error("Expected the second payment's receipt");
    expect(content.raw).toHaveProperty("ref", latestOrder.messageId);
    // Exercise the Activity projection with a misleading counterparty field. Keep the
    // engine's admitted receipt facts and both recorded outbound orders intact.
    const forged = { ...content, raw: { ...content.raw, ref: earlierOrder.messageId } };
    const events = trace.events.map((event) =>
      event === delivered
        ? { ...event, packet: { ...packet, layers: { ...packet.layers, content: forged } } }
        : event,
    );
    vi.spyOn(host, "trace").mockResolvedValue({ ...trace, events });
    const checks = await engine.activityChecks(latest);
    expect(checks.outbound).not.toHaveLength(0);
    expect(
      checks.outbound.every(({ seq }) =>
        trace.events.some(
          (e) => e.seq === seq && e.step === latestOrder.step && e.gateRun === latestOrder.gateRun,
        ),
      ),
    ).toBe(true);
    expect(checks.inbound.at(-1)).toMatchObject({ check: "receipt", verdict: "pass" });
    expect(
      await engine.activityChecks({ ...latest, orderRef: "urn:errand:test:missing-order" }),
    ).toEqual({ outbound: [], inbound: [] });
  } finally {
    await engine.close();
  }
});

it("shares precisely the download only from the explorer origin and within the budget", async () => {
  const origin = "https://answerableagents.org";
  const text = '{"schema":"agent-trace/0.1","events":[]}';
  const stored = new Map<string, string>();
  const storage = { setItem: (key: string, value: string) => stored.set(key, value) };
  for (const href of ["https://elsewhere.example/app/", `${origin}/agent-chat/`]) {
    const transfer = traceTransfer(text, new URL(href), origin);
    const controls = renderToStaticMarkup(createElement(TraceControls, { transfer }));
    expect(controls).toContain("Download this session as a trace");
    expect(controls).not.toContain("Open in the explorer");
  }
  const transfer = traceTransfer(text, new URL(`${origin}/nested/app/`), origin, { dropped: 3 });
  const inline = renderToStaticMarkup(createElement(TraceControls, { transfer }));
  expect(inline).toContain("Open in the explorer");
  expect(inline).toContain("3 earlier events were omitted.");
  expect(transfer.stage?.(storage)).toBe("../#/explore?local=session");
  expect(await transfer.download.text()).toBe(stored.get("agent-explorer:local-trace"));

  const empty = traceTransfer(text, new URL(`${origin}/app/`), origin, { hasEvents: false });
  expect(empty.stage).toBeUndefined();
  const large = traceTransfer("é".repeat(2_000_001), new URL(`${origin}/app/`), origin);
  const controls = renderToStaticMarkup(createElement(TraceControls, { transfer: large }));
  expect(controls).not.toContain("Open in the explorer");
  expect(controls).toContain("too large");
  expect(controls).toContain("Download this session as a trace");
});

it("explains how to locate a compacted settlement in the export", async () => {
  const { engine } = new Session({ demoMode: true });
  try {
    await engine.ready;
    const trace = await engine.sessionTrace();
    expect(trace?.generated.notice).toMatch(/actionDigest.*packet\.id.*messageId/);
    expect(trace?.generated.notice).toMatch(/preceding message-in.*step, agent and gateRun/);
    expect(trace?.generated.notice).toMatch(/one payment action.*settlement\.facts/);
  } finally {
    await engine.close();
  }
});

it("withholds the trace and its controls in live mode", async () => {
  const { engine } = new Session({ demoMode: true });
  try {
    await engine.ready;
    engine.setCore("live");
    expect(await engine.sessionTrace()).toBeUndefined();
    const html = renderToStaticMarkup(createElement(TraceControls, { live: true }));
    expect(html).toContain("live model");
    expect(html).not.toContain("Download this session as a trace");
    engine.setCore("scripted");
    expect(await engine.sessionTrace()).toBeDefined();
    await engine.markLiveUsed();
    expect(await engine.sessionTrace()).toBeUndefined();
  } finally {
    await engine.close();
  }
});
