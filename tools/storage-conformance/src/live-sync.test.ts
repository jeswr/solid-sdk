// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { SolidLogStore, Y_PROTOCOL_V1 } from "@jeswr/y-solid";
import { afterEach, expect, test, vi } from "vitest";
import { evaluateCase } from "./harness.js";
import { sparqCases } from "./sparq-cases.js";
import { syncCases } from "./sync-cases.js";
import { memoryTarget } from "./targets/memory.js";
import type { ConformanceCase } from "./types.js";

const sc = syncCases.find((item) => item.id === "SC-SYNC-live") as ConformanceCase;
const sq = sparqCases.find((item) => item.id === "SQ-5-yjs-live") as ConformanceCase;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Ticketed two-peer bridge. Only the providers generate sync/awareness frames and edit docs. */
async function fixture(
  fault?: "tickets" | "updates" | "one-way" | "persistence" | "awareness" | "drop",
) {
  const target = await memoryTarget("lws").start();
  const endpoint = `${target.root}.sync/tickets`;
  target.storage.features.realtimeCollab = {
    state: "available",
    detail: { endpoint, protocols: [Y_PROTOCOL_V1] },
    evidence: "fixture",
  };
  const tickets = new Set<string>();
  let room: string | undefined;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    expect(request.url).toBe(endpoint);
    expect(request.method).toBe("POST");
    expect(request.redirect).toBe("manual");
    if (fault === "tickets") return new Response(null, { status: 403 });
    const body = (await request.json()) as { room: string };
    room ??= body.room;
    expect(body.room).toBe(room);
    const url = `wss://memory-lws.example/sync?ticket=${crypto.randomUUID()}`;
    tickets.add(url);
    return Response.json({ url });
  };
  const pair: Socket[] = [];
  const writes: Promise<boolean>[] = [];
  const edits = new Set<Socket>();
  class Socket extends EventTarget {
    binaryType = "";
    readyState = 0;
    constructor(url: string) {
      super();
      expect(tickets.delete(url)).toBe(true);
      pair.push(this);
      if (pair.length === 2)
        queueMicrotask(() => {
          for (const peer of pair) {
            peer.readyState = 1;
            peer.dispatchEvent(new Event("open"));
          }
        });
    }
    send(bytes: Uint8Array) {
      const data = Uint8Array.from(bytes);
      if (data[0] === 0 && data[1] === 2) {
        edits.add(this);
        if (fault === "drop") return this.close();
        if (fault !== "persistence") {
          // Both test updates fit a one-byte y-websocket varuint length.
          expect(data[2]).toBe(data.length - 3);
          const log = new SolidLogStore({ storage: target.storage, container: room as string });
          writes.push(
            log.append(data.slice(3)).then(
              () => true,
              () => false,
            ),
          );
        }
        // Even complete persistence must not mask a relay that fails to forward edits.
        if (fault === "updates" || (fault === "one-way" && this === pair[1])) return;
      }
      if (fault === "awareness" && data[0] === 1) return;
      queueMicrotask(() => {
        for (const other of pair)
          if (other !== this && other.readyState === 1)
            other.dispatchEvent(new MessageEvent("message", { data: data.buffer }));
      });
    }
    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event("close"));
    }
  }
  vi.stubGlobal("WebSocket", Socket);
  return { target: { ...target, fetch }, pair, tickets, edits, writes };
}

test.each([
  sc,
  sq,
])("$id proves two-way delivery through two independently ticketed providers", async (scenario) => {
  const { target, pair, tickets, edits, writes } = await fixture();
  await scenario.run(target);
  expect(await Promise.all(writes)).toEqual([true, true]);
  expect(pair).toHaveLength(2);
  expect(edits.size).toBe(2);
  expect(tickets.size).toBe(0);
  expect(pair.every((p) => p.readyState === 3)).toBe(true);
  expect(writes).toHaveLength(2);
});

test.each([
  ["tickets", "connection"],
  ["updates", "delivery"],
  ["one-way", "delivery"],
  ["persistence", "persistence"],
  ["awareness", "presence"],
  ["drop", "delivery"],
] as const)("SQ-5 cannot pass on %s failure even when collaboration is advertised", async (fault, reason) => {
  vi.useFakeTimers();
  const { target, pair, writes } = await fixture(fault);
  const report = evaluateCase(sq, target, target.storage.features);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await report).toMatchObject([
    { test: sq.id, status: "fail", feature: "realtimeCollab", reason: `sync-failed:${reason}` },
  ]);
  const persisted = await Promise.all(writes);
  if (fault === "updates" || fault === "one-way") expect(persisted).toEqual([true, true]);
  else expect(persisted.every(Boolean)).toBe(true);
  expect(pair.every((socket) => socket.readyState === 3)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

test("independent discovery cannot skip a configured live service even on a 405", async () => {
  const target = await memoryTarget("solid").start();
  const features = await target.resolveFeatures?.();
  if (!features) throw new Error("Missing fixture");
  const endpoint = `${target.root}.sync/tickets`;
  expect(target.serviceEndpoints?.realtimeCollab).toBe(endpoint);
  target.storage.features.realtimeCollab = {
    state: "available",
    detail: { endpoint, protocols: [Y_PROTOCOL_V1] },
    evidence: "fixture",
  };
  expect(await evaluateCase(sc, target, features)).toMatchObject([
    {
      status: "fail",
      reason: "claims-mismatch:realtimeCollab",
      evidence: { state: "unknown", httpStatus: 405 },
    },
    { status: "fail", reason: "claims-mismatch:realtimeCollab" },
  ]);
});
