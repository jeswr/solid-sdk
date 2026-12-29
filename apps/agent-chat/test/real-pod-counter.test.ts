// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)
import { addressFromKey } from "@jeswr/agent-reference/settlement/x402/browser-payer";
import {
  createPodMonotonicCounter,
  type PodMonotonicCounterOptions,
} from "@jeswr/pod-monotonic-counter";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { decodeJwt } from "jose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import * as market from "../src/engine/host/networked-world.js";
import { type EngineSnapshot, sign } from "../src/engine/host/persist.js";
import { POD_ROLLBACK, POD_UNVERIFIED } from "../src/engine/pod-counter.js";
import type { TestRealTransaction } from "../src/engine/storage.js";
import type { ToHost } from "../src/engine/worker/protocol.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { createRealPodCounter } from "../src/real-pod-counter.js";
import { sessionStorage } from "./helpers/session-storage.js";
import { memoryRecords } from "./helpers/test-real-records.js";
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

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture() {
  const memory = createMemoryStorage({ root });
  const create = vi.fn(memory.create);
  const write = vi.fn(memory.write);
  const read = vi.fn(memory.read);
  const options = { storage: { ...memory, create, write, read }, url, writer };
  return { options, create, write, read, originalWrite: memory.write };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("keeps counters independent across pods and refuses a different WebID on the same pod", async () => {
  const { options } = fixture();
  const otherRoot = "https://other-pod.example/bob/";
  const otherWriter = `${otherRoot}profile/card#me`;
  const alice = await createRealPodCounter(options);
  const bob = await createRealPodCounter({
    storage: createMemoryStorage({ root: otherRoot }),
    url: new URL("counter.ttl", otherRoot).href,
    writer: otherWriter,
  });
  const bobAtAlicesPod = await createRealPodCounter({ ...options, writer: otherWriter });
  const aliceBindingAtBobsPod = await createRealPodCounter({
    ...options,
    url: new URL("counter.ttl", otherRoot).href,
  });
  expect(alice.binding).toMatch(/^sha-256:[a-f0-9]{64}$/);
  expect(alice.binding).not.toBe(bobAtAlicesPod.binding);
  expect(alice.binding).not.toBe(aliceBindingAtBobsPod.binding);

  await expect(alice.request("check", zero)).resolves.toBe("missing");
  await expect(alice.request("advance", first)).resolves.toBe("in-sync");
  await expect(bobAtAlicesPod.request("check", first)).resolves.toBe("unverifiable");
  await expect(bobAtAlicesPod.request("advance", second)).resolves.toBe("unverifiable");

  const bobsFirst = { ...first, commitment: digest("b") };
  await expect(bob.request("check", zero)).resolves.toBe("missing");
  await expect(bob.request("advance", bobsFirst)).resolves.toBe("in-sync");
  await expect(alice.request("check", first)).resolves.toBe("in-sync");
  await expect(bob.request("check", bobsFirst)).resolves.toBe("in-sync");
});

async function openMarket(
  storage: ReturnType<typeof sessionStorage>,
  options: ReturnType<typeof fixture>["options"],
) {
  return EngineHost.open({
    commit: "test",
    mode: "test-real",
    storage,
    peers: owner,
    podCounter: await createRealPodCounter(options),
  });
}

function spendRecords(snapshot: unknown) {
  return Object.values((snapshot as EngineSnapshot).runtimes).flatMap(({ entries }) =>
    entries.map(({ record }) => record).filter(({ type }) => type.startsWith("errand-spend-")),
  );
}

it("saves the intent locally and advances the pod before dispatch, then checkpoints the outcome", async () => {
  vi.stubEnv("MODE", "real");
  const storage = sessionStorage();
  const { options } = fixture();
  const counter = await createPodMonotonicCounter(options);
  const world = market.networkedWorld({});
  const dispatch = vi.fn<typeof world.buyProduct>();
  vi.spyOn(market, "networkedWorld").mockReturnValue({ ...world, buyProduct: dispatch });
  const host = await openMarket(storage, options);
  try {
    await host.setMandate(host.mandateDraft(), verified);
    const baseline = (await counter.read())?.value ?? 0;
    expect(baseline).toBeGreaterThan(0);
    dispatch.mockImplementation(async () => {
      const { snapshot } = await storage.load();
      const seal = (snapshot as EngineSnapshot).podCounterSeal;
      if (!seal) throw new Error("Expected a checkpoint seal");
      expect(spendRecords(snapshot)).toEqual([
        expect.objectContaining({
          type: "errand-spend-intent",
          productId: "sticker",
          id: expect.any(String),
        }),
      ]);
      expect(await counter.read()).toMatchObject({
        value: baseline + 1,
        commitment: decodeJwt(seal).commitment,
      });
      return { status: "blocked" };
    });
    await expect(host.tools.buyProduct("sticker")).resolves.toEqual({ status: "blocked" });
    expect(dispatch).toHaveBeenCalledOnce();
    const { snapshot } = await storage.load();
    const [intent, outcome] = spendRecords(snapshot);
    expect(outcome).toMatchObject({
      type: "errand-spend-outcome",
      id: intent?.id,
      outcome: "blocked",
    });
    expect(await counter.read()).toMatchObject({ value: baseline + 2 });
  } finally {
    await host.close();
  }
});

it.each([
  "blocked",
  "uncertain",
] as const)("does not dispatch a spend after a %s intent PUT", async (failure) => {
  vi.stubEnv("MODE", "real");
  const storage = sessionStorage();
  const { options, write, originalWrite } = fixture();
  const world = market.networkedWorld({});
  const dispatch = vi.fn<typeof world.buyProduct>().mockResolvedValue({ status: "blocked" });
  vi.spyOn(market, "networkedWorld").mockReturnValue({ ...world, buyProduct: dispatch });
  const host = await openMarket(storage, options);
  try {
    await host.setMandate(host.mandateDraft(), verified);
    let recordsAtPut: ReturnType<typeof spendRecords> | undefined;
    write.mockImplementation(async (target, data, config) => {
      if (target === url && !recordsAtPut) {
        recordsAtPut = spendRecords((await storage.load()).snapshot);
        if (failure === "uncertain") await originalWrite(target, data, config);
        throw new Error("Unavailable pod response");
      }
      return originalWrite(target, data, config);
    });
    await expect(host.tools.buyProduct("sticker")).rejects.toThrow(POD_UNVERIFIED);
    expect(recordsAtPut).toContainEqual(expect.objectContaining({ type: "errand-spend-intent" }));
    expect(dispatch).not.toHaveBeenCalled();
    expect(spendRecords((await storage.load()).snapshot)).toContainEqual(
      expect.objectContaining({ type: "errand-spend-outcome", outcome: "interrupted" }),
    );
  } finally {
    await host.close();
  }
});

it("allows only one cloned profile to dispatch a spend against the same counter", async () => {
  vi.stubEnv("MODE", "real");
  const storage = sessionStorage();
  const { options, write, originalWrite } = fixture();
  const world = market.networkedWorld({});
  const dispatch = vi.fn<typeof world.buyProduct>().mockResolvedValue({ status: "blocked" });
  vi.spyOn(market, "networkedWorld").mockReturnValue({ ...world, buyProduct: dispatch });
  const first = await openMarket(storage, options);
  await first.setMandate(first.mandateDraft(), verified);
  const second = await openMarket(sessionStorage(await storage.load()), options);
  const ready = deferred();
  let waiting = 0;
  write.mockImplementation(async (target, data, config) => {
    if (target === url && waiting < 2) {
      if (++waiting === 2) ready.resolve();
      await ready.promise;
    }
    return originalWrite(target, data, config);
  });
  try {
    const results = await Promise.allSettled([
      first.tools.buyProduct("sticker"),
      second.tools.buyProduct("sticker"),
    ]);
    expect(waiting).toBe(2);
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(dispatch).toHaveBeenCalledOnce();
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
}, 15_000);

it("reconciles a crash after the intent PUT and before dispatch without replaying it", async () => {
  vi.stubEnv("MODE", "real");
  const storage = sessionStorage();
  const { options } = fixture();
  const world = market.networkedWorld({});
  const dispatch = vi.fn<typeof world.buyProduct>().mockResolvedValue({ status: "blocked" });
  vi.spyOn(market, "networkedWorld").mockReturnValue({ ...world, buyProduct: dispatch });
  const bridge = await createRealPodCounter(options);
  const reserved = deferred();
  const closing = deferred();
  let pause = false;
  const host = await EngineHost.open({
    commit: "test",
    mode: "test-real",
    storage,
    peers: owner,
    podCounter: {
      binding: bridge.binding,
      retire: bridge.retire,
      async request(operation, checkpoint) {
        const status = await bridge.request(operation, checkpoint);
        if (pause && operation === "advance" && status === "in-sync") {
          reserved.resolve();
          await closing.promise;
        }
        return status;
      },
    },
  });
  await host.setMandate(host.mandateDraft(), verified);
  pause = true;
  const attempting = expect(host.tools.buyProduct("sticker")).rejects.toThrow(/closed/);
  await reserved.promise;
  const shuttingDown = host.close();
  closing.resolve();
  await attempting;
  await shuttingDown;
  expect(dispatch).not.toHaveBeenCalled();

  const counter = await createPodMonotonicCounter(options);
  const { snapshot: pending } = await storage.load();
  const seal = (pending as EngineSnapshot).podCounterSeal;
  if (!seal) throw new Error("Expected a checkpoint seal");
  const { pendingIntent, value, commitment } = decodeJwt(seal);
  expect(await counter.read()).toMatchObject({ value, commitment });
  expect(spendRecords(pending)).toEqual([
    expect.objectContaining({ type: "errand-spend-intent", id: pendingIntent }),
  ]);

  const restored = await openMarket(storage, options);
  try {
    expect(restored.counterStatus).toBe("in-sync");
    expect(restored.notices).toContainEqual(expect.stringMatching(/interrupted purchase/));
    expect(spendRecords((await storage.load()).snapshot)).toContainEqual(
      expect.objectContaining({
        type: "errand-spend-outcome",
        id: pendingIntent,
        outcome: "interrupted",
      }),
    );
    expect(await counter.read()).toMatchObject({ value: Number(value) + 1 });
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    await restored.close();
  }
}, 15_000);

it("observes a true first run, initializes after the first durable checkpoint and probes only once", async () => {
  const { options, create, write } = fixture();
  const { request: bridge } = await createRealPodCounter(options);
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
  const { request: bridge } = await createRealPodCounter(options);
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
  const { request: reopened } = await createRealPodCounter({
    ...options,
    storage: { ...options.storage, write: originalWrite },
  });
  expect(await reopened("check", second)).toBe("in-sync");
  expect(await counter.read()).toMatchObject({ value: 2, commitment: second.commitment });
});

it("does not initialize when a saved counter disappears or when a legacy checkpoint exists", async () => {
  const { options, create } = fixture();
  const { request: bridge } = await createRealPodCounter(options);
  expect(await bridge("check", { ...zero, commitment: digest("a") })).toBe("unverifiable");
  expect(await bridge("check", first)).toBe("unverifiable");
  expect(await bridge("advance", first)).toBe("unverifiable");
  expect(create.mock.calls.filter(([, , args]) => args?.exactUrl === url)).toEqual([]);
});

it("stops a restored older signed checkpoint and treats a grafted seal as unverifiable", async () => {
  vi.stubEnv("MODE", "real");
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", "https://shop.example");
  const shop = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ items: [] }));
  vi.stubGlobal("fetch", shop);
  const storage = sessionStorage();
  const { options, write } = fixture();
  const open = async (store = storage) =>
    WorkerHost.open(
      channelWorker((opts) => EngineHost.open({ ...opts, storage: store, peers: owner })),
      { commit: "test", mode: "test-real", podCounter: await createRealPodCounter(options) },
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
  // Even the genuine latest seal cannot authenticate the older ledger it is copied into.
  for (const snapshot of [
    older.snapshot,
    { ...(older.snapshot as EngineSnapshot), podCounterSeal: latestSeal },
  ]) {
    const clone = sessionStorage({ ...older, snapshot });
    const commit = vi.fn(clone.commit);
    const restored = await open({ ...clone, commit });
    try {
      const genuine = snapshot === older.snapshot;
      expect(restored.counterStatus).toBe(genuine ? "local-behind" : "unverifiable");
      expect(restored.stopped).toBe(genuine);
      await expect(restored.tools.buyProduct("sticker")).rejects.toThrow(
        genuine ? POD_ROLLBACK : POD_UNVERIFIED,
      );
      if (genuine)
        await expect(restored.tools.searchProducts("sticker")).rejects.toThrow(POD_ROLLBACK);
      expect(shop).not.toHaveBeenCalled();
      expect(commit).not.toHaveBeenCalled();
      expect(write.mock.calls.filter(([target]) => target === url)).toHaveLength(2);
    } finally {
      await restored.close();
    }
  }
});

it.each([
  "other account and pod",
  "other WebID",
  "other pod",
  "legacy seal",
] as const)("blocks spending with an older saved session and a matching remote record from %s", async (scenario) => {
  vi.stubEnv("MODE", "real");
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", "https://shop.example");
  vi.stubGlobal("fetch", async () => Response.json({ items: [] }));
  const { options } = fixture();
  const storage = sessionStorage();
  const open = async (
    store = storage,
    pod: PodMonotonicCounterOptions = options,
    messages: ToHost[] = [],
  ) =>
    WorkerHost.open(
      channelWorker(
        (opts) => EngineHost.open({ ...opts, storage: store, peers: owner }),
        (message) => messages.push(message),
      ),
      { commit: "test", mode: "test-real", podCounter: await createRealPodCounter(pod) },
    );
  const current = await open();
  await current.setMandate(await current.mandateDraft(), verified);
  const older = await storage.load();
  await current.tools.searchProducts("sticker");
  await current.close();

  const snapshot = older.snapshot as EngineSnapshot;
  if (!snapshot.podCounterSeal) throw new Error("Expected a checkpoint seal");
  const { value, commitment, previous } = decodeJwt(snapshot.podCounterSeal);
  const original = await createPodMonotonicCounter(options);
  expect((await original.read())?.value).toBeGreaterThan(Number(value));
  const legacySeal = await sign(
    snapshot.principal,
    new TextEncoder().encode(JSON.stringify({ value, commitment, previous })),
    "errand-pod-counter+jws",
  );
  const otherRoot =
    scenario === "other pod" || scenario === "other account and pod"
      ? "https://pod.example/bob/"
      : root;
  const otherWriter =
    scenario === "other WebID" || scenario === "other account and pod"
      ? "https://pod.example/bob/profile#me"
      : writer;
  const memory = createMemoryStorage({ root: otherRoot });
  const reads = vi.fn(memory.read);
  const other = {
    storage: { ...memory, read: reads },
    url: new URL("counter.ttl", otherRoot).href,
    writer: otherWriter,
  };
  const counter = await createPodMonotonicCounter(other);
  await counter.probeConditionalWrites();
  const checkpoint = { value: Number(value), commitment: String(commitment) };
  for (let ordinal = 0; ordinal < checkpoint.value; ordinal++) {
    const before = await counter.read();
    await counter.advance(before ?? { value: 0, etag: null }, {
      ...checkpoint,
      value: ordinal + 1,
    });
  }
  expect(await counter.check(checkpoint, { expectedWriter: otherWriter })).toMatchObject({
    status: "in-sync",
  });
  reads.mockClear();
  const messages: ToHost[] = [];
  const restored = await open(
    sessionStorage({
      ...older,
      snapshot: {
        ...snapshot,
        podCounterSeal: scenario === "legacy seal" ? legacySeal : snapshot.podCounterSeal,
      },
    }),
    other,
    messages,
  );
  try {
    expect(restored.counterStatus).toBe("unverifiable");
    expect(restored.stopped).toBe(false);
    await expect(restored.tools.buyProduct("sticker")).rejects.toThrow(POD_UNVERIFIED);
    expect(reads).not.toHaveBeenCalled();
    expect(JSON.stringify(messages)).not.toMatch(/pod\.example|profile/);
  } finally {
    await restored.close();
  }
});

it("blocks spending when the correct pod resource carries another writer's checkpoint", async () => {
  vi.stubEnv("MODE", "real");
  const { options, originalWrite } = fixture();
  const storage = sessionStorage();
  const host = await openMarket(storage, options);
  await host.setMandate(host.mandateDraft(), verified);
  await host.close();
  const counter = await createPodMonotonicCounter(options);
  const remote = await counter.read();
  if (!remote) throw new Error("Expected a counter record");
  const forged = createMemoryStorage({ root });
  const other = await createPodMonotonicCounter({
    ...options,
    storage: forged,
    writer: `${root}other#me`,
  });
  await other.probeConditionalWrites();
  for (let ordinal = 0; ordinal < remote.value; ordinal++) {
    await other.advance((await other.read()) ?? { value: 0, etag: null }, {
      value: ordinal + 1,
      commitment: remote.commitment,
    });
  }
  const body = await (await forged.read(url)).text();
  await originalWrite(url, body, { ifMatch: remote.etag, contentType: "text/turtle" });
  expect(await counter.check(remote)).toMatchObject({ status: "in-sync" });

  const restored = await openMarket(storage, options);
  try {
    expect(restored.counterStatus).toBe("unverifiable");
    await expect(restored.tools.buyProduct("sticker")).rejects.toThrow(POD_UNVERIFIED);
  } finally {
    await restored.close();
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
    { commit: "test", mode: "test-real", podCounter: await createRealPodCounter(options) },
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
    podCounter: await createRealPodCounter(options),
  });
  try {
    await host.setMandate(host.mandateDraft(), verified);
    expect(host.counterStatus).toBe("in-sync");
    read.mockRejectedValueOnce(new Error("Private pod error"));
    await expect(host.tools.buyProduct("sticker")).rejects.toThrow(POD_UNVERIFIED);
    expect(host.counterStatus).toBe("unverifiable");
    await expect(host.tools.buyProduct("sticker")).resolves.toMatchObject({ status: "blocked" });
    expect(host.counterStatus).toBe("in-sync");
  } finally {
    await host.close();
  }
});

// Review finding M5 on #845: a cleared browser or a second device was locked out for good.
it("retires the pod's session only for a fresh browser and stops every older copy", async () => {
  const { options } = fixture();
  const { request: old } = await createRealPodCounter(options);
  const unused = await createRealPodCounter(options);
  expect(await unused.request("check", zero)).toBe("missing");
  // Nothing to retire while the pod has no record.
  await expect(unused.retire()).resolves.toBeUndefined();
  expect(await old("check", zero)).toBe("missing");
  expect(await old("advance", first)).toBe("in-sync");
  expect(await old("advance", second)).toBe("in-sync");

  const fresh = await createRealPodCounter(options);
  // Retiring requires a fresh browser that has just been found behind the pod.
  await expect(fresh.retire()).resolves.toBeUndefined();
  expect(await fresh.request("check", zero)).toBe("local-behind");
  const retired = await fresh.retire();
  expect(retired).toEqual({
    value: 3,
    commitment: expect.stringMatching(/^sha-256:[0-9a-f]{64}$/),
    previous: second.commitment,
  });
  if (!retired) throw new Error("Expected a retired checkpoint");
  expect(retired.commitment).not.toBe(second.commitment);
  await expect(fresh.retire()).resolves.toBeUndefined();
  expect(await fresh.request("check", retired)).toBe("in-sync");
  const next = { value: 4, commitment: digest("4"), previous: retired.commitment };
  expect(await fresh.request("advance", next)).toBe("in-sync");

  // The old session can never continue: its record is now behind the pod.
  expect(await old("check", second)).toBe("local-behind");
  const reopened = await createRealPodCounter(options);
  expect(await reopened.request("check", second)).toBe("local-behind");
  await expect(reopened.retire()).resolves.toBeUndefined();
});

// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
it("only retires the session seen when the browser asked for confirmation", async () => {
  const { options } = fixture();
  const { request: old } = await createRealPodCounter(options);
  expect(await old("check", zero)).toBe("missing");
  expect(await old("advance", first)).toBe("in-sync");
  const fresh = await createRealPodCounter(options);
  expect(await fresh.request("check", zero)).toBe("local-behind");
  // This happens while the person is still reading the warning.
  expect(await old("advance", second)).toBe("in-sync");
  await expect(fresh.retire()).resolves.toBeUndefined();
  await expect(fresh.retire()).resolves.toBeUndefined();
  expect(await old("check", second)).toBe("in-sync");
});

it("refuses to retire when another session advances the pod first", async () => {
  const { options, write, originalWrite } = fixture();
  const { request: old } = await createRealPodCounter(options);
  expect(await old("check", zero)).toBe("missing");
  expect(await old("advance", first)).toBe("in-sync");
  const fresh = await createRealPodCounter(options);
  expect(await fresh.request("check", zero)).toBe("local-behind");
  let raced = false;
  write.mockImplementation(async (target, data, config) => {
    if (target === url && !raced) {
      raced = true;
      // The old session's advance lands between the retirement's read and its write.
      expect(await old("advance", second)).toBe("in-sync");
    }
    return originalWrite(target, data, config);
  });
  await expect(fresh.retire()).resolves.toBeUndefined();
  expect(await old("check", second)).toBe("in-sync");
});

it("requires fresh consent after a replacement at the same counter value", async () => {
  const { options, originalWrite } = fixture();
  const old = await createRealPodCounter(options);
  expect(await old.request("check", zero)).toBe("missing");
  expect(await old.request("advance", first)).toBe("in-sync");
  const fresh = await createRealPodCounter(options);
  expect(await fresh.request("check", zero)).toBe("local-behind");
  const current = await options.storage.read(url);
  const pod = await createPodMonotonicCounter(options);
  const before = await pod.read();
  if (!before) throw new Error("Expected a counter record");
  await originalWrite(url, await current.text(), {
    ifMatch: before.etag,
    contentType: "text/turtle",
  });
  await expect(fresh.retire()).resolves.toBeUndefined();
  expect(await old.request("check", first)).toBe("in-sync");
});

it("lets a browser with no saved session discard the pod's session explicitly", async () => {
  vi.stubEnv("MODE", "real");
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", "https://shop.example");
  const shop = vi.fn<typeof fetch>(async () => Response.json({ items: [] }));
  vi.stubGlobal("fetch", shop);
  const storage = sessionStorage();
  const { options } = fixture();
  const counter = await createPodMonotonicCounter(options);
  const open = async (store = storage, records = memoryRecords()) =>
    WorkerHost.open(
      channelWorker((opts) =>
        EngineHost.open({ ...opts, storage: store, peers: owner, testRealTransaction: records }),
      ),
      { commit: "test", mode: "test-real", podCounter: await createRealPodCounter(options) },
    );
  const current = await open();
  try {
    await current.setMandate(await current.mandateDraft(), verified);
    await current.markLiveUsed();
    await current.tools.searchProducts("sticker");
    expect(current.podSessionDiscardable).toBe(false);
    await expect(current.discardPodSession()).rejects.toThrow();
  } finally {
    await current.close();
  }
  const before = (await counter.read())?.value ?? 0;
  expect(before).toBeGreaterThan(0);

  const fresh = await open(sessionStorage());
  try {
    expect(fresh.counterStatus).toBe("local-behind");
    expect(fresh.stopped).toBe(true);
    expect(fresh.podSessionDiscardable).toBe(true);
    await fresh.discardPodSession();
    expect(fresh.counterStatus).toBe("in-sync");
    expect(fresh.stopped).toBe(false);
    expect(fresh.podSessionDiscardable).toBe(false);
    const afterDiscard = (await counter.read())?.value ?? 0;
    expect(afterDiscard).toBeGreaterThan(before);
    await fresh.setMandate(await fresh.mandateDraft(), verified);
    await fresh.tools.searchProducts("sticker");
    expect(fresh.counterStatus).toBe("in-sync");
    expect((await counter.read())?.value).toBeGreaterThan(afterDiscard);
  } finally {
    await fresh.close();
  }

  // The discarded session stays stopped and cannot discard the newer one in turn.
  const old = await open();
  try {
    expect(old.counterStatus).toBe("local-behind");
    expect(old.podSessionDiscardable).toBe(false);
    await expect(old.discardPodSession()).rejects.toThrow();
    await expect(old.tools.searchProducts("sticker")).rejects.toThrow(POD_ROLLBACK);
  } finally {
    await old.close();
  }
}, 20_000);

// The page promises that the old session's test wallet and unfinished test payments are not
// carried over. The code left both in this browser, and the new session picked them up.
describe("the test wallet of a discarded session", () => {
  const old = new Uint8Array(32).fill(7);
  const saved = () =>
    new Map<string, unknown>([
      ["x402:wallet", old],
      ["x402:order:1", { reservation: { orderId: "1" }, revision: 0 }],
      ["x402:quote:1", {}],
      ["x402:once:1", "1"],
      ["x402:due:1", "1"],
      ["x402:accepted:1", "1"],
      ["another-record", "kept"],
    ]);

  async function behind(records: TestRealTransaction) {
    vi.stubEnv("MODE", "real");
    vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", "https://shop.example");
    vi.stubEnv("VITE_ERRAND_RPC_URL", "https://rpc.example");
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json({}, { status: 503 })),
    );
    const { options } = fixture();
    const { request } = await createRealPodCounter(options);
    expect(await request("check", zero)).toBe("missing");
    expect(await request("advance", first)).toBe("in-sync");
    const host = await EngineHost.open({
      commit: "test",
      mode: "test-real",
      storage: sessionStorage(),
      peers: owner,
      testRealTransaction: records,
      podCounter: await createRealPodCounter(options),
    });
    expect(host.podSessionDiscardable).toBe(true);
    return host;
  }

  it("is cleared with its unfinished payments, and a new one is made", async () => {
    const table = saved();
    const host = await behind(memoryRecords(table));
    try {
      await host.discardPodSession();
      expect(host.counterStatus).toBe("in-sync");
      await vi.waitFor(() => expect(host.wallet?.address).toMatch(/^0x/));
      expect(host.wallet?.address).not.toBe(addressFromKey(old));
      expect(host.wallet?.address).toBe(addressFromKey(table.get("x402:wallet") as Uint8Array));
      expect([...table.keys()].sort()).toEqual(["another-record", "x402:wallet"]);
    } finally {
      await host.close();
    }
  });

  it("is kept, with the old session, when it cannot be cleared", async () => {
    const table = saved();
    const working = memoryRecords(table);
    let broken = true;
    const host = await behind((mode, run) =>
      broken
        ? Promise.reject(new Error("Test payment storage is unavailable."))
        : working(mode, run),
    );
    try {
      await expect(host.discardPodSession()).rejects.toThrow("storage is unavailable");
      expect(host.podSessionDiscardable).toBe(true);
      expect(host.stopped).toBe(true);
      expect(table).toEqual(saved());
      broken = false;
      await host.discardPodSession();
      expect(host.counterStatus).toBe("in-sync");
      expect(table.has("x402:order:1")).toBe(false);
    } finally {
      await host.close();
    }
  });
});
