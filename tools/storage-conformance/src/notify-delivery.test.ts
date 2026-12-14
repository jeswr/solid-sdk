// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { FakeWebSocket } from "@jeswr/pod-notifications/testing";
import { afterEach, expect, test, vi } from "vitest";
import { publisher } from "../integration/notification-fixture.js";
import { evaluateCase } from "./harness.js";
import { notifyCases } from "./notify-cases.js";
import { generateMatrix } from "./report.js";
import { memoryTarget } from "./targets/memory.js";
import type { ConformanceCase } from "./types.js";

const scenario = (id: string) =>
  notifyCases.find((item) => item.id === `SC-NOTIFY-${id}`) as ConformanceCase;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each([
  ["reconnect", false],
  ["reconnect", true],
  ["members-depth", false],
  ["members-depth", true],
] as const)("%s exercises actual SDK sockets, lost delivery = %s", async (id, silent) => {
  vi.useFakeTimers();
  const sockets: FakeWebSocket[] = [];
  class Socket extends FakeWebSocket {
    constructor(url: string) {
      super(url);
      sockets.push(this);
      queueMicrotask(() => this.open());
    }
  }
  vi.stubGlobal("WebSocket", Socket);
  const fixture = await publisher("websocket", (data) => {
    if (silent && (sockets.length === 2 || fixture.deliveries === 1)) return;
    sockets.at(-1)?.message(data);
  });
  const { target } = fixture;
  const result = evaluateCase(scenario(id), target, target.storage.features);
  await vi.advanceTimersByTimeAsync(25_000);
  expect((await result)[0]).toMatchObject(
    silent
      ? { status: "fail", reason: "notify-failed:delivery" }
      : { status: "pass", reason: null },
  );
  const count = id === "reconnect" ? 2 : 1;
  expect(fixture.subscriptions).toHaveLength(count);
  expect(fixture.discoveries).toBe(count + 1);
  expect(fixture.removals).toHaveLength(count);
  expect(sockets).toHaveLength(count);
  expect(sockets.every((socket) => socket.readyState === 3 && socket.listenerCount === 0)).toBe(
    true,
  );
  expect(vi.getTimerCount()).toBe(0);
});

test("transport applicability reports the offered channel, and disagreements fail", async () => {
  const { target } = await publisher("webhook");
  const features = structuredClone(target.storage.features);
  const run = () => evaluateCase(scenario("reconnect"), target, features);
  expect(await run()).toMatchObject([
    { status: "skip", feature: "liveUpdates", reason: "not-applicable:websocket:offered-webhook" },
  ]);
  features.liveUpdates.detail.channels = ["websocket"];
  expect(await run()).toMatchObject([{ status: "fail", reason: "claims-mismatch:liveUpdates" }]);
  features.liveUpdates.detail.channels = ["webhook"];
  target.storage.features.liveUpdates.detail.channels = ["websocket"];
  expect(await run()).toMatchObject([{ status: "fail", reason: "claims-mismatch:liveUpdates" }]);
});

test.each([
  [405, "skip", "target-lacks:liveUpdates"],
  [422, "fail", "advertisement-missing:liveUpdates"],
  [500, "fail", "absence-check-failed:liveUpdates"],
] as const)("same-origin subscription service outside the pod reports HTTP %d", async (httpStatus, status, reason) => {
  const target = await memoryTarget("lws").start();
  const features = await target.resolveFeatures?.();
  if (!features || !target.serviceEndpoints) throw new Error("Missing fixture");
  target.serviceEndpoints.notifications = `${target.root}.lws/subscriptions/`;
  target.root += "alice/";
  const wire = vi.fn<typeof fetch>(async () => new Response("private", { status: httpStatus }));
  target.fetch = wire;
  const results = await evaluateCase(scenario("webhook-relay"), target, features);
  expect(wire).toHaveBeenCalledWith(
    target.serviceEndpoints.notifications,
    expect.objectContaining({ method: "POST", redirect: "manual" }),
  );
  expect(results[0]?.evidence).toEqual({ state: "unknown", httpStatus });
  expect(results[1]).toMatchObject({ status, reason });
  const matrix = generateMatrix([{ target: "test", results }]);
  expect(matrix).toContain(`unknown, HTTP ${httpStatus}`);
  expect(matrix).not.toContain("private");
  target.serviceEndpoints.notifications = "https://other.example/subscriptions/";
  expect((await evaluateCase(scenario("webhook-relay"), target, features))[1]?.reason).toBe(
    "absence-check-failed:liveUpdates",
  );
  expect(wire).toHaveBeenCalledTimes(1);
});
