// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
import { afterEach, expect, it, vi } from "vitest";
import type { SampleFn } from "../src/engine/core.js";
import { EngineHost } from "../src/engine/host/host.js";
import { networkedWorld } from "../src/engine/host/networked-world.js";
import { Session } from "../src/engine/session.js";
import { browserPeers, indexedDbEngineStorage } from "../src/engine/storage.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { createRealModelSample } from "../src/real-model.js";
import { browserEnv, forgetPasskey, STORE_KEY, verifyUser } from "../src/ui/passkey.js";
import { memoryStorage } from "./helpers/passkey.js";
import { sessionStorage } from "./helpers/session-storage.js";
import { idbKeyRange, stagedIndexedDb } from "./helpers/staged-indexed-db.js";
import { channelWorker } from "./helpers/worker.js";

const item = {
  id: "sticker-1",
  name: "Test Sticker",
  price: { amount: "1.25", currency: "USDC" },
  description: "A sticker for test runs",
};
const shop = "https://shop.example";
const verified = async (_bytes: Uint8Array, _kind: string, challenge: string) =>
  ({ status: "verified", challenge }) as const;
const owner = () => ({
  acquire: async () => true,
  listen: () => undefined,
  publish: () => undefined,
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("reads the configured catalogue and product page with a credential-free, redirect-free GET", async () => {
  const fetchShop = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ items: [item] }))
    .mockResolvedValueOnce(Response.json(item));
  const world = networkedWorld({ origin: shop, fetch: fetchShop });
  expect(await world.searchProducts("sticker")).toEqual([
    expect.objectContaining({
      id: item.id,
      description: item.description,
      price: { minor: 125, currency: "USDC" },
    }),
  ]);
  expect(await world.productPage(item.id)).toEqual(item);
  expect(fetchShop.mock.calls).toEqual(
    ["/api/catalogue", "/api/products/sticker-1"].map((path) => [
      new URL(path, shop),
      {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        headers: { accept: "application/json" },
      },
    ]),
  );
  await expect(world.productPage("..")).rejects.toThrow("Invalid product identifier");
  await expect(world.buyProduct(item.id)).rejects.toThrow("payment rail not wired yet");
  expect(fetchShop).toHaveBeenCalledTimes(2);
});

it("rejects malformed shop payloads and suppresses transport errors", async () => {
  const fetchShop = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ items: [{ ...item, price: { amount: "bad", currency: "USD" } }] }),
    )
    .mockResolvedValueOnce(Response.json({ ...item, id: "different" }))
    .mockRejectedValueOnce(new Error("credential in transport error"));
  const world = networkedWorld({ origin: shop, fetch: fetchShop });
  await expect(world.searchProducts("sticker")).rejects.toThrow("Invalid test shop product");
  await expect(world.productPage(item.id)).rejects.toThrow("Invalid test shop product");
  await expect(world.searchProducts("sticker")).rejects.toThrow(
    /^The test shop could not be read\.$/,
  );
});

it("isolates storage and peer messages and preserves both existing database names", async () => {
  vi.stubEnv("MODE", "real");
  const open = vi.fn<Pick<IDBFactory, "open">["open"]>(() => {
    throw new Error("probe");
  });
  for (const mode of [false, true, "test-real"] as const) {
    const storage = indexedDbEngineStorage(mode, { open });
    await expect(storage.loadControl()).rejects.toThrow("probe");
    if (mode === "test-real") await storage.clearOtherMode();
  }
  expect(open.mock.calls).toEqual([
    ["errand", 1],
    ["errand-simulated", 1],
    ["errand-test-real", 1],
  ]);

  const channels: string[] = [];
  const postMessage = vi.fn();
  const locks = vi.fn();
  vi.stubGlobal("navigator", { locks: { request: locks } });
  vi.stubGlobal(
    "BroadcastChannel",
    class {
      constructor(name: string) {
        channels.push(name);
      }
      postMessage = postMessage;
      close() {}
    },
  );
  const demo = browserPeers(true);
  const real = browserPeers("test-real");
  try {
    real.publish("reset", true);
    real.publish("stop");
    expect(postMessage.mock.calls).toEqual([[{ demoMode: false, event: "stop" }]]);
    expect(channels).toEqual(["errand-engine-session", "errand-test-real-engine-session"]);
    expect(real.withOtherModeLock).toBeUndefined();
    expect(locks).not.toHaveBeenCalled();
  } finally {
    demo.close?.();
    real.close?.();
  }
});

it("uses a separate passkey record for verification and resets", async () => {
  vi.stubEnv("MODE", "real");
  const storage = memoryStorage({ [STORE_KEY]: "standard passkey" });
  const read = vi.spyOn(storage, "getItem");
  vi.stubGlobal("localStorage", storage);
  const env = () => browserEnv("test-real");
  await verifyUser("challenge", "Sam", env);
  expect(read.mock.calls).toEqual([["errand-test-real.passkey.v1"]]);
  storage.setItem("errand-test-real.passkey.v1", "test passkey");
  forgetPasskey(env());
  expect([...storage.map]).toEqual([[STORE_KEY, "standard passkey"]]);
});

it("restores only the test-real chat and device key and resets only that session", async () => {
  vi.stubEnv("MODE", "real");
  vi.stubGlobal("IDBKeyRange", idbKeyRange);
  const { open } = stagedIndexedDb();
  const standard = indexedDbEngineStorage("standard", { open });
  const real = indexedDbEngineStorage("test-real", { open });
  const first = new Session({ storage: standard, peers: owner() });
  const testRun = new Session({ mode: "test-real", storage: real, peers: owner() });
  let savedKid: string | undefined;
  try {
    await Promise.all([first.engine.ready, testRun.engine.ready]);
    await first.engine.setup(await first.engine.draftSetup(), verified);
    await first.send("hello demo");
    await testRun.engine.setup(await testRun.engine.draftSetup(), verified);
    testRun.enableLive(async () => ({ text: "test shop only" }));
    await testRun.send("hello test shop");
    savedKid = testRun.engine.getState().deviceKid;
    expect(savedKid).toBeTypeOf("string");
    expect(first.engine.getState().deviceKid).not.toBe(savedKid);
  } finally {
    await Promise.all([first.engine.close(), testRun.engine.close()]);
  }
  const restored = new Session({
    mode: "test-real",
    storage: indexedDbEngineStorage("test-real", { open }),
    peers: owner(),
  });
  try {
    await restored.engine.ready;
    const state = restored.engine.getState();
    expect(state.deviceKid).toBe(savedKid);
    expect(state.chats.flatMap(({ messages }) => messages)).toMatchObject([
      { type: "text", role: "user", text: "hello test shop" },
      { type: "text", role: "agent", text: "test shop only" },
    ]);
    await restored.engine.startOver();
    expect(restored.engine.getState().chats.flatMap(({ messages }) => messages)).toEqual([]);
    const standardSaved = await standard.loadControl();
    expect(standardSaved.principalKid).toBeTypeOf("string");
    expect(standardSaved.principalKid).not.toBe(savedKid);
    if (!standardSaved.principalKid) throw new Error("The standard device key was lost.");
    expect(await standard.loadChat?.(standardSaved.principalKid)).toBeDefined();
  } finally {
    await restored.engine.close();
  }
});

it("rejects a pending simulated purchase copied into test-real session storage", async () => {
  vi.stubEnv("MODE", "real");
  const storage = sessionStorage();
  const demo = await EngineHost.open({ commit: "demo", mode: "demo", storage, peers: owner() });
  try {
    await demo.setMandate(demo.mandateDraft());
    expect((await demo.tools.buyProduct("p:socks")).status).toBe("approval");
    expect(demo.pending()).toHaveLength(1);
  } finally {
    await demo.close();
  }
  // Use the same store to simulate a valid demo checkpoint copied into the other database.
  const real = await EngineHost.open({
    commit: "real",
    mode: "test-real",
    storage,
    peers: owner(),
  });
  try {
    expect(real.hasMandate).toBe(false);
    expect(real.pending()).toEqual([]);
  } finally {
    await real.close();
  }
});

it("uses the gated networked world in the worker and keeps simulated purchases, lenders and trace export unavailable", async () => {
  vi.stubEnv("MODE", "real");
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", shop);
  const fetchShop = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({ items: [item] }));
  vi.stubGlobal("fetch", fetchShop);
  const host = await WorkerHost.open(channelWorker(), {
    commit: "real-test",
    mode: "test-real",
    demoMode: true,
  });
  try {
    const draft = await host.mandateDraft();
    await expect(host.setMandate(draft)).rejects.toThrow(/passkey/i);
    await expect(host.tools.searchProducts("sticker")).rejects.toThrow();
    expect(fetchShop).not.toHaveBeenCalled();
    await host.setMandate(draft, verified);
    expect(await host.tools.searchProducts("sticker")).toMatchObject([{ id: item.id }]);
    await expect(host.tools.buyProduct("p:socks")).rejects.toThrow("payment rail not wired yet");
    await expect(host.tools.compareLenders()).rejects.toThrow(/unavailable/i);
    await expect(host.tools.applyForDecision("org:north")).rejects.toThrow(/unavailable/i);
    await expect(host.compactTrace()).rejects.toThrow(/trace export is unavailable/i);
    expect(fetchShop).toHaveBeenCalledTimes(1);
    await host.stop();
    await expect(host.tools.searchProducts("sticker")).rejects.toThrow();
    expect(fetchShop).toHaveBeenCalledTimes(1);
  } finally {
    await host.close();
  }
});

it("uses only the live model in test-real mode, including when the model fails", async () => {
  vi.stubEnv("MODE", "real");
  const session = new Session({ mode: "test-real", authorize: verified });
  const { engine } = session;
  try {
    await engine.ready;
    await engine.setup(await engine.draftSetup(), verified);
    await session.send("find running sneakers");
    expect(engine.getState().chats[0]?.messages).toEqual([]);
    const sample = vi.fn<SampleFn>().mockRejectedValue(new Error("proxy unavailable"));
    session.enableLive(sample);
    engine.setCore("scripted");
    await session.send("get a mortgage");
    expect(sample).toHaveBeenCalledOnce();
    const [call] = sample.mock.calls;
    if (!call) throw new Error("The live model was not called.");
    const [input, { tools }] = call;
    expect(input[0]?.content).toMatch(/mortgage and lender tools are unavailable/i);
    expect(tools.map(({ name }) => name)).toEqual([
      "search_products",
      "buy_product",
      "explain_rules",
      "propose_tool",
    ]);
    const messages = engine.getState().chats.flatMap(({ messages }) => messages);
    expect(messages).toMatchObject([
      { type: "text", role: "user", text: "get a mortgage" },
      { type: "text", role: "agent", text: "The test mode model is unavailable." },
    ]);
    expect(engine.getState().core).toBe("live");
    await expect(engine.sessionTrace()).resolves.toBeUndefined();
  } finally {
    await engine.close();
  }
});

it("loads the model seam only with a configured proxy", async () => {
  vi.stubEnv("VITE_ERRAND_MODEL_PROXY", "");
  await expect(createRealModelSample()).resolves.toBeUndefined();
  vi.stubEnv("VITE_ERRAND_MODEL_PROXY", "https://model.example/messages");
  await expect(createRealModelSample()).rejects.toThrow(
    "The test mode model adapter is not wired yet.",
  );
});
