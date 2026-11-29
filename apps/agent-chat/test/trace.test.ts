// AUTHORED-BY Codex GPT-6.2 Sol
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { runInNewContext } from "node:vm";
import { CORE_REASON_CODES } from "@jeswr/agent-reference";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { Authorize } from "../src/engine/engine.js";
import { EngineHost } from "../src/engine/host/host.js";
import { Session } from "../src/engine/session.js";
import { TraceControls, traceTransfer } from "../src/ui/screens.js";
import { validateTrace } from "./helpers/host.js";

const typed = "Find me running sneakers under $25 for Project Juniper";
const credentialId = "webauthn-test-credential-Pnf7Cp80";
const assertion = Buffer.from("webauthn-test-assertion-22D54A");
const budget = 4_000_000;
const verified: Authorize = async (_bytes, _kind, challenge) => ({
  status: "verified",
  challenge,
  credentialId,
  assertion,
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

it("exports all five flows within budget and displays the engine's payment gate checks", async () => {
  const { values, take } = await explorer();
  let host: EngineHost | undefined;
  const app = new Session({
    demoMode: true,
    commit: "trace-test",
    openHost: async (options) => {
      host = await EngineHost.open(options);
      return host;
    },
  });
  const { engine } = app;
  try {
    await engine.ready;
    await engine.setup(engine.draftSetup(), verified);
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
    expect(ids).toEqual([...paymentChecks, ...paymentChecks]);
    expect(released.inbound.map(({ check }) => check)).toEqual([
      "integrity",
      "source",
      "authority",
      "terms",
      "fitness",
      "receipt",
    ]);
    expect(released.inbound.at(-1)?.caption).toContain("12 USD");
    await check("Reorder socks");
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
    expect(expected.map(({ check }) => check)).toEqual(["P1", "P2", "P3", "P4", "P5", "P6"]);
    expect(expected.slice(-2)).toMatchObject([
      { check: "P5", verdict: "pass", reason: "limit-exceeded" },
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
    expect(json).not.toContain(credentialId);
    expect(json).not.toContain(assertion.toString());
    expect(json).not.toContain(assertion.toString("base64url"));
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
