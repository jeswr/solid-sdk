// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { forCid } from "@jeswr/pod-auth/node";
import { createPodClient } from "@jeswr/storage-client";
import { afterEach, expect, test, vi } from "vitest";
import { evaluateCase } from "../harness.js";
import { notifyCases } from "../notify-cases.js";
import { syncCases } from "../sync-cases.js";
import { memoryTarget } from "./memory.js";
import { sparqLwsTarget } from "./sparq-lws.js";

// Keep native process and socket coverage in sparq-lws-start.test.ts. Here we check which
// authenticated service endpoints the harness actually probes for a non-root storage.
vi.mock("node:http", async (original) => ({
  ...(await original<typeof import("node:http")>()),
  createServer: () => ({
    once() {},
    listen(_port: number, address: string, listening: () => void) {
      expect(address).toBe("127.0.0.1");
      listening();
    },
    address: () => ({ port: 3001 }),
    close: (done: () => void) => done(),
  }),
}));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: vi.fn(() =>
    Object.assign(new EventEmitter(), {
      exitCode: null,
      signalCode: null,
      kill(this: EventEmitter) {
        this.emit("exit");
      },
    }),
  ),
}));
vi.mock("./css.js", () => ({ freePort: async () => 3002 }));
vi.mock("@jeswr/pod-auth/node", () => ({ forCid: vi.fn() }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));

afterEach(() => vi.unstubAllGlobals());

test("LWS probes the origin's subscription route and the pod's ticket route with the owner session", async () => {
  const base = "http://127.0.0.1:3002/";
  const root = `${base}alice/`;
  const ready = vi.fn<typeof fetch>(async () => new Response());
  vi.stubGlobal("fetch", ready);
  const wire = vi.fn<typeof fetch>(async () => new Response(null, { status: 405 }));
  const logout = vi.fn(async () => undefined);
  vi.mocked(forCid).mockResolvedValue({ fetch: wire, logout } as never);
  const memory = await memoryTarget("lws").start();
  const features = await memory.resolveFeatures?.();
  if (!features) throw new Error("Missing fixture");
  const storage = Object.create(memory.storage);
  storage.isWithinStorage = (url: string) => url.startsWith(root);
  const description = { id: `${base}identifier`, root } as never;
  vi.mocked(createPodClient).mockResolvedValue({ storage, features, description });
  const running = await sparqLwsTarget({
    SPARQ_LWS_BIN: process.execPath,
    SPARQ_LWS_ROOT: "/alice/",
  }).start();
  try {
    expect(running.description).toBe(description);
    expect(forCid).toHaveBeenCalledWith(
      expect.objectContaining({ boundary: [root, `${base}.lws/`] }),
    );
    for (const scenario of [...notifyCases, ...syncCases].filter((item) =>
      ["SC-NOTIFY-webhook-relay", "SC-SYNC-live"].includes(item.id),
    )) {
      running.recordScenario?.(scenario.id);
      expect(await evaluateCase(scenario, running, features)).toMatchObject([
        { status: "pass", evidence: { state: "unknown", httpStatus: 405 } },
        { status: "skip", reason: `target-lacks:${scenario.requires[0]}` },
      ]);
    }
    expect(wire.mock.calls.map(([address]) => address)).toEqual([
      `${base}.lws/subscriptions/`,
      `${root}.sync/tickets`,
    ]);
    expect(wire.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toMatchObject([
      { topic: [root] },
      { room: root },
    ]);
    await running.restart?.();
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(ready.mock.calls.map(([url]) => url)).toEqual([`${base}readyz`, `${base}readyz`]);
  } finally {
    await running.stop();
  }
  expect(logout).toHaveBeenCalledTimes(1);
});
