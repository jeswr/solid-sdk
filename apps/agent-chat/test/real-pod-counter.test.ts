// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)
import { createPodMonotonicCounter } from "@jeswr/pod-monotonic-counter";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { decodeJwt } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import type { EngineSnapshot } from "../src/engine/host/persist.js";
import { POD_ROLLBACK, POD_UNVERIFIED } from "../src/engine/pod-counter.js";
import type { ToHost } from "../src/engine/worker/protocol.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { createRealPodCounter } from "../src/real-pod-counter.js";
import { sessionStorage } from "./helpers/session-storage.js";
import { channelWorker } from "./helpers/worker.js";

const root = "https://pod.example/alice/";
const url = new URL("counter.ttl", root).href;
const writer = `${root}profile/card#me`;
const digest = (digit: string) => `sha-256:${digit.repeat(64)}`;
const first = { value: 1, commitment: digest("1"), previous: "" };
const second = { value: 2, commitment: digest("2"), previous: first.commitment };
const zero = { value: 0, commitment: "", previous: null };
const owner = { acquire: async () => true, listen: () => undefined, publish: () => undefined };
const verified = async (_bytes: Uint8Array, _kind: string, challenge: string) =>
  ({ status: "verified", challenge }) as const;

function fixture() {
  const memory = createMemoryStorage({ root });
  const create = vi.fn(memory.create);
  const write = vi.fn(memory.write);
  const read = vi.fn(memory.read);
  const options = { storage: { ...memory, create, write, read }, url, writer };
  return { options, create, write, read, originalWrite: memory.write };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("observes a true first run, initializes after the first durable checkpoint and probes only once", async () => {
  const { options, create, write } = fixture();
  const bridge = createRealPodCounter(options);
  expect(await bridge("check", zero)).toBe("missing");
  expect(await bridge("advance", first)).toBe("in-sync");
  expect(await bridge("check", first)).toBe("in-sync");
  expect(await bridge("advance", second)).toBe("in-sync");
  expect(await bridge("check", second)).toBe("in-sync");
  expect(create.mock.calls.filter(([, , args]) => args?.exactUrl === url)).toHaveLength(1);
  expect(
    create.mock.calls.filter(([, , args]) => args?.exactUrl?.includes("counter-probe-")),
  ).toHaveLength(2);
  expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(1);
  expect(await bridge("check", first)).toBe("local-behind");
  expect(await bridge("advance", second)).toBe("local-behind");
  expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(1);
});

it("recovers an exact single successor once, and refuses a different predecessor or a larger gap", async () => {
  const { options, write, originalWrite } = fixture();
  const counter = await createPodMonotonicCounter(options);
  await counter.probeConditionalWrites();
  await counter.advance({ value: 0, etag: null }, first);
  const bridge = createRealPodCounter(options);
  expect(await bridge("check", { ...second, previous: digest("b") })).toBe("unverifiable");
  expect(await bridge("check", { ...second, value: 3 })).toBe("unverifiable");
  expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(0);
  write.mockImplementation(async (target, data, config) => {
    if (target === url) throw new Error("Private transport failure");
    return originalWrite(target, data, config);
  });
  expect(await bridge("check", second)).toBe("unverifiable");
  expect(await bridge("check", second)).toBe("unverifiable");
  expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(1);
  const reopened = createRealPodCounter({
    ...options,
    storage: { ...options.storage, write: originalWrite },
  });
  expect(await reopened("check", second)).toBe("in-sync");
  expect(await counter.read()).toMatchObject({ value: 2, commitment: second.commitment });
});

it("does not initialize when a saved counter disappears or when a legacy checkpoint exists", async () => {
  const { options, create } = fixture();
  const bridge = createRealPodCounter(options);
  expect(await bridge("check", { ...zero, commitment: digest("a") })).toBe("unverifiable");
  expect(await bridge("check", first)).toBe("unverifiable");
  expect(await bridge("advance", first)).toBe("unverifiable");
  expect(create.mock.calls.filter(([, , args]) => args?.exactUrl === url)).toEqual([]);
});

it("stops a restored older signed checkpoint before any tool, approval or counter write", async () => {
  vi.stubEnv("MODE", "real");
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", "https://shop.example");
  const shop = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [] }));
  vi.stubGlobal("fetch", shop);
  const storage = sessionStorage();
  const { options, write } = fixture();
  const open = (store = storage) =>
    WorkerHost.open(
      channelWorker((opts) => EngineHost.open({ ...opts, storage: store, peers: owner })),
      { commit: "test", mode: "test-real", podCounter: createRealPodCounter(options) },
    );
  const current = await open();
  let older: Awaited<ReturnType<typeof storage.load>>;
  let latestSeal: string | undefined;
  try {
    await current.setMandate(await current.mandateDraft(), verified);
    older = await storage.load();
    await current.markLiveUsed();
    expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(1);
    await current.tools.searchProducts("sticker");
    expect(current.counterStatus).toBe("in-sync");
    expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(2);
    latestSeal = ((await storage.load()).snapshot as EngineSnapshot).podCounterSeal;
    expect(latestSeal && decodeJwt(latestSeal).value).toBe(3);
  } finally {
    await current.close();
  }
  const latest = await open();
  try {
    expect(latest.counterStatus).toBe("in-sync");
    expect(latest.hasMandate).toBe(true);
    expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(2);
  } finally {
    await latest.close();
  }
  shop.mockClear();
  const commit = vi.fn(storage.commit);
  // Even the genuine latest seal cannot authenticate the older ledger it is copied into.
  for (const snapshot of [
    older.snapshot,
    { ...(older.snapshot as EngineSnapshot), podCounterSeal: latestSeal },
  ]) {
    const restored = await open({
      ...storage,
      load: async () => ({
        ...older,
        snapshot,
        ownerGeneration: (await storage.load()).ownerGeneration,
      }),
      commit,
    });
    try {
      expect(restored.counterStatus).toBe("local-behind");
      expect(restored.stopped).toBe(true);
      await expect(restored.tools.buyProduct("sticker")).rejects.toThrow(POD_ROLLBACK);
      await expect(restored.tools.searchProducts("sticker")).rejects.toThrow(POD_ROLLBACK);
      expect(shop).not.toHaveBeenCalled();
      expect(commit).not.toHaveBeenCalled();
      expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(2);
    } finally {
      await restored.close();
    }
  }
});

it("allows reads but refuses purchases when the session's conditional probe fails", async () => {
  vi.stubEnv("MODE", "real");
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", "https://shop.example");
  const shop = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [] }));
  vi.stubGlobal("fetch", shop);
  const { options, create } = fixture();
  create.mockRejectedValue(new Error("Private transport error abc-123"));
  const messages: ToHost[] = [];
  const host = await WorkerHost.open(
    channelWorker(
      (opts) => EngineHost.open({ ...opts, storage: sessionStorage(), peers: owner }),
      (message) => messages.push(message),
    ),
    { commit: "test", mode: "test-real", podCounter: createRealPodCounter(options) },
  );
  try {
    await host.setMandate(await host.mandateDraft(), verified);
    expect(host.counterStatus).toBe("unverifiable");
    expect(host.stopped).toBe(false);
    await expect(host.tools.buyProduct("sticker")).rejects.toThrow(POD_UNVERIFIED);
    expect(shop).not.toHaveBeenCalled();
    await expect(host.tools.searchProducts("sticker")).resolves.toEqual([]);
    expect(shop).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    expect(messages).toContainEqual({
      type: "pod-counter-result",
      status: "unverifiable",
      id: expect.any(Number),
    });
    expect(JSON.stringify(messages)).not.toMatch(/abc-123|pod\.example|authorization/i);
  } finally {
    await host.close();
  }
});

it("rechecks before a purchase and can verify again after a transient failed pod read", async () => {
  vi.stubEnv("MODE", "real");
  const { options, read } = fixture();
  const storage = sessionStorage();
  const host = await EngineHost.open({
    mode: "test-real",
    commit: "test",
    peers: owner,
    storage,
    podCounter: createRealPodCounter(options),
  });
  try {
    await host.setMandate(host.mandateDraft(), verified);
    expect(host.counterStatus).toBe("in-sync");
    read.mockRejectedValueOnce(new Error("Private pod error"));
    await expect(host.tools.buyProduct("sticker")).rejects.toThrow(POD_UNVERIFIED);
    expect(host.counterStatus).toBe("unverifiable");
    await expect(host.tools.buyProduct("sticker")).rejects.toThrow("payment rail not wired yet");
    expect(host.counterStatus).toBe("in-sync");
  } finally {
    await host.close();
  }
});
