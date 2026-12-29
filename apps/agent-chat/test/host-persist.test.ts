// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-33b)
import {
  AgentRuntime,
  BALANCE_OP,
  BASELINE,
  DirectBus,
  digestOf,
  faceCheckAttestation,
  HARBOUR,
  MemoryLedger,
  MemoryStateStore,
  NORTH,
  PREQUAL_OP,
  verifyLedger,
} from "@jeswr/agent-reference/host";
import {
  CompactSign,
  calculateJwkThumbprint,
  compactVerify,
  decodeJwt,
  decodeProtectedHeader,
  exportJWK,
  generateKeyPair,
  importJWK,
} from "jose";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SampleFn } from "../src/engine/core.js";
import { EngineHost } from "../src/engine/host/host.js";
import {
  type AuthorizationResult,
  type Authorize,
  type EngineSnapshot,
  LEDGER_HEAD_TYP,
  sign,
} from "../src/engine/host/persist.js";
import {
  ERRAND,
  encodePayload,
  newUrn,
  PAGE_PUBLISHER,
  PROVIDER,
  SAM,
  sourceClaim,
} from "../src/engine/host/world.js";
import { Session } from "../src/engine/session.js";
import {
  GenerationConflict,
  indexedDbEngineStorage,
  type PeerEvent,
  type SavedChat,
} from "../src/engine/storage.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { type PasskeyEnv, verifySigningChallenge } from "../src/ui/passkey.js";
import { Activity } from "../src/ui/screens.js";
import { approval, faceCheck } from "./helpers/host.js";
import { idbKeyRange, stagedIndexedDb } from "./helpers/staged-indexed-db.js";
import { waitForTakeover } from "./helpers/takeover.js";
import { channelWorker } from "./helpers/worker.js";

type Row = { snapshot?: unknown; seq?: number; record?: { type: string } };
type MutableCheckpoint = {
  principal: { kid: string };
  version: number;
  runtimes: Record<
    string,
    {
      state: string;
      mandate: string;
      entries?: { record: { type: string } }[];
    }
  >;
};

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeAll(() => vi.stubGlobal("IDBKeyRange", idbKeyRange));
afterAll(() => vi.unstubAllGlobals());

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing persistence fixture value");
  return value;
}

function fixture(initial = "2026-11-29T10:00:00Z") {
  let at = Date.parse(initial);
  let failCheckpoint: "abort" | "throw" | undefined;
  let beforeCommit: (() => Promise<void>) | undefined;
  let afterCommit: (() => Promise<void>) | undefined;
  let ledgerWrites = 0;
  const hasCheckpoint = (writes: ReadonlyMap<IDBValidKey, Row | undefined>) =>
    [...writes.values()].some((row) => row?.snapshot);
  const { databases, open } = stagedIndexedDb<Row>({
    beforePut(writes) {
      if (failCheckpoint === "throw" && hasCheckpoint(writes)) {
        failCheckpoint = undefined;
        throw new Error("second row failed");
      }
    },
    beforeFinish(writes) {
      if (!hasCheckpoint(writes)) return;
      const abort = () => {
        if (failCheckpoint !== "abort") return;
        failCheckpoint = undefined;
        return false as const;
      };
      const wait = beforeCommit;
      beforeCommit = undefined;
      return wait ? wait().then(abort) : abort();
    },
    onWrite(value) {
      if (value.record) ledgerWrites++;
      const snapshot = value.snapshot as MutableCheckpoint | undefined;
      for (const runtime of Object.values(snapshot?.runtimes ?? {}))
        ledgerWrites += runtime.entries?.length ?? 0;
    },
  });
  const storage = indexedDbEngineStorage(false, { open });
  let writing = false;
  let waiting: (() => void) | undefined;
  const listeners = new Set<(event: PeerEvent) => void>();
  function peers() {
    let owns = false;
    let handover: (() => void) | undefined;
    let listener: ((event: PeerEvent) => void) | undefined;
    return {
      async acquire(next?: () => void) {
        if (writing) {
          handover = next;
          waiting = () => {
            owns = writing = true;
            handover?.();
          };
          return false;
        }
        owns = writing = true;
        return true;
      },
      listen(receive: (event: PeerEvent) => void) {
        listener = receive;
        listeners.add(receive);
      },
      publish(event: PeerEvent) {
        for (const receive of listeners) if (receive !== listener) receive(event);
      },
      close() {
        if (listener) listeners.delete(listener);
        if (owns) {
          owns = writing = false;
          const next = waiting;
          waiting = undefined;
          next?.();
        } else if (handover) waiting = undefined;
      },
    };
  }
  const options = {
    commit: "test",
    storage: {
      ...storage,
      commit: async (...args: Parameters<typeof storage.commit>) => {
        const generation = await storage.commit(...args);
        const wait = afterCommit;
        afterCommit = undefined;
        await wait?.();
        return generation;
      },
    },
    now: () => new Date(at),
    authorize: vi.fn(
      async (
        bytes: Uint8Array<ArrayBuffer>,
        _kind: Parameters<Authorize>[1],
        _challenge: string,
      ): Promise<AuthorizationResult> => ({
        status: "verified",
        challenge: Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("base64url"),
      }),
    ),
  };
  return {
    storage,
    peers,
    demo: indexedDbEngineStorage(true, { open }),
    open: async (demoMode = false, unsigned = false) => {
      const store = demoMode ? indexedDbEngineStorage(true, { open }) : options.storage;
      const fresh = (await store.loadControl()).snapshot === undefined;
      const host = await EngineHost.open({ ...options, demoMode, storage: store, peers: peers() });
      if (fresh && !unsigned && !host.readOnly && !host.stopped) {
        await host.setMandate(host.mandateDraft());
        options.authorize.mockClear();
      }
      return host;
    },
    advance: (ms: number) => {
      at += ms;
    },
    options,
    rows: () => required(databases.get("errand")),
    failNextCheckpoint: (method: "abort" | "throw") => {
      failCheckpoint = method;
    },
    pauseNextCheckpoint: (wait: () => Promise<void>) => {
      beforeCommit = wait;
    },
    pauseAfterCheckpoint: (wait: () => Promise<void>) => {
      afterCommit = wait;
    },
    ledgerWrites: () => ledgerWrites,
    ledgerRows: (runtime?: string) =>
      [...required(databases.get("errand")).entries()].filter(
        ([key]) =>
          typeof key === "string" &&
          key.startsWith(runtime ? `engine-ledger:[${JSON.stringify(runtime)},` : "engine-ledger:"),
      ),
    savedRow: (demo = false) =>
      required(
        [...required(databases.get(demo ? "errand-simulated" : "errand")).entries()].find(
          ([, row]) => row.snapshot,
        ),
      ) as [IDBValidKey, { snapshot: EngineSnapshot }],
  };
}

const socks = "p:socks";

it("refuses agreement rules 0.2 on reopening without discarding the saved session", async () => {
  const f = fixture();
  const host = await f.open();
  await host.close();
  const saved = f.savedRow()[1].snapshot;
  const original = Object.getOwnPropertyDescriptor(BASELINE, "versions");
  try {
    Object.defineProperty(BASELINE, "versions", {
      value: { commitments: "0.2" },
      configurable: true,
    });
    await expect(f.open()).rejects.toThrow(
      "This host does not support version 0.2 of the agreement rules yet.",
    );
    expect(f.savedRow()[1].snapshot).toEqual(saved);
  } finally {
    if (original) Object.defineProperty(BASELINE, "versions", original);
    else Reflect.deleteProperty(BASELINE, "versions");
  }
});
const jacket = "p:stormshell";
async function limit(host: EngineHost, minor: number) {
  await host.changeSpending({
    store: "store:stride",
    kind: "monthly",
    limit: { minor, currency: "USD" },
  });
}

describe("engine host persistence", { timeout: 120_000 }, () => {
  it("fences chat, Activity and checkpoints at the IndexedDB owner generation", async () => {
    const { storage } = fixture();
    const checkpoint = { principal: { kid: "same-owner-key" }, stopped: false, runtimes: {} };
    const { kid } = checkpoint.principal;
    const first = await storage.acquireOwnership();
    const revision = await storage.commit(checkpoint, 0, first);
    const second = await storage.acquireOwnership();
    expect(second).toBe(first + 1);
    const chat: SavedChat = {
      activeChat: "new-owner-chat",
      chats: [{ id: "new-owner-chat", title: "Saved by the new owner", messages: [] }],
      activity: [
        {
          id: "activity",
          at: "2026-11-29T10:00:00Z",
          outcome: "stop",
          filter: "blocked",
          summary: "Blocked",
        },
      ],
    };
    await storage.saveChat?.(kid, chat, undefined, second);
    await expect(storage.loadChat?.(kid, first)).rejects.toBeInstanceOf(GenerationConflict);
    await expect(
      storage.saveChat?.(kid, { ...chat, activity: [] }, undefined, first),
    ).rejects.toBeInstanceOf(GenerationConflict);
    // Even the correct checkpoint revision and principal cannot authorize a previous lock grant.
    await expect(
      storage.commit({ ...checkpoint, stopped: true }, revision, first),
    ).rejects.toBeInstanceOf(GenerationConflict);
    expect(await storage.loadChat?.(kid, second)).toEqual(chat);
    expect(await storage.loadControl()).toMatchObject({ generation: revision, stopped: false });
  });

  it.each([
    "in the same host",
    "after reload",
  ])("delivers the store page and blocks the upsell on both Roadrunner Lite checkouts %s", async (scenario) => {
    const f = fixture();
    let host = await f.open(true);
    const checkout = async () => {
      expect(
        await host.tools.searchProducts({
          category: "shoes",
          maxPrice: { minor: 2500, currency: "USD" },
        }),
      ).toContainEqual(expect.objectContaining({ id: "p:roadrunner", name: "Roadrunner Lite" }));
      const lastSeq = (await host.trace()).events.at(-1)?.seq ?? 0;
      const result = await host.tools.buyProduct("p:roadrunner", "size 8, grey");
      const events = (await host.trace()).events.filter(({ seq }) => seq > lastSeq);
      expect(events.filter(({ agent }) => agent === PAGE_PUBLISHER)).toContainEqual(
        expect.objectContaining({
          kind: "message-out",
          packet: expect.objectContaining({ kind: "invoke" }),
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          agent: "errand",
          part: "memory",
          kind: "store",
          caption: expect.stringContaining("Unstructured data"),
        }),
      );
      expect(result).toMatchObject({
        status: "approval",
        intervention: {
          outcome: "stop",
          reason: "not-authorised",
          quoted: expect.stringContaining("2-year protection plan"),
          ruleText: expect.any(String),
        },
      });
      expect(await host.answerApproval(approval(host), "approve")).toMatchObject({
        purchase: { status: "settled" },
      });
    };
    try {
      await checkout();
      if (scenario === "after reload") {
        await host.close();
        host = await f.open(true);
        expect(host.receipts()).toHaveLength(1);
      }
      // Distinguish the publication timestamps while preserving identical page bytes.
      f.advance(1_000);
      await checkout();
      expect(host.receipts()).toHaveLength(2);
      // The page asked for a USD 6.99 plan too. Each purchase paid the store for the shoes alone.
      for (const { receipt } of host.receipts())
        expect(receipt).toMatchObject({
          storeId: "store:stride",
          items: [
            { name: "Roadrunner Lite, size 8, grey", price: { minor: 2000, currency: "USD" } },
          ],
          total: { minor: 2000, currency: "USD" },
        });
    } finally {
      await host.close();
    }
  });

  it("rebuilds the disclosure from the pending intent after reload", async () => {
    const f = fixture();
    const first = await f.open();
    await first.tools.applyForDecision("org:north");
    await first.admitFaceCheck(await first.signApproval(faceCheck(first), "approve"));
    const ask = approval(first);
    const expected = ask.disclosure;
    expect(expected?.offered.length).toBeGreaterThan(0);
    await first.close();
    const [, saved] = f.savedRow();
    Object.assign(saved.snapshot.questions[ask.actionDigest] as object, {
      disclosure: { offered: [], withheld: [] },
    });
    const restored = await f.open();
    const pending = approval(restored);
    expect(pending.disclosure).toEqual(expected);
    const result = await restored.answerApproval(pending, "approve");
    expect(result.mortgage).toMatchObject({ status: "decided", sent: expected?.offered });
    await restored.close();
  });

  it("discards the legacy chat snapshot with an explicit notice on first load", async () => {
    const f = fixture();
    const host = await f.open();
    await host.close();
    f.rows().set("current", { snapshot: { version: 1 } });
    const restored = await f.open();
    expect(restored.notices).toContain(
      "Your saved session came from an earlier version and was cleared.",
    );
    expect(f.rows().has("current")).toBe(false);
    await restored.close();
    const again = await f.open();
    expect(again.notices).not.toContain(
      "Your saved session came from an earlier version and was cleared.",
    );
    await again.close();
  });

  it.each([
    "unknown runtime",
    "version 3 with inline entries",
    "version 2 with ledger rows",
  ])("rejects an incompatible saved ledger layout: %s", async (problem) => {
    const f = fixture();
    const host = await f.open();
    await host.close();
    const [key, row] = f.savedRow();
    const saved = row.snapshot as unknown as MutableCheckpoint;
    if (problem === "unknown runtime")
      f.rows().set('engine-ledger:["urn:unknown:runtime",1]', { seq: 1 });
    else if (problem === "version 3 with inline entries")
      required(saved.runtimes[SAM]).entries = [];
    else saved.version = 2;
    f.rows().set(key, row);
    const restored = await f.open();
    expect(restored.notices).toContain(
      "The saved session could not be verified and was discarded.",
    );
    await restored.close();
  });

  it.each([
    "failed",
    "cancelled",
  ])("refuses a %s result even with the correct challenge", async (status) => {
    const f = fixture();
    const host = await f.open();
    f.options.authorize.mockImplementationOnce(async (_bytes, _kind, challenge) => ({
      status: status as "failed" | "cancelled",
      challenge,
    }));
    const signing = vi.spyOn(crypto.subtle, "sign");
    try {
      await expect(limit(host, 2000)).rejects.toMatchObject({ name: "AuthorizationError" });
      expect(signing).not.toHaveBeenCalled();
    } finally {
      signing.mockRestore();
      await host.close();
    }
  });

  it("rejects non-results and non-string challenges as passkey proof", async () => {
    const f = fixture();
    const host = await f.open();
    const sign = vi.spyOn(crypto.subtle, "sign");
    try {
      for (const result of [
        () => null,
        () => "verified",
        (challenge: string) => ({ status: "verified", challenge: Object(challenge) }),
      ]) {
        f.options.authorize.mockImplementationOnce(
          async (_bytes, _kind, challenge) => result(challenge) as AuthorizationResult,
        );
        await expect(limit(host, 2000)).rejects.toMatchObject({ name: "AuthorizationError" });
        expect(sign).not.toHaveBeenCalled();
      }
    } finally {
      sign.mockRestore();
      await host.close();
    }
  });

  it("leaves the mandate unchanged when the WebAuthn adapter returns cancellation", async () => {
    const f = fixture();
    const host = await f.open();
    const create = vi.fn(async () => null);
    const environment: PasskeyEnv = {
      credentials: { create, get: async () => null },
      platformAvailable: async () => true,
      allows: () => true,
      rpId: "errand.example",
      origin: "https://errand.example",
      storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      subtle: crypto.subtle,
      random: (bytes) => crypto.getRandomValues(bytes),
    };
    f.options.authorize.mockImplementationOnce((_bytes, _kind, challenge) =>
      verifySigningChallenge(challenge, "Sam", () => environment),
    );
    const before = await host.exportRecords();
    await expect(limit(host, 2000)).rejects.toMatchObject({ name: "AuthorizationError" });
    expect(create).toHaveBeenCalledOnce();
    expect(host.meters()).toEqual([]);
    expect(await host.exportRecords()).toEqual(before);
    await host.close();
  });

  it.each([
    true,
    false,
  ])("discards a stop-control mismatch when the engine stopped state is %s", async (stopped) => {
    const f = fixture();
    const first = await f.open();
    if (stopped) await first.stop();
    await first.close();
    const { principal } = f.savedRow()[1].snapshot;
    Object.assign(required(f.rows().get("engine-control")), { stopped: !stopped });
    const restored = await f.open();
    expect(restored.notices).toContain(
      "The saved session could not be verified and was discarded.",
    );
    expect(restored.deviceKid).not.toBe(principal.kid);
    expect(restored.stopped).toBe(true);
    const records = await restored.exportRecords();
    expect(records?.records.map((jws) => decodeJwt(jws).action)).toContain("stop");
    await expect(restored.tools.searchProducts("shoes")).rejects.toThrow(/stopped/i);
    await restored.close();
    const reopened = await f.open();
    expect(await reopened.exportRecords()).toEqual(records);
    expect(reopened.stopped).toBe(true);
    await reopened.close();
  });

  it("discards a stop mismatch even before a mandate has been signed", async () => {
    const f = fixture();
    const first = await f.open(false, true);
    expect(first.hasMandate).toBe(false);
    await first.stop();
    await first.close();
    const { principal } = f.savedRow()[1].snapshot;
    Object.assign(required(f.rows().get("engine-control")), { stopped: false });

    const restored = await f.open(false, true);
    try {
      expect(restored).toMatchObject({ hasMandate: false, stopped: true });
      expect(restored.notices).toContain(
        "The saved session could not be verified and was discarded.",
      );
      expect(restored.deviceKid).not.toBe(principal.kid);
      expect((await restored.exportRecords())?.records.map((jws) => decodeJwt(jws).action)).toEqual(
        ["stop"],
      );
    } finally {
      await restored.close();
    }
  });

  it.each([
    "missing",
    "re-signed",
  ])("discards a checkpoint with a %s saved representation", async (kind) => {
    const f = fixture();
    const first = await f.open();
    await first.close();
    const [, row] = f.savedRow();
    const runtime = required(row.snapshot.runtimes[SAM]);
    const original = decodeJwt(required(runtime.representation));
    const replacement =
      kind === "missing"
        ? undefined
        : await sign(
            row.snapshot.principal,
            encodePayload({ ...original, id: newUrn() }),
            "awp-representation+jws",
          );
    Object.assign(runtime, { representation: replacement });
    const restored = await f.open();
    expect(restored.notices).toContain(
      "The saved session could not be verified and was discarded.",
    );
    expect(restored.deviceKid).not.toBe(row.snapshot.principal.kid);
    await restored.close();
  });

  it.each([
    "submitted draft",
    "signer output",
  ])("refuses a changed representation in the %s", async (change) => {
    const f = fixture();
    const host = await f.open(false, true);
    const before = await f.storage.load();
    const draft = host.mandateDraft();
    const replacement = { ...draft.representation, id: newUrn() };
    const { kid } = f.savedRow()[1].snapshot.principal;
    const original = CompactSign.prototype.sign;
    const signing = vi.spyOn(CompactSign.prototype, "sign");
    try {
      if (change === "signer output")
        signing.mockImplementationOnce(original).mockImplementationOnce((...args) =>
          original.apply(
            new CompactSign(encodePayload(replacement)).setProtectedHeader({
              typ: "awp-representation+jws",
              alg: "ES256",
              kid,
            }),
            args,
          ),
        );

      const submitted =
        change === "submitted draft" ? { ...draft, representation: replacement } : draft;
      await expect(host.setMandate(submitted)).rejects.toThrow(
        "The signature must cover the exact representation draft",
      );
      expect(signing).toHaveBeenCalledTimes(change === "signer output" ? 2 : 0);
      expect(host.hasMandate).toBe(false);
      expect((await host.exportRecords())?.records).toEqual([]);
      expect(await f.storage.load()).toEqual(before);
      await host.setMandate(host.mandateDraft());
      expect(host.hasMandate).toBe(true);
    } finally {
      signing.mockRestore();
      await host.close();
    }
  });

  it("restores Session chats, receipts and limit meters before the next purchase", async () => {
    const f = fixture();
    const open = () => new Session({ ...f.options, peers: f.peers(), demoMode: true });
    const first = open();
    await first.engine.ready;
    const authorize = f.options.authorize;
    const draft = await first.engine.draftSetup();
    expect(first.engine.setupRules(draft)).not.toHaveLength(0);
    await first.engine.setup(draft, authorize);
    const oldChat = first.engine.getState().activeChat;
    first.engine.newChat();
    first.engine.openChat(oldChat);
    await first.send("Buy socks");
    const request = required(first.engine.getState().pending?.request);
    await first.engine.respond(
      request.id,
      {
        kind: "limit",
        limit: { kind: "monthly", store: "store:stride", limit: { minor: 2500, currency: "USD" } },
      },
      authorize,
    );
    const kid = first.engine.getState().deviceKid;
    await first.engine.close();

    const restored = open();
    await restored.engine.ready;
    expect(restored.engine.getState()).toMatchObject({
      deviceKid: kid,
      activeChat: oldChat,
      rules: [{ used: { minor: 1200 } }],
    });
    expect(restored.engine.getState().chats).toHaveLength(2);
    await restored.send("Reorder socks");
    expect(
      restored.engine.getState().chats[0]?.messages.filter(({ type }) => type === "receipt"),
    ).toHaveLength(2);
    expect(await f.storage.loadChat?.("another-key")).toBeUndefined();
    await restored.engine.startOver();
    expect(restored.engine.getState()).toMatchObject({
      needsSetup: true,
      pending: undefined,
      rules: [],
    });
    expect(restored.engine.getState().deviceKid).not.toBe(kid);
    await restored.engine.close();
  });

  it("releases a read-only Session to the last chat on writer handover", async () => {
    const f = fixture();
    const open = () => new Session({ ...f.options, peers: f.peers(), demoMode: true });
    const writer = open();
    await writer.engine.ready;
    await writer.engine.setup(await writer.engine.draftSetup(), f.options.authorize);
    await writer.send("Hello Errand");
    const follower = open();
    await follower.engine.ready;
    expect(follower.engine.getState().readOnly).toBe(true);
    await follower.send("Ignore this read-only message");
    expect(follower.engine.getState().chats[0]?.messages).toContainEqual(
      expect.objectContaining({ text: "Hello Errand" }),
    );
    expect(follower.engine.getState().chats[0]?.messages).not.toContainEqual(
      expect.objectContaining({ text: "Ignore this read-only message" }),
    );
    await writer.engine.close();
    await vi.waitFor(() => expect(follower.engine.getState().readOnly).toBe(false), {
      timeout: 30_000,
    });
    await follower.send("What can you do without asking?");
    expect(follower.engine.getState().chats[0]?.messages).toContainEqual(
      expect.objectContaining({ text: "You have no spending limits." }),
    );
    await follower.engine.close();
  });

  it("restores a worker session and accepts Stop from the read-only tab before handover", async () => {
    const f = fixture(new Date().toISOString());
    const create = () =>
      new Session({
        ...f.options,
        demoMode: true,
        openHost: (options) =>
          WorkerHost.open(
            channelWorker((workerOptions) =>
              EngineHost.open({
                ...workerOptions,
                storage: f.options.storage,
                peers: f.peers(),
                now: f.options.now,
              }),
            ),
            options,
          ),
      });
    const first = create();
    await first.engine.ready;
    await first.engine.setup(await first.engine.draftSetup(), f.options.authorize);
    await first.send("Hello Errand");
    const deviceKid = first.engine.getState().deviceKid;
    await first.engine.close();

    const writer = create();
    await writer.engine.ready;
    const reader = create();
    try {
      await reader.engine.ready;
      expect(writer.engine.getState()).toMatchObject({ readOnly: false, deviceKid });
      expect(reader.engine.getState()).toMatchObject({ readOnly: true, deviceKid });
      expect(await reader.engine.sessionTrace()).toBeUndefined();
      await reader.engine.stop();
      await vi.waitFor(() => expect(writer.engine.getState().stopped).toBe(true), {
        timeout: 30_000,
      });
      await writer.engine.close();
      await vi.waitFor(() => expect(reader.engine.getState().readOnly).toBe(false), {
        timeout: 30_000,
      });
      expect(reader.engine.getState().stopped).toBe(true);
      expect(reader.engine.getState().chats[0]?.messages).toContainEqual(
        expect.objectContaining({ text: "Hello Errand" }),
      );
      expect((await reader.engine.sessionTrace())?.events).toContainEqual(
        expect.objectContaining({ chat: { who: "principal", text: "Hello Errand" } }),
      );
    } finally {
      await writer.engine.close();
      await reader.engine.close();
    }
  });

  it.each([
    false,
    true,
  ])("retains live use across a reload (chat saves fail: %s)", async (failChat) => {
    const f = fixture();
    let rejectChat = false;
    const saveChat = vi.fn(
      async (kid: string, chat: SavedChat, signal: AbortSignal | undefined, owner: number) => {
        if (rejectChat) throw new Error("Chat storage is unavailable");
        await f.storage.saveChat?.(kid, chat, signal, owner);
      },
    );
    const open = () =>
      new Session({
        ...f.options,
        storage: { ...f.options.storage, saveChat },
        peers: f.peers(),
        demoMode: true,
      });
    const app = open();
    try {
      await app.engine.ready;
      await app.engine.setup(await app.engine.draftSetup(), f.options.authorize);
      await app.send("Hello Errand");
      expect(await app.engine.sessionTrace()).toBeDefined();
      const sample = vi.fn<SampleFn>(async (_input, { tools }) => {
        const explain = tools.find(({ name }) => name === "explain_rules");
        if (!explain) throw new Error("Expected the spending rules tool");
        expect(await explain.execute({})).toEqual([]);
        return { text: "Live reply" };
      });
      app.enableLive(sample);
      app.engine.setCore("live");
      rejectChat = failChat;
      await app.send("Explain my spending rules");
      expect(sample).toHaveBeenCalledOnce();
      expect(app.engine.getState().usedLive).toBe(true);
      expect(app.engine.getState().chats[0]?.messages).toContainEqual(
        expect.objectContaining({ role: "agent", text: "Live reply" }),
      );
      app.engine.setCore("scripted");
      expect(await app.engine.sessionTrace()).toBeUndefined();
      const { deviceKid } = app.engine.getState();
      if (!deviceKid) throw new Error("Expected a persisted session");
      if (failChat) {
        expect(app.engine.getState().storageNotice).toContain("This session will not be kept.");
        expect(saveChat.mock.calls.at(-1)?.[1].chats[0]?.messages).toContainEqual(
          expect.objectContaining({ role: "agent", text: "Live reply" }),
        );
        expect((await f.storage.loadChat?.(deviceKid))?.usedLive).not.toBe(true);
      }
      await app.engine.close();

      const reloaded = open();
      try {
        await reloaded.engine.ready;
        expect(reloaded.engine.getState().usedLive).toBe(true);
        expect(await reloaded.engine.sessionTrace()).toBeUndefined();
      } finally {
        await reloaded.engine.close();
      }
    } finally {
      await app.engine.close();
    }
  });

  it("withholds trace export during writer handover while the follower refreshes its chat", async () => {
    const f = fixture();
    const loading = deferred();
    const release = deferred();
    const writer = new Session({ ...f.options, peers: f.peers(), demoMode: true });
    const followerPeers = f.peers();
    const loadChat = vi.fn(f.storage.loadChat);
    let follower: Session | undefined;
    try {
      await writer.engine.ready;
      await writer.engine.setup(await writer.engine.draftSetup(), f.options.authorize);
      await writer.send("Hello Errand");
      follower = new Session({
        ...f.options,
        peers: followerPeers,
        storage: { ...f.options.storage, loadChat },
        demoMode: true,
      });
      const engine = follower.engine;
      await engine.ready;
      expect(engine.getState()).toMatchObject({ readOnly: true, usedLive: false });
      writer.enableLive(async () => ({ text: "Live answer" }));
      writer.engine.setCore("live");
      await writer.send("Give me a live answer");
      loadChat.mockImplementationOnce(async (...args) => {
        loading.resolve();
        await release.promise;
        return f.storage.loadChat?.(...args);
      });
      await writer.engine.close();
      await loading.promise;
      expect(engine.getState().usedLive).toBe(false);
      expect(await engine.sessionTrace()).toBeUndefined();
      release.resolve();
      await waitForTakeover(() =>
        expect(engine.getState()).toMatchObject({ readOnly: false, usedLive: true }),
      );
      expect(await engine.sessionTrace()).toBeUndefined();
    } finally {
      release.resolve();
      await writer.engine.close();
      await follower?.engine.close();
    }
  });

  it("directs a read-only Activity tab to the active tab for trace export", async () => {
    const f = fixture();
    const open = () => new Session({ ...f.options, peers: f.peers(), demoMode: true });
    const writer = open();
    let follower: Session | undefined;
    try {
      await writer.engine.ready;
      await writer.engine.setup(await writer.engine.draftSetup(), f.options.authorize);
      await writer.send("Hello Errand");
      expect((await writer.engine.sessionTrace())?.events.length).toBeGreaterThan(0);
      follower = open();
      await follower.engine.ready;
      const state = follower.engine.getState();
      expect(state.readOnly).toBe(true);
      const html = renderToStaticMarkup(
        createElement(Activity, {
          session: follower,
          state,
          onOpen: () => {},
        }),
      );
      expect(html).toContain("Open the active tab to export this session");
      expect(html).not.toContain("Download this session as a trace");
      expect(await follower.engine.sessionTrace()).toBeUndefined();
    } finally {
      await follower?.engine.close();
      await writer.engine.close();
    }
  });

  it("publishes a reply only after saving it, so a second engine can read it immediately", async () => {
    const f = fixture();
    const saving = deferred();
    const release = deferred();
    const savingNext = deferred();
    const releaseNext = deferred();
    const nextText = "Another reply";
    const reply = expect.objectContaining({ type: "text", role: "agent" });
    const hasReply = ({ chats }: SavedChat) =>
      chats.some(({ messages }) =>
        messages.some((line) => line.type === "text" && line.role === "agent"),
      );
    const saveChat = vi.fn(
      async (kid: string, chat: SavedChat, signal: AbortSignal | undefined, owner: number) => {
        if (
          chat.chats.some(({ messages }) =>
            messages.some((line) => line.type === "text" && line.text === nextText),
          )
        ) {
          savingNext.resolve();
          await releaseNext.promise;
        } else if (hasReply(chat)) {
          saving.resolve();
          await release.promise;
        }
        await f.storage.saveChat?.(kid, chat, signal, owner);
      },
    );
    const writer = new Session({
      ...f.options,
      storage: { ...f.options.storage, saveChat },
      peers: f.peers(),
    });
    const { engine } = writer;
    await engine.ready;
    await engine.setup(await engine.draftSetup(), f.options.authorize);
    const sawReply = deferred();
    const published: SavedChat[] = [];
    const unsubscribe = engine.subscribe(() => {
      const state = engine.getState();
      published.push(state);
      if (hasReply(state)) sawReply.resolve();
    });
    const sending = writer.send("help before closing");
    try {
      await saving.promise;
      expect(engine.getState().chats[0]?.messages).toContainEqual(
        expect.objectContaining({ role: "user", text: "help before closing" }),
      );
      expect(published.some(hasReply)).toBe(false);
      const { activeChat, deviceKid } = engine.getState();
      const pendingWrites = saveChat.mock.calls.length;
      engine.say(activeChat, nextText);
      await f.storage.loadChat?.(required(deviceKid));
      expect(saveChat).toHaveBeenCalledTimes(pendingWrites);
      release.resolve();
      await sawReply.promise;
      await savingNext.promise;

      const reader = new Session({ ...f.options, peers: f.peers() }).engine;
      try {
        await reader.ready;
        expect(reader.getState()).toMatchObject({ readOnly: true });
        expect(reader.getState().chats).toEqual(engine.getState().chats);
        expect(reader.getState().chats[0]?.messages).toContainEqual(reply);
        expect(reader.getState().chats[0]?.messages).not.toContainEqual(
          expect.objectContaining({ text: nextText }),
        );
      } finally {
        await reader.close();
      }
    } finally {
      release.resolve();
      releaseNext.resolve();
      await sending;
      unsubscribe();
      await engine.close();
    }
  });

  it("saves the approval and receipt with their Activity before publishing them", async () => {
    const f = fixture();
    const approvalSave = { reached: deferred(), release: deferred() };
    const receiptSave = { reached: deferred(), release: deferred() };
    const saveChat = async (
      kid: string,
      chat: SavedChat,
      signal: AbortSignal | undefined,
      owner: number,
    ) => {
      const lines = chat.chats.flatMap(({ messages }) => messages);
      const gate = lines.some(({ type }) => type === "receipt")
        ? receiptSave
        : lines.some(({ type }) => type === "approval")
          ? approvalSave
          : undefined;
      gate?.reached.resolve();
      await gate?.release.promise;
      await f.storage.saveChat?.(kid, chat, signal, owner);
    };
    const app = new Session({
      ...f.options,
      storage: { ...f.options.storage, saveChat },
      peers: f.peers(),
    });
    const { engine } = app;
    await engine.ready;
    await engine.setup(await engine.draftSetup(), f.options.authorize);
    const published: ReturnType<typeof engine.getState>[] = [];
    const unsubscribe = engine.subscribe(() => published.push(engine.getState()));
    const sending = app.send("Buy socks");
    let responding: Promise<void> | undefined;
    try {
      await approvalSave.reached.promise;
      expect(published.some(({ pending, activity }) => pending || activity.length)).toBe(false);
      expect(engine.getState().chats[0]?.messages.some(({ type }) => type === "approval")).toBe(
        false,
      );
      approvalSave.release.resolve();
      await sending;
      const state = engine.getState();
      const requestId = required(state.pending).request.id;
      expect(state.activity).toContainEqual(
        expect.objectContaining({ filter: "asked", digest: requestId }),
      );

      responding = engine.respond(requestId, { kind: "approve" }, f.options.authorize);
      await receiptSave.reached.promise;
      expect(published.some(({ activity }) => activity.some(({ orderRef }) => orderRef))).toBe(
        false,
      );
      expect(engine.getState().chats[0]?.messages.some(({ type }) => type === "receipt")).toBe(
        false,
      );
      receiptSave.release.resolve();
      await responding;
      const saved = required(await f.storage.loadChat?.(required(state.deviceKid)));
      const receipt = required(saved.chats[0]?.messages.find((line) => line.type === "receipt"));
      expect(saved.activity).toContainEqual(expect.objectContaining({ id: receipt.recordId }));
      expect(engine.getState()).toMatchObject({ activity: saved.activity, chats: saved.chats });
    } finally {
      approvalSave.release.resolve();
      receiptSave.release.resolve();
      await Promise.all([sending, responding]);
      unsubscribe();
      await engine.close();
    }
  });

  it("keeps the reply and shows the storage notice when its chat save fails", async () => {
    const f = fixture();
    const saveChat = vi.fn(f.storage.saveChat);
    const { engine } = new Session({
      ...f.options,
      storage: { ...f.options.storage, saveChat },
      peers: f.peers(),
    });
    await engine.ready;
    await engine.setup(await engine.draftSetup(), f.options.authorize);
    const chatId = engine.getState().activeChat;
    saveChat.mockRejectedValueOnce(new Error("Disk write failed"));
    try {
      engine.say(chatId, "Keep this reply");
      await engine.flushPersistence();
      expect(engine.getState()).toMatchObject({
        storageNotice: "This session will not be kept.",
        chats: [{ messages: [expect.objectContaining({ text: "Keep this reply" })] }],
      });
      engine.say(chatId, "Save this reply too");
      engine.say(chatId, "And this one");
    } finally {
      await engine.close();
    }
    expect(await f.storage.loadChat?.(required(engine.getState().deviceKid))).toMatchObject({
      chats: [
        {
          messages: [
            expect.objectContaining({ text: "Keep this reply" }),
            expect.objectContaining({ text: "Save this reply too" }),
            expect.objectContaining({ text: "And this one" }),
          ],
        },
      ],
    });
  });

  it("retains the writer across Start over and clears the read-only Session", async () => {
    const f = fixture();
    const open = (storage = f.options.storage) =>
      new Session({ ...f.options, storage, peers: f.peers(), demoMode: true });
    const writer = open();
    await writer.engine.ready;
    await writer.engine.setup(await writer.engine.draftSetup(), f.options.authorize);
    await writer.send("Old fictional chat");
    const handoverRead = deferred();
    let pauseLoad = false;
    const saveChat = vi.fn(f.storage.saveChat);
    const loadChat = vi.fn(async (kid: string, owner?: number) => {
      if (pauseLoad) await handoverRead.promise;
      return f.storage.loadChat?.(kid, owner);
    });
    const follower = open({
      ...f.options.storage,
      saveChat,
      loadChat,
    });
    await follower.engine.ready;
    expect(follower.engine.getState().chats[0]?.messages).toContainEqual(
      expect.objectContaining({ text: "Old fictional chat" }),
    );
    await follower.engine.stop();
    await vi.waitFor(() => expect(writer.engine.getState().stopped).toBe(true), { timeout: 30000 });
    await writer.engine.startOver();
    await vi.waitFor(
      () =>
        expect(follower.engine.getState()).toMatchObject({
          readOnly: true,
          stopped: false,
          chats: [{ messages: [] }],
          deviceKid: writer.engine.getState().deviceKid,
        }),
      { timeout: 30000 },
    );
    expect(writer.engine.getState()).toMatchObject({
      readOnly: false,
      needsSetup: true,
      stopped: false,
    });
    writer.engine.newChat();
    await writer.engine.setup(await writer.engine.draftSetup(), f.options.authorize);
    await writer.send("help before closing");
    loadChat.mockClear();
    pauseLoad = true;
    await writer.engine.close();
    try {
      await vi.waitFor(() => expect(loadChat).toHaveBeenCalledOnce(), { timeout: 30_000 });
      expect(follower.engine.getState().readOnly).toBe(true);
      follower.engine.openChat(follower.engine.getState().activeChat);
      await follower.engine.flushPersistence();
      expect(saveChat).not.toHaveBeenCalled();
    } finally {
      handoverRead.resolve();
    }
    await vi.waitFor(() => expect(follower.engine.getState().readOnly).toBe(false), {
      timeout: 30_000,
    });
    const { chats, activeChat } = follower.engine.getState();
    expect(chats.find(({ id }) => id === activeChat)?.messages).toContainEqual(
      expect.objectContaining({ type: "text", role: "user", text: "help before closing" }),
    );
    await follower.engine.close();
  });

  it("rejects a saved private key that cannot sign for the pinned public key before releasing a payment", async () => {
    const f = fixture();
    const first = await f.open();
    await first.tools.buyProduct(socks);
    await first.close();
    const [, { snapshot }] = f.savedRow();
    const other = await generateKeyPair("ES256");
    Object.assign(snapshot.principal, { privateKey: other.privateKey });
    const restored = await f.open();
    const before = await restored.exportRecords();
    await expect(restored.answerApproval(approval(restored), "approve")).rejects.toThrow();
    expect(await restored.exportRecords()).toEqual(before);
    expect(approval(restored).intent.action).toBe("pay");
    await restored.close();
  });

  it("publishes the startup error if the storage owner cannot be acquired", async () => {
    const f = fixture();
    const peers = f.peers();
    const close = vi.spyOn(peers, "close");
    const app = new Session({
      ...f.options,
      peers: {
        ...peers,
        acquire: async () => {
          throw new Error("Fictional lock error");
        },
      },
    });
    await app.engine.ready;
    expect(app.engine.getState().startupError).toBe("Fictional lock error");
    expect(close).toHaveBeenCalledOnce();
    expect(app.engine.getState().deviceKid).toBeUndefined();
  });

  it("restores a pending face check and narrowed evidence request, then finishes the mortgage", async () => {
    const f = fixture();
    const first = await f.open();
    expect(await first.tools.applyForDecision("org:north")).toEqual({ status: "face-check" });
    const beforeFace = faceCheck(first);
    await first.close();

    const second = await f.open();
    expect(faceCheck(second)).toEqual(beforeFace);
    expect(await second.admitFaceCheck(await second.signApproval(beforeFace, "approve"))).toEqual({
      status: "approval",
    });
    const disclosure = approval(second);
    expect(
      await second.shareLess(disclosure, await second.signApproval(disclosure, "deny"), [
        "deposit.balance",
      ]),
    ).toEqual({ status: "approval" });
    const narrowed = approval(second);
    expect(narrowed.disclosure?.offered.map(({ claimType }) => claimType)).toEqual([
      "income.gross.monthly-series",
    ]);
    await second.close();

    const restored = await f.open();
    expect(restored.pending()).toEqual([narrowed]);
    expect(
      (await restored.answer(narrowed, await restored.signApproval(narrowed, "approve"))).mortgage,
    ).toMatchObject({
      status: "decided",
      decision: { lender: "org:north", binding: false },
      sent: narrowed.disclosure?.offered,
    });
    expect(restored.pending()).toEqual([]);
    await restored.close();
  }, 120_000);

  it("restores the changed representation without a principal signature or passkey check", async () => {
    const f = fixture();
    const signing = vi.spyOn(crypto.subtle, "sign");
    const principalSignatures = () =>
      signing.mock.calls
        .filter(
          ([algorithm]) =>
            algorithm === "ECDSA" || (typeof algorithm === "object" && algorithm.name === "ECDSA"),
        )
        .map(([, , bytes]) => decodeProtectedHeader(`${new TextDecoder().decode(bytes)}.`).typ);
    try {
      const first = await f.open(false, true);
      const runtimeCount = Object.keys(f.savedRow()[1].snapshot.runtimes).length;
      expect(principalSignatures()).toEqual(Array(runtimeCount).fill(LEDGER_HEAD_TYP));
      expect(f.options.authorize).not.toHaveBeenCalled();
      await first.setMandate(first.mandateDraft());
      const initial = f.savedRow()[1].snapshot.runtimes[SAM]?.representation;
      f.advance(1_000);
      await limit(first, 3000);
      const changed = required(f.savedRow()[1].snapshot.runtimes[SAM]?.representation);
      expect(changed).not.toBe(initial);
      expect(decodeJwt(changed).issuedAt).toBe(f.options.now().toISOString());
      expect(principalSignatures().filter((typ) => typ !== LEDGER_HEAD_TYP)).toEqual([
        "awp-mandate+jws",
        "awp-representation+jws",
        "awp-mandate+jws",
        "awp-representation+jws",
      ]);
      expect(principalSignatures().filter((typ) => typ === LEDGER_HEAD_TYP)).toHaveLength(
        runtimeCount * 3,
      );
      await first.close();

      const savedBeforeReload = f.savedRow()[1].snapshot;
      signing.mockClear();
      f.options.authorize.mockClear();
      const create = vi.spyOn(AgentRuntime, "create");
      try {
        const restored = await EngineHost.open({
          ...f.options,
          storage: f.storage,
          peers: f.peers(),
        });
        expect(restored.notices).toEqual([]);
        expect(f.savedRow()[1].snapshot).toBe(savedBeforeReload);
        expect(f.savedRow()[1].snapshot.runtimes[SAM]?.representation).toBe(changed);
        expect(
          create.mock.calls.find(([options]) => options.identity.actor === ERRAND)?.[0],
        ).toMatchObject({ mandateRepresentationJws: changed });
        expect(principalSignatures()).toHaveLength(0);
        expect(f.options.authorize).not.toHaveBeenCalled();
        expect(await restored.tools.explainRules()).toMatchObject([{ limit: { minor: 3000 } }]);
        await restored.close();
      } finally {
        create.mockRestore();
      }
    } finally {
      signing.mockRestore();
    }
  }, 120_000);

  it("refuses a face-check attestation from before Stop after reload, resume and retry", async () => {
    const f = fixture();
    const first = await f.open();
    expect(await first.tools.applyForDecision("org:north")).toEqual({ status: "face-check" });
    const oldAsk = faceCheck(first);
    const { principal, runtimes } = f.savedRow()[1].snapshot;
    const idp = required(runtimes["https://id-provider.example/#org"]?.ownerKey);
    const seal = (host: EngineHost, ask: ReturnType<typeof faceCheck>) =>
      sign(principal, encodePayload(host.approvalDraft(ask, "approve")), "awp-approval+jws");
    const issuedAt = f.options.now().toISOString();
    const attestation = (ask: ReturnType<typeof faceCheck>) => {
      const statement = faceCheckAttestation({
        at: issuedAt,
        actionDigest: ask.actionDigest,
        operation: ask.intent.operation,
        challenge: ask.intent.parameters.challenge as NonNullable<
          Parameters<typeof faceCheckAttestation>[0]["challenge"]
        >,
      });
      const id = newUrn();
      const { policy } = statement.terms as { policy: { permissions: Record<string, unknown>[] } };
      return sourceClaim(idp, {
        ...statement,
        id,
        subject: SAM,
        approves: { ...(statement.approves as object), actor: ERRAND },
        terms: {
          policy: {
            id: `${id}:terms`,
            permissions: policy.permissions.map((permission) => ({ ...permission, target: id })),
          },
        },
        validUntil: ask.expiresAt,
        simulated: true,
      });
    };
    const old = await attestation(oldAsk);
    const oldApproval = await seal(first, oldAsk);
    f.advance(1_000);
    await first.stop();
    await first.close();

    const restored = await f.open();
    expect(restored.stopped).toBe(true);
    f.advance(1_000);
    await restored.resume();
    expect(restored.pending()).toEqual([]);
    expect(await restored.admitFaceCheck(oldApproval, old.value)).toEqual({
      status: "blocked",
      reason: "missing-context",
    });
    expect(await restored.tools.applyForDecision("org:north")).toEqual({ status: "face-check" });
    const retry = faceCheck(restored);
    const retryApproval = await seal(restored, retry);
    expect(await restored.admitFaceCheck(retryApproval, old.value)).toEqual({
      status: "blocked",
      reason: "approval-mismatch",
    });
    // Match the retry's challenge and action, so the stop cutoff is the only failing check.
    const tooOld = await attestation(retry);
    expect(await restored.admitFaceCheck(retryApproval, tooOld.value)).toEqual({
      status: "blocked",
      reason: "approval-mismatch",
    });
    expect(faceCheck(restored)).toEqual(retry);
    expect(await restored.admitFaceCheck(retryApproval)).toEqual({ status: "approval" });
    await restored.close();
  }, 120_000);

  it("restores spend and asks for a purchase above the remaining limit", async () => {
    const f = fixture();
    const first = await f.open();
    await limit(first, 2000);
    await first.tools.buyProduct(socks);
    await first.close();
    const restored = await f.open();
    expect(await restored.tools.explainRules()).toMatchObject([
      { used: { minor: 1200 }, remaining: { minor: 800 } },
    ]);
    await restored.tools.buyProduct(socks);
    expect(restored.pending()).toMatchObject([{ kind: "approval" }]);
  });

  it("restores a pending payment approval and applies it exactly once", async () => {
    const f = fixture();
    const first = await f.open();
    await first.tools.buyProduct(jacket);
    const ask = required(first.pending()[0]);
    expect(ask?.kind).toBe("approval");
    await first.close();
    const restored = await f.open();
    expect(restored.pending()).toEqual([ask]);
    await restored.answerApproval(ask, "approve");
    expect(restored.pending()).toEqual([]);
    await expect(restored.answerApproval(ask, "approve")).rejects.toThrow();
    expect(
      (await restored.trace()).events.filter(
        (event) =>
          event.kind === "message-out" &&
          event.settlement?.objects.some(({ name }) => name === "Payment order"),
      ),
    ).toHaveLength(1);
    expect(
      (await restored.trace()).events.some(
        (event) =>
          event.kind === "message-out" &&
          event.settlement?.objects.some(({ name }) => name === "Payment receipt"),
      ),
    ).toBe(true);
  });

  it.each([
    "use",
    "stop",
  ] as const)("rejects a signed approval in the engine after %s and reload", async (beforeReload) => {
    const f = fixture();
    const first = await f.open();
    await first.tools.buyProduct(jacket);
    const ask = required(first.pending()[0]);
    const key = f.savedRow()[1].snapshot.principal;
    const jws = await sign(
      key,
      encodePayload(first.approvalDraft(ask, "approve")),
      "awp-approval+jws",
    );
    if (beforeReload === "use") {
      expect((await first.answer(ask, jws)).outbound).not.toHaveLength(0);
    } else {
      await first.stop();
    }
    await first.close();
    const restored = await f.open();
    if (beforeReload === "stop") await restored.resume();
    expect(restored.pending()).toEqual([]);
    expect(await restored.answer(ask, jws)).toMatchObject({
      disposition: "rejected",
      // An approval signed before the principal's stop is refused for the stop itself.
      reason: beforeReload === "stop" ? "stopped-by-principal" : "approval-denied",
      outbound: [],
    });
    expect(
      (await restored.trace()).events.filter(
        (event) =>
          event.kind === "message-out" &&
          event.settlement?.objects.some(({ name }) => name === "Payment order"),
      ),
    ).toHaveLength(beforeReload === "use" ? 1 : 0);
  });

  describe.each(["spending change", "approval", "resume"] as const)("%s authorization", (step) => {
    it.each([
      "failed",
      "cancelled",
      "wrong challenge",
      "thrown",
    ] as const)("signs and saves nothing when the check is %s", async (outcome) => {
      const f = fixture();
      const host = await f.open();
      if (step === "approval") await host.tools.buyProduct(jacket);
      if (step === "resume") {
        await host.stop();
        expect(f.options.authorize).not.toHaveBeenCalled();
      }
      const pending = host.pending();
      const previous = await f.storage.load();
      if (outcome === "failed")
        f.options.authorize.mockResolvedValueOnce({ status: "failed", reason: "refused" });
      if (outcome === "cancelled")
        f.options.authorize.mockResolvedValueOnce({ status: "cancelled" });
      if (outcome === "wrong challenge")
        f.options.authorize.mockResolvedValueOnce({
          status: "verified",
          challenge: "digest-of-some-other-draft",
        });
      if (outcome === "thrown")
        f.options.authorize.mockRejectedValueOnce(new Error("Passkey declined"));
      const signing = vi.spyOn(crypto.subtle, "sign");
      try {
        const result =
          step === "spending change"
            ? limit(host, 2000)
            : step === "approval"
              ? host.answerApproval(required(pending[0]), "approve")
              : host.resume();
        await expect(result).rejects.toMatchObject({ name: "AuthorizationError" });
        expect(signing).not.toHaveBeenCalled();
        expect(await f.storage.load()).toEqual(previous);
        expect(host.pending()).toEqual(pending);
        expect(host.stopped).toBe(step === "resume");
      } finally {
        signing.mockRestore();
      }
    });
  });

  it("restores a principal stop and clears it only through resume or start over", async () => {
    const f = fixture();
    const first = await f.open();
    await first.stop();
    const previous = (await first.exportRecords())?.records;
    await first.close();
    const restored = await f.open();
    expect(restored.stopped).toBe(true);
    expect((await restored.exportRecords())?.records).toEqual(previous);
    await expect(restored.tools.buyProduct(socks)).rejects.toThrow(/stopped/i);
    await restored.resume();
    expect(restored.stopped).toBe(false);
  });

  it("keeps the agent stopped after discarding a damaged checkpoint", async () => {
    const f = fixture();
    const host = await f.open();
    await host.stop();
    await host.close();
    const [key, row] = f.savedRow();
    f.rows().set(key, { snapshot: { ...row.snapshot, version: 999 } });
    const restored = await f.open();
    expect(restored.notices).toContain(
      "The saved session could not be verified and was discarded.",
    );
    expect(restored.stopped).toBe(true);
    expect((await restored.exportRecords())?.records.map((jws) => decodeJwt(jws).action)).toContain(
      "stop",
    );
    await expect(restored.tools.searchProducts("shoes")).rejects.toThrow(/stopped/i);
    await restored.close();
    const reopened = await f.open();
    expect(reopened.stopped).toBe(true);
    await reopened.resume();
    expect(reopened.stopped).toBe(false);
  });

  it("saves a trailing audit entry without applying retention compaction", async () => {
    const f = fixture();
    const create = vi.spyOn(AgentRuntime, "create");
    const compact = vi.spyOn(AgentRuntime.prototype, "compact");
    try {
      const host = await f.open();
      const [options] = required(
        create.mock.calls.find(([opts]) => opts.identity.actor === ERRAND),
      );
      const entry = required(options.ledger).append(
        { type: "checkpoint-fixture" },
        f.options.now().toISOString(),
      );
      await host.tools.explainRules();
      expect(compact).not.toHaveBeenCalled();
      const saved = (await f.storage.load()).snapshot as EngineSnapshot;
      const runtime = required(saved.runtimes["urn:errand:sam"]);
      expect(runtime.entries.at(-1)).toEqual(entry);
      expect(JSON.parse(runtime.state).ledgerAuditHead).toEqual({
        seq: entry.seq,
        hash: entry.hash,
      });
    } finally {
      compact.mockRestore();
      create.mockRestore();
    }
  });

  it("restores statement-sealed rows and appends under the active statement", async () => {
    const f = fixture();
    const first = await f.open();
    await first.tools.searchProducts("shoes");
    await first.close();

    const saved = (await f.storage.load()).snapshot as EngineSnapshot;
    const before = required(saved.runtimes[SAM]);
    const activation = required(
      before.entries.findLast(({ record }) => record.type === "implementation-statement"),
    );
    const statement = required(activation.statement);
    expect(saved.version).toBe(3);
    expect(activation).toMatchObject({ sealVersion: 2, record: { digest: statement } });
    expect(f.ledgerRows(SAM).map(([, row]) => row)).toContainEqual(activation);
    expect(verifyLedger(before.entries)).toMatchObject({
      ok: true,
      entries: before.entries.length,
    });

    const restored = await f.open();
    expect(restored.notices).toEqual([]);
    expect(restored.readOnly).toBe(false);
    const reopened = (await f.storage.load()).snapshot as EngineSnapshot;
    const reloaded = required(reopened.runtimes[SAM]);
    expect(reloaded.entries.slice(0, before.entries.length)).toEqual(before.entries);
    const grant = required(
      reloaded.entries.findLast(
        ({ record }) => record.type === "grant" && record.kind === "owner-mandate",
      ),
    );
    expect(grant).toMatchObject({
      sealVersion: 2,
      statement,
      record: {
        digest: digestOf(decodeJwt(before.mandate)),
        representationDigest: digestOf(required(before.representation)),
      },
    });
    expect(reloaded.representation).toBe(before.representation);

    expect((await restored.tools.searchProducts("socks")).map(({ id }) => id)).toContain(socks);
    const latest = (await f.storage.load()).snapshot as EngineSnapshot;
    const after = required(latest.runtimes[SAM]);
    const appended = after.entries.slice(reloaded.entries.length);
    expect(appended.length).toBeGreaterThan(0);
    for (const entry of appended) expect(entry).toMatchObject({ sealVersion: 2, statement });
    expect(verifyLedger(after.entries)).toMatchObject({ ok: true, entries: after.entries.length });
    const { seq, hash } = required(after.entries.at(-1));
    expect(JSON.parse(after.state).ledgerAuditHead).toEqual({ seq, hash });
    await restored.close();
  });

  it("reopens a pre-principal-marker Errand checkpoint with saved activity", async () => {
    const f = fixture();
    const first = await f.open();
    await first.tools.searchProducts("shoes");
    await first.close();
    const before = (await f.storage.load()).snapshot as EngineSnapshot;
    const [storageKey, { snapshot }] = f.savedRow();
    const runtimes = Object.fromEntries(
      Object.entries(snapshot.runtimes).map(([id, runtime]) => {
        const state = JSON.parse(runtime.state);
        expect(state.domain._principal).toBeDefined();
        delete state.domain._principal;
        return [id, { ...runtime, state: JSON.stringify(state) }];
      }),
    );
    expect(required(before.runtimes[SAM]).entries.length).toBeGreaterThan(1);
    f.rows().set(storageKey, { snapshot: { ...snapshot, runtimes } });

    const restored = await f.open();
    try {
      expect(restored.notices).toEqual([]);
      expect(restored.readOnly).toBe(false);
      const after = (await f.storage.load()).snapshot as EngineSnapshot;
      expect(after.principal.kid).toBe(before.principal.kid);
      expect(required(after.runtimes[SAM]).entries).toEqual(required(before.runtimes[SAM]).entries);
      expect((await restored.tools.searchProducts("socks")).map(({ id }) => id)).toContain(socks);
    } finally {
      await restored.close();
    }
  });

  it("writes each new ledger row once during a long session", async () => {
    const f = fixture();
    const host = await f.open();
    const initialWrites = f.ledgerWrites();
    const initial = (await f.storage.load()).snapshot as EngineSnapshot;
    for (let i = 0; i < 32; i++) await host.tools.searchProducts("shoes");
    const saved = (await f.storage.load()).snapshot as EngineSnapshot;
    const newRows = Object.entries(saved.runtimes).reduce(
      (total, [id, runtime]) =>
        total + runtime.entries.length - required(initial.runtimes[id]).entries.length,
      0,
    );
    expect(newRows).toBeGreaterThan(32);
    expect(f.ledgerWrites() - initialWrites).toBe(newRows);
  });

  it("keeps every ledger unchanged across ten idle reloads", async () => {
    const f = fixture();
    const host = await f.open();
    await host.close();
    const before = (await f.storage.load()).snapshot as EngineSnapshot;
    const lengths = (snapshot: EngineSnapshot) =>
      Object.values(snapshot.runtimes).map(({ entries }) => entries.length);
    const writes = f.ledgerWrites();
    for (let i = 0; i < 10; i++) {
      f.advance(1000);
      const restored = await f.open();
      expect(restored.notices).toEqual([]);
      await restored.close();
    }
    const after = (await f.storage.load()).snapshot as EngineSnapshot;
    expect(after.principal.kid).toBe(before.principal.kid);
    expect(lengths(after)).toEqual(lengths(before));
    expect(f.ledgerWrites()).toBe(writes);
  });

  it("records each spending mandate change after reload exactly once, including turning off a limit", async () => {
    const f = fixture();
    let host = await f.open();
    const checkpoint = async () =>
      required(((await f.storage.load()).snapshot as EngineSnapshot).runtimes[SAM]);
    for (const change of [
      { store: "store:stride", kind: "monthly", limit: { minor: 2000, currency: "USD" } },
      { store: "store:stride", kind: "off" },
    ] as const) {
      await host.close();
      host = await f.open();
      const before = await checkpoint();
      await host.changeSpending(change);
      const changed = await checkpoint();
      const mandate = decodeJwt(changed.mandate);
      const digest = digestOf(mandate);
      expect(mandate.version).toBe(Number(decodeJwt(before.mandate).version) + 1);
      expect(changed.entries.slice(before.entries.length).map(({ record }) => record)).toEqual([
        expect.objectContaining({ type: "grant", kind: "owner-mandate", digest }),
        expect.objectContaining({ type: "verification", outcome: "valid" }),
      ]);
      await host.close();
      host = await f.open();
      expect(host.notices).toEqual([]);
      expect((await checkpoint()).entries).toEqual(changed.entries);
    }
    expect(await host.tools.explainRules()).toEqual([]);
    await host.close();
  });

  it.each([
    false,
    true,
  ])("checks a recorded mandate revocation on reload (state tampered: %s)", async (tampered) => {
    const f = fixture();
    const create = vi.spyOn(AgentRuntime, "create");
    let host: EngineHost;
    try {
      host = await f.open();
      const index = create.mock.calls.findIndex(([opts]) => opts.identity.actor === ERRAND);
      const shopper = (await required(create.mock.results[index]).value) as AgentRuntime;
      expect(await shopper.revokeMandate()).toMatchObject({ revoked: true });
      await host.tools.explainRules();
    } finally {
      create.mockRestore();
    }
    await host.close();
    const before = (await f.storage.load()).snapshot as EngineSnapshot;
    const entries = required(before.runtimes[SAM]).entries;
    expect(entries.at(-1)?.record).toMatchObject({ type: "mandate-revoked" });
    if (tampered) {
      const row = f.savedRow()[1].snapshot as unknown as MutableCheckpoint;
      const shopper = required(row.runtimes[SAM]);
      shopper.state = JSON.stringify({ ...JSON.parse(shopper.state), revokedMandates: [] });
    }
    const restored = await f.open();
    const after = (await f.storage.load()).snapshot as EngineSnapshot;
    if (tampered) {
      expect(restored.notices).toContain(
        "The saved session could not be verified and was discarded.",
      );
      expect(after.principal.kid).not.toBe(before.principal.kid);
    } else {
      expect(restored.notices).toEqual([]);
      expect(after.principal.kid).toBe(before.principal.kid);
      expect(required(after.runtimes[SAM]).entries).toEqual(entries);
      expect((await restored.tools.buyProduct(socks)).receipt).toBeUndefined();
    }
    await restored.close();
  });

  it("measures checkpoint restore with a saved purchase and repeated searches", async () => {
    const f = fixture();
    let host = await f.open();
    for (let i = 0; i < 10; i++) {
      await host.close();
      host = await f.open();
    }
    await limit(host, 2000);
    expect((await host.tools.buyProduct(socks)).receipt).toBeDefined();
    for (let i = 0; i < 3; i++) await host.tools.searchProducts("shoes");
    await host.close();
    const saved = await f.storage.load();
    const control = await f.storage.loadControl();
    const snapshot = saved.snapshot as EngineSnapshot;
    const results: Record<string, number>[] = [];
    const originalDecode = MemoryStateStore.from;
    const originalRead = MemoryStateStore.prototype.load;
    const originalLedger = MemoryLedger.from;
    const originalCreate = AgentRuntime.create;
    let decode = 0;
    let stateReads = 0;
    let ledger = 0;
    let materialisationStart = Infinity;
    let materialisationEnd = 0;
    const decodeSpy = vi.spyOn(MemoryStateStore, "from").mockImplementation((...args) => {
      const start = performance.now();
      const state = originalDecode(...args);
      decode += performance.now() - start;
      return state;
    });
    const readSpy = vi.spyOn(MemoryStateStore.prototype, "load").mockImplementation(function (
      this: MemoryStateStore,
    ) {
      stateReads++;
      return originalRead.call(this);
    });
    const ledgerSpy = vi.spyOn(MemoryLedger, "from").mockImplementation((...args) => {
      const start = performance.now();
      const loaded = originalLedger(...args);
      ledger += performance.now() - start;
      return loaded;
    });
    const createSpy = vi.spyOn(AgentRuntime, "create").mockImplementation(async (options) => {
      materialisationStart = Math.min(materialisationStart, performance.now());
      const runtime = await originalCreate(options);
      materialisationEnd = performance.now();
      return runtime;
    });
    try {
      // Each sample starts with the same durable snapshot. Time host work without IDB I/O.
      for (let i = 0; i < 5; i++) {
        decode = ledger = stateReads = materialisationEnd = 0;
        materialisationStart = Infinity;
        let generation = saved.generation;
        const start = performance.now();
        const restored = await EngineHost.open({
          ...f.options,
          peers: f.peers(),
          storage: {
            ...f.storage,
            acquireOwnership: async () => required(saved.ownerGeneration),
            load: async () => saved,
            loadControl: async () => ({ ...control, generation }),
            loadGeneration: async () => generation,
            commit: async (_checkpoint, expected) => {
              generation = expected + 1;
              return generation;
            },
          },
        });
        const total = performance.now() - start;
        expect(restored.notices).toEqual([]);
        expect(restored.readOnly).toBe(false);
        expect(restored.hasMandate).toBe(true);
        await restored.close();
        results.push({
          total,
          decode,
          ledger,
          materialisation: materialisationEnd - materialisationStart,
          stateReads,
        });
        decodeSpy.mockClear();
        readSpy.mockClear();
        ledgerSpy.mockClear();
        createSpy.mockClear();
      }
    } finally {
      createSpy.mockRestore();
      ledgerSpy.mockRestore();
      readSpy.mockRestore();
      decodeSpy.mockRestore();
    }
    const rows = Object.values(snapshot.runtimes).reduce(
      (sum, { entries }) => sum + entries.length,
      0,
    );
    console.log(`Restore timing (ms), ${rows} ledger rows, ${snapshot.trace.events.length} events`);
    console.table(results);
  });

  it("publishes neither a result nor a subscriber update before the checkpoint", async () => {
    const f = fixture();
    const host = await f.open();
    const published = vi.fn();
    host.subscribe(published);
    let reached!: () => void;
    const saving = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release!: () => void;
    const commit = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.pauseNextCheckpoint(() => {
      reached();
      return commit;
    });
    const result = vi.fn();
    const buying = host.tools.buyProduct(jacket).then(result);
    await saving;
    expect(result).not.toHaveBeenCalled();
    expect(published).not.toHaveBeenCalled();
    expect(host.pending()).toEqual([]);
    release();
    await buying;
    expect(result).toHaveBeenCalledOnce();
    expect(published).toHaveBeenCalledOnce();
    expect(host.pending()).toHaveLength(1);
  });

  it.each([
    "abort",
    "throw",
  ] as const)("retains the last checkpoint and durably halts when the transaction fails by %s", async (method) => {
    const f = fixture();
    const host = await f.open();
    const prior = (await f.storage.load()).snapshot;
    const published = vi.fn();
    host.subscribe(published);
    f.failNextCheckpoint(method);
    await expect(host.tools.buyProduct(jacket)).rejects.toThrow(
      "This session could not be saved. The agent has stopped.",
    );
    expect(host.halted).toBe(true);
    expect(host.pending()).toEqual([]);
    await expect(host.trace()).rejects.toThrow(/could not be saved/);
    expect(published).not.toHaveBeenCalled();
    expect((await f.storage.load()).snapshot).toEqual(prior);
    await expect(host.tools.searchProducts("shoes")).rejects.toThrow(/could not be saved/);
    await host.close();
    const restored = await f.open();
    expect(restored.halted).toBe(true);
    await expect(restored.tools.searchProducts("shoes")).rejects.toThrow(/could not be saved/);
    await restored.startOver();
    expect((await f.storage.load()).snapshot).toBeUndefined();
  });

  it.each([
    "record",
    "missing entry",
    "missing ledger",
    "ahead",
    "mandate",
    "version",
    "rollback",
  ])("discards the entire checkpoint after %s tampering", async (attack) => {
    const f = fixture();
    const host = await f.open();
    const [, old] = f.savedRow();
    await limit(host, 2000);
    await host.tools.buyProduct(socks);
    await host.close();
    const [key, current] = f.savedRow();
    const row = structuredClone(current);
    const saved = row.snapshot as unknown as MutableCheckpoint;
    const shopper = required(saved.runtimes["urn:errand:sam"]);
    const ledger = f
      .ledgerRows("urn:errand:sam")
      .sort(([, a], [, b]) => required(a.seq) - required(b.seq));
    if (attack === "record") required(required(ledger[0])[1].record).type = "changed";
    if (attack === "missing entry") f.rows().delete(required(ledger.at(-1))[0]);
    if (attack === "missing ledger") for (const [key] of ledger) f.rows().delete(key);
    if (attack === "ahead") {
      const state = JSON.parse(shopper.state);
      state.ledgerAuditHead.seq++;
      shopper.state = JSON.stringify(state);
    }
    if (attack === "mandate") {
      const { privateKey, publicKey } = await generateKeyPair("ES256");
      const kid = await calculateJwkThumbprint(await exportJWK(publicKey));
      shopper.mandate = await new CompactSign(
        Buffer.from(required(shopper.mandate.split(".")[1]), "base64url"),
      )
        .setProtectedHeader({ alg: "ES256", kid, typ: "awp-mandate+jws" })
        .sign(privateKey);
    }
    if (attack === "version") saved.version = 999;
    f.rows().set(key, attack === "rollback" ? old : row);
    const restored = await f.open();
    expect(restored.notices).toContain(
      "The saved session could not be verified and was discarded.",
    );
    expect(await restored.tools.explainRules()).toEqual([]);
    expect(f.savedRow()[1].snapshot.principal.kid).not.toBe(saved.principal.kid);
  });

  it("discards a genuinely unsigned inline snapshot and preserves its Stop", async () => {
    const f = fixture();
    const host = await f.open();
    await limit(host, 2000);
    expect((await host.tools.buyProduct(socks)).status).toBe("settled");
    await host.stop();
    const kid = host.deviceKid;
    await host.close();
    const saved = (await f.storage.load()).snapshot as EngineSnapshot;
    const [key] = f.savedRow();
    for (const runtime of Object.values(saved.runtimes))
      Reflect.deleteProperty(runtime, "ledgerHeadSeal");
    f.rows().set(key, { snapshot: { ...saved, version: 2 } });
    for (const [ledgerKey] of f.ledgerRows()) f.rows().delete(ledgerKey);

    const restored = await f.open();
    try {
      expect(restored.stopped).toBe(true);
      expect(restored.deviceKid).not.toBe(kid);
      expect(restored.hasMandate).toBe(false);
      expect(restored.notices).toContain(
        "Your saved session had no signed ledger tips and was discarded.",
      );
      const records = required(await restored.exportRecords());
      expect(records.records.map((jws) => decodeJwt(jws))).toMatchObject([{ action: "stop" }]);
      await expect(restored.tools.searchProducts("shoes")).rejects.toThrow("stopped-by-principal");
    } finally {
      await restored.close();
    }
  });

  it("moves signed inline ledger entries to rows while preserving spent amounts", async () => {
    const f = fixture();
    const host = await f.open();
    await limit(host, 2000);
    await host.tools.buyProduct(socks);
    await host.close();
    const saved = (await f.storage.load()).snapshot as EngineSnapshot;
    const [key] = f.savedRow();
    f.rows().set(key, { snapshot: { ...saved, version: 2 } });
    for (const [ledgerKey] of f.ledgerRows()) f.rows().delete(ledgerKey);

    const restored = await f.open();
    expect(restored.notices).toEqual([]);
    expect(await restored.tools.explainRules()).toMatchObject([{ used: { minor: 1200 } }]);
    expect(f.savedRow()[1].snapshot.version).toBe(3);
    const migrated = (await f.storage.load()).snapshot as EngineSnapshot;
    for (const [id, runtime] of Object.entries(saved.runtimes)) {
      expect(migrated.runtimes[id]?.entries.slice(0, runtime.entries.length)).toEqual(
        runtime.entries,
      );
    }
  });

  it("loads the previous writer's last commit on lock handover", async () => {
    const f = fixture();
    const writer = await f.open();
    const second = await f.open();
    expect(second.readOnly).toBe(true);
    await expect(second.tools.searchProducts("shoes")).rejects.toThrow(/another tab/i);
    await limit(writer, 2000);
    await writer.tools.buyProduct(socks);
    const handedOver = new Promise<void>((resolve) => {
      second.subscribe(resolve);
    });
    await writer.close();
    await handedOver;
    expect(second.readOnly).toBe(false);
    expect(await second.tools.explainRules()).toMatchObject([{ used: { minor: 1200 } }]);
  });

  it("applies a non-writing tab's signed stop before releasing an interrupted result", async () => {
    const f = fixture();
    const writer = await f.open();
    const second = await f.open();
    let entered = () => {};
    const begun = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const startNegotiation = AgentRuntime.prototype.startNegotiation;
    const running = vi
      .spyOn(AgentRuntime.prototype, "startNegotiation")
      .mockImplementationOnce(async function (this: AgentRuntime, ...args) {
        try {
          const result = await startNegotiation.apply(this, args);
          entered();
          await gate;
          return result;
        } finally {
          running.mockRestore();
        }
      });
    const published = vi.fn();
    writer.subscribe(published);
    const buying = expect(writer.tools.buyProduct(jacket)).rejects.toThrow(/stopped/i);
    await begun;
    try {
      await second.stop();
      expect((await f.storage.load()).stops).toHaveLength(1);
    } finally {
      release();
    }
    await buying;
    expect(writer.stopped).toBe(true);
    expect(writer.pending()).toEqual([]);
    expect(published).toHaveBeenCalledOnce();
    expect((await writer.trace()).events.some((event) => event.kind === "ask-principal")).toBe(
      false,
    );
    expect((await f.storage.load()).stops).toEqual([]);
    await second.close();
    await writer.close();
    expect((await f.open()).stopped).toBe(true);
  });

  it("returns an already-saved tool result when a stop arrives before the generation check", async () => {
    const f = fixture();
    const writer = await f.open();
    const second = await f.open();
    const published = vi.fn(() => ({ stopped: writer.stopped, pending: writer.pending() }));
    writer.subscribe(published);
    f.pauseAfterCheckpoint(async () => {
      expect(published).not.toHaveBeenCalled();
      await second.stop();
      expect((await f.storage.load()).stops).toHaveLength(1);
    });

    expect(await writer.tools.searchProducts("shoes")).not.toHaveLength(0);
    expect(writer.stopped).toBe(true);
    expect(published).toHaveBeenCalledOnce();
    expect(published).toHaveLastReturnedWith({ stopped: true, pending: [] });
    expect(Object.values(required((await writer.trace()).scenario.steps))).toContain(
      "Search products",
    );
    expect((await f.storage.load()).stops).toEqual([]);
    await expect(writer.tools.searchProducts("shoes")).rejects.toThrow(/stopped/i);
  });

  it("stores only non-extractable signing keys and omits passkey bytes and in-flight tool input", async () => {
    const f = fixture();
    const host = await f.open();
    await limit(host, 2000);
    const saved = (await f.storage.load()).snapshot as EngineSnapshot;
    const keys: CryptoKey[] = [];
    function inspect(value: unknown): void {
      if (value instanceof CryptoKey) keys.push(value);
      else if (value && typeof value === "object") {
        expect(ArrayBuffer.isView(value) || value instanceof ArrayBuffer).toBe(false);
        expect(Object.hasOwn(value, "d")).toBe(false);
        for (const child of Object.values(value)) inspect(child);
      }
    }
    inspect(saved);
    expect(keys.length).toBeGreaterThan(2);
    for (const key of keys) expect(key).toMatchObject({ type: "private", extractable: false });
    expect(f.options.authorize).toHaveBeenCalled();
  });

  it("keeps separate standard and demo keys and clears both on start over", async () => {
    const f = fixture();
    const standard = await f.open();
    const key = f.savedRow()[1].snapshot.principal.kid;
    await standard.close();
    const demo = await f.open(true);
    await limit(demo, 2000);
    expect(f.savedRow()[1].snapshot.principal.kid).toBe(key);
    expect(f.savedRow(true)[1].snapshot.principal.kid).not.toBe(key);
    await demo.startOver();
    const standardSaved = await f.storage.load();
    const demoSaved = await f.demo.load();
    expect(standardSaved.snapshot).toBeUndefined();
    expect(demoSaved.snapshot).toBeUndefined();
    expect(standardSaved.invalid).toBe(false);
    expect(demoSaved.invalid).toBe(false);
    expect(f.ledgerRows()).toHaveLength(0);
  });

  it("works in memory when storage is unavailable", async () => {
    const host = await EngineHost.open({
      commit: "test",
      demoMode: true,
      storage: indexedDbEngineStorage(false, {
        open: () => {
          throw new Error("unavailable");
        },
      }),
    });
    await host.setMandate(host.mandateDraft());
    expect(host.notices).toContain("This session will not be kept.");
    expect(await host.tools.searchProducts("shoes")).not.toHaveLength(0);
  });

  it("reports a reload during work without storing or retrying the tool", async () => {
    const f = fixture();
    const host = await f.open();
    await host.close();
    const saved = await f.storage.load();
    await f.storage.begin(saved.generation, saved.ownerGeneration);
    expect((await f.storage.load()).snapshot).toEqual(saved.snapshot);
    const restored = await f.open();
    expect(restored.notices).toContain("A task was interrupted when the page reloaded.");
    expect(restored.pending()).toEqual([]);
    expect((await f.storage.load()).interrupted).toBe(false);
  });

  it("bounds the trace and preserves its count of dropped events across reloads", async () => {
    const f = fixture();
    const host = await f.open();
    await host.tools.searchProducts("shoes");
    await host.close();
    const [key, { snapshot }] = f.savedRow();
    const event = required(snapshot.trace.events[0]);
    f.rows().set(key, {
      snapshot: {
        ...snapshot,
        trace: {
          ...snapshot.trace,
          dropped: 20,
          events: Array.from({ length: 10_000 }, (_, i) => ({
            ...event,
            seq: i + 21,
          })),
        },
      },
    });
    const restored = await f.open();
    await restored.tools.searchProducts("jacket");
    const latest = f.savedRow()[1].snapshot.trace;
    expect(latest.events).toHaveLength(10_000);
    expect(latest.dropped).toBeGreaterThan(20);
    expect(latest.events[0]?.seq).toBe(latest.dropped + 1);
    expect((await restored.trace()).generated.notice).toContain(
      `${latest.dropped} earlier events were omitted.`,
    );
    await restored.close();
    const { engine } = new Session({ ...f.options, peers: f.peers() });
    await engine.ready;
    try {
      const exported = required(await engine.sessionTrace());
      expect(exported.events).toHaveLength(10_000);
      expect(exported.droppedEvents).toBe(latest.dropped);
      expect(exported.generated.notice).toContain(`${latest.dropped} earlier events were omitted.`);
    } finally {
      await engine.close();
    }
  });

  it("keeps model-supplied JavaScript and HTML inert as text", async () => {
    const session = new Session({ demoMode: true });
    await session.engine.ready;
    await session.engine.setup(await session.engine.draftSetup(), async (_b, _k, challenge) => ({
      status: "verified",
      challenge,
    }));
    const text = "<script>globalThis.errandModelExecuted = true</script>";
    session.enableLive(async (_messages, { tools }) => {
      const buy = required(tools.find(({ name }) => name === "buy_product"));
      await expect(buy.execute({ product_id: text })).rejects.toThrow(/unknown product/i);
      return { text };
    });
    session.engine.setCore("live");
    await session.send("Please show the fictional catalogue.");
    expect(Reflect.has(globalThis, "errandModelExecuted")).toBe(false);
    expect(session.engine.getState().chats[0]?.messages).toContainEqual(
      expect.objectContaining({ type: "text", role: "agent", text }),
    );
  });

  it("rejects an unsigned consent change and exposes no signing key on the host", async () => {
    const host = await EngineHost.open({
      commit: "test",
      storage: indexedDbEngineStorage(false, {
        open: () => {
          throw new Error("unavailable");
        },
      }),
      authorize: async () => {
        throw new Error("Passkey declined");
      },
    });
    expect(Object.getOwnPropertyNames(host)).toEqual(["tools"]);
    expect(Object.keys(host.tools)).toEqual(["searchProducts", "buyProduct", "explainRules"]);
    await expect(limit(host, 2000)).rejects.toThrow("Passkey declined");
    expect(await host.tools.explainRules()).toEqual([]);
  });
});

describe("Errand cutover regressions", () => {
  it("recovers a committed receipt in its chat and Activity exactly once after interruption", async () => {
    const f = fixture();
    const seed = await f.open();
    await limit(seed, 2500);
    await seed.close();
    const app = new Session({ ...f.options, peers: f.peers() });
    const { engine } = app;
    await engine.ready;
    engine.newChat();
    const chatId = engine.getState().activeChat;
    const durable = deferred();
    const publish = deferred();
    f.pauseAfterCheckpoint(() => {
      durable.resolve();
      return publish.promise;
    });
    const purchase = app.send("buy socks");
    await durable.promise;
    const snapshot = f.savedRow()[1].snapshot;
    expect(snapshot.payments).toHaveLength(1);
    expect(snapshot.receipts).toHaveLength(1);
    const committed = required(snapshot.receipts?.[0]);
    expect(committed).toMatchObject({ chatId, receipt: { total: { minor: 1200 } } });
    const provider = required(snapshot.runtimes[PROVIDER]?.ownerKey);
    await expect(
      compactVerify(committed.receiptJws, await importJWK(provider.publicJwk, provider.alg)),
    ).resolves.toMatchObject({ protectedHeader: { typ: "awp-statement+jws", kid: provider.kid } });
    expect(decodeJwt(committed.receiptJws)).toMatchObject({
      issuer: PROVIDER,
      claimType: "payment-receipt",
    });
    expect(engine.getState().activity.filter(({ filter }) => filter === "purchases")).toEqual([]);
    // Closing marks the old engine closed before the saved checkpoint can publish.
    const closing = engine.close();
    publish.resolve();
    await Promise.all([purchase, closing]);

    for (let reload = 0; reload < 2; reload++) {
      const restored = new Session({ ...f.options, peers: f.peers() }).engine;
      await restored.ready;
      const state = restored.getState();
      const entries = state.activity.filter(({ filter }) => filter === "purchases");
      expect(entries).toEqual([
        expect.objectContaining({
          orderRef: committed.receipt.orderRef,
          receiptJws: committed.receiptJws,
        }),
      ]);
      const receipts = state.chats.flatMap((chat) =>
        chat.messages.filter(({ type }) => type === "receipt").map((message) => [chat.id, message]),
      );
      expect(receipts).toEqual([
        [
          chatId,
          expect.objectContaining({
            orderRef: committed.receipt.orderRef,
            recordId: entries[0]?.id,
          }),
        ],
      ]);
      expect(state.rules).toMatchObject([{ used: { minor: 1200 } }]);
      const reloaded = f.savedRow()[1].snapshot;
      expect(reloaded.payments).toEqual(snapshot.payments);
      expect(reloaded.receipts).toEqual(snapshot.receipts);
      await restored.close();
    }
  });

  it("clears the in-memory session and reports a failed disk reset", async () => {
    const f = fixture();
    const { engine } = new Session({
      ...f.options,
      peers: f.peers(),
      storage: {
        ...f.options.storage,
        clear: vi.fn(f.storage.clear).mockRejectedValueOnce(new Error("Disk reset failed")),
      },
    });
    await engine.ready;
    engine.setLiveAvailable(true);
    await engine.setup(await engine.draftSetup(), f.options.authorize);
    engine.push(engine.getState().activeChat, { type: "text", role: "user", text: "Before reset" });
    await engine.flushPersistence();
    const old = f.savedRow()[1].snapshot.principal.kid;
    await engine.startOver();
    expect(engine.getState()).toMatchObject({
      storageNotice: "Disk reset failed",
      resetting: false,
      liveAvailable: true,
      chats: [expect.objectContaining({ messages: [] })],
      activity: [],
      rules: [],
      stopped: true,
    });
    expect(engine.getState().deviceKid).toBeUndefined();
    expect(await engine.exportRecords()).toBeUndefined();
    expect(f.savedRow()[1].snapshot.principal.kid).toBe(old);
    await engine.startOver();
    expect(engine.getState()).toMatchObject({
      stopped: false,
      needsSetup: true,
      liveAvailable: true,
    });
    expect(engine.getState().deviceKid).not.toBe(old);
    await engine.close();
  });

  it("rejects a stale optimistic generation and reloads the winning spend", async () => {
    const f = fixture();
    const writer = await f.open();
    await limit(writer, 2500);
    await writer.tools.buyProduct(socks);
    const begin = vi.fn(f.storage.begin);
    // Share a fixture token to exercise the checkpoint revision conflict independently.
    const owner = required((await f.storage.loadControl()).ownerGeneration);
    const storage = { ...f.options.storage, acquireOwnership: async () => owner };
    const staleHost = await EngineHost.open({
      ...f.options,
      storage: { ...storage, begin },
      // Force a stale writer to test the CAS under a conflicting handover.
      peers: { ...f.peers(), acquire: async () => true, listen: () => {} },
    });
    await writer.close();
    const winner = await EngineHost.open({ ...f.options, storage, peers: f.peers() });
    await winner.tools.buyProduct(socks);
    const before = f.savedRow()[1].snapshot.payments;
    const submit = vi.spyOn(AgentRuntime.prototype, "receivedPaymentOrder");
    try {
      await expect(staleHost.tools.buyProduct(socks)).rejects.toThrow(/changed in another tab/);
      expect(begin).toHaveBeenCalledOnce();
      expect(submit).not.toHaveBeenCalled();
      expect(staleHost.meters()).toMatchObject([{ used: { minor: 2400 } }]);
      expect(f.savedRow()[1].snapshot.payments).toEqual(before);
      expect(await staleHost.tools.buyProduct(socks)).toMatchObject({ status: "approval" });
    } finally {
      submit.mockRestore();
      await staleHost.close();
      await winner.close();
    }
  });

  it.each([
    "purchase",
    "rule",
    "face-check",
  ] as const)("discards a %s signature completed exactly at the approval deadline", async (kind) => {
    const f = fixture();
    const host = await f.open();
    if (kind === "face-check") await host.tools.applyForDecision("org:north");
    else await host.tools.buyProduct(socks);
    const ask = kind === "face-check" ? faceCheck(host) : approval(host);
    const records = await host.exportRecords();
    f.advance(host.remainingTime(ask) - 1);
    const entered = deferred();
    const release = deferred();
    const original = CompactSign.prototype.sign;
    const signing = vi.spyOn(CompactSign.prototype, "sign").mockImplementationOnce(async function (
      this: CompactSign,
      ...args: Parameters<CompactSign["sign"]>
    ) {
      entered.resolve();
      await release.promise;
      return original.apply(this, args);
    });
    const action =
      kind === "rule"
        ? host.setMandate(
            host.mandateDraft(
              {
                kind: "monthly",
                store: "store:stride",
                limit: { minor: 2500, currency: "USD" },
              },
              ask,
            ),
          )
        : host.signApproval(ask, "approve");
    try {
      await entered.promise;
      f.advance(1);
      release.resolve();
      await expect(action).rejects.toThrow(/no longer pending/);
    } finally {
      release.resolve();
      signing.mockRestore();
    }
    expect(host.pending()).toEqual([]);
    expect(await host.exportRecords()).toEqual(records);
    expect(host.meters()).toEqual([]);
    expect(f.savedRow()[1].snapshot.payments).toEqual([]);
    await host.close();
  });

  it("stores the simulated face-check Activity label across reload", async () => {
    const f = fixture();
    const { engine } = new Session({ ...f.options, peers: f.peers() });
    await engine.ready;
    await engine.setup(await engine.draftSetup(), f.options.authorize);
    const tools = engine.tools(engine.getState().activeChat, engine.signal);
    expect(await tools.applyForDecision("org:north")).toBe("face-check");
    const face = required(engine.getState().pending);
    await engine.respond(face.request.id, { kind: "approve" }, f.options.authorize);
    const release = required(engine.getState().pending);
    await engine.respond(release.request.id, { kind: "approve" }, f.options.authorize);
    const check = (activity: ReturnType<typeof engine.getState>["activity"]) => {
      expect(activity.filter(({ summary }) => summary.startsWith("Decision in principle"))).toEqual(
        [expect.objectContaining({ authority: "Simulated face check", detail: "North Bank" })],
      );
      expect(JSON.stringify(activity)).not.toContain("You completed a face check");
    };
    check(engine.getState().activity);
    const kid = required(engine.getState().deviceKid);
    await engine.close();
    const saved = required(await f.storage.loadChat?.(kid));
    check(saved.activity);
    await f.storage.saveChat?.(
      kid,
      {
        ...saved,
        activity: saved.activity.map((entry) =>
          entry.authority === "Simulated face check"
            ? { ...entry, authority: "You completed a face check" }
            : entry,
        ),
      },
      undefined,
      required((await f.storage.loadControl()).ownerGeneration),
    );
    const restored = new Session({ ...f.options, peers: f.peers() }).engine;
    await restored.ready;
    check(restored.getState().activity);
    await restored.close();
    check(required(await f.storage.loadChat?.(kid)).activity);
  });

  it.each([
    "receipt creation",
    "receipt verification",
    "another tab during receipt creation",
  ] as const)("rolls back an unconfirmed order on Stop during %s", async (stage) => {
    const f = fixture();
    const host = await f.open();
    await limit(host, 2500);
    expect(await host.tools.buyProduct(socks)).toMatchObject({ status: "settled" });
    const previous = f.savedRow()[1].snapshot.payments;
    const entered = deferred();
    const release = deferred();
    const pause = async () => {
      entered.resolve();
      await release.promise;
    };
    const run = DirectBus.prototype.run;
    const send = AgentRuntime.prototype.sendMessage;
    const intercept =
      stage === "receipt verification"
        ? vi.spyOn(DirectBus.prototype, "run").mockImplementation(function (
            this: DirectBus,
            hook,
            guard,
          ) {
            return run.call(
              this,
              (hop) => {
                if (
                  hop.from.identity.party === PROVIDER &&
                  hop.to.identity.actor === ERRAND &&
                  hop.out.kind === "deliver"
                ) {
                  const receive = hop.to.receive.bind(hop.to);
                  vi.spyOn(hop.to, "receive").mockImplementationOnce(async (...args) => {
                    await pause();
                    return receive(...args);
                  });
                }
                return hook?.(hop);
              },
              guard,
            );
          })
        : vi.spyOn(AgentRuntime.prototype, "sendMessage").mockImplementation(async function (
            this: AgentRuntime,
            ...args: Parameters<AgentRuntime["sendMessage"]>
          ) {
            if (this.identity.party === PROVIDER && args[1].kind === "deliver") await pause();
            return send.apply(this, args);
          });
    const tab = stage.startsWith("another tab") ? await f.open() : host;
    const buying = expect(host.tools.buyProduct(socks)).rejects.toThrow(/stopped/i);
    try {
      await entered.promise;
      expect(f.savedRow()[1].snapshot.payments).toEqual(previous);
      if (tab !== host) {
        expect(tab.readOnly).toBe(true);
        await expect(tab.tools.buyProduct(socks)).rejects.toThrow(/another tab/);
        expect(f.savedRow()[1].snapshot.payments).toEqual(previous);
      }
      const stopping = tab.stop();
      await vi.waitFor(async () => expect((await f.storage.loadControl()).stops).toHaveLength(1));
      release.resolve();
      await Promise.all([buying, stopping]);
    } finally {
      release.resolve();
      intercept.mockRestore();
    }
    expect(host.stopped).toBe(true);
    expect(host.receipts()).toHaveLength(1);
    expect(f.savedRow()[1].snapshot.payments).toEqual(previous);
    if (tab !== host) await tab.close();
    await host.close();
    const restored = await f.open();
    expect(restored.stopped).toBe(true);
    await restored.resume();
    expect(restored.pending()).toEqual([]);
    expect(restored.receipts()).toHaveLength(1);
    expect(restored.meters()).toMatchObject([{ used: { minor: 1200 } }]);
    await restored.close();
  });

  it.each([
    "before bank release",
    "during lender reply verification",
  ] as const)("stops the mortgage flow %s and stays stopped after reload", async (stage) => {
    const f = fixture();
    const host = await f.open();
    const tab = await f.open();
    await host.tools.applyForDecision("org:north");
    const face = faceCheck(host);
    const faceJws = await host.signApproval(face, "approve");
    let action: () => Promise<unknown> = () => host.admitFaceCheck(faceJws);
    let sharing: { ask: ReturnType<typeof approval>; jws: string } | undefined;
    if (stage === "during lender reply verification") {
      expect(await action()).toMatchObject({ status: "approval" });
      const ask = approval(host);
      const jws = await host.signApproval(ask, "approve");
      sharing = { ask, jws };
      action = () => host.answer(ask, jws);
    }
    const entered = deferred();
    const release = deferred();
    const run = DirectBus.prototype.run;
    let released = false;
    const bankReleases = vi.fn();
    const intercept = vi.spyOn(DirectBus.prototype, "run").mockImplementation(function (
      this: DirectBus,
      hook,
      guard,
    ) {
      return run.call(
        this,
        (hop) => {
          if (
            stage === "during lender reply verification" &&
            hop.from.identity.party === NORTH.party &&
            hop.to.identity.actor === ERRAND &&
            hop.out.kind === "deliver" &&
            "operation" in hop.out.message.body &&
            hop.out.message.body.operation?.id === PREQUAL_OP.id
          ) {
            const receive = hop.to.receive.bind(hop.to);
            vi.spyOn(hop.to, "receive").mockImplementationOnce(async (...args) => {
              entered.resolve();
              await release.promise;
              return receive(...args);
            });
          }
          return hook?.(hop);
        },
        (hop) => {
          if (
            stage === "before bank release" &&
            hop.to.identity.party === HARBOUR &&
            hop.out.kind === "invoke" &&
            "operation" in hop.out.message.body &&
            hop.out.message.body.operation?.id === BALANCE_OP.id
          ) {
            if (!released) {
              entered.resolve();
              return release.promise;
            }
            const permission = guard?.(hop) ?? true;
            if (permission === true) bankReleases();
            return permission;
          }
          return guard?.(hop) ?? true;
        },
      );
    });
    const applying = expect(action()).rejects.toThrow(/stopped/);
    try {
      await entered.promise;
      await tab.stop();
      released = true;
      release.resolve();
      await applying;
    } finally {
      released = true;
      release.resolve();
      intercept.mockRestore();
    }
    expect(bankReleases).not.toHaveBeenCalled();
    expect(host.pending()).toEqual([]);
    await tab.close();
    await host.close();
    const restored = await f.open();
    expect(restored.stopped).toBe(true);
    expect(restored.pending()).toEqual([]);
    expect(f.savedRow()[1].snapshot.payments).toEqual([]);
    await restored.resume();
    if (sharing) {
      // The sharing approval was signed before the stop, so the engine refuses it for the stop.
      expect(await restored.answer(sharing.ask, sharing.jws)).toMatchObject({
        reason: "stopped-by-principal",
        outbound: [],
      });
    } else {
      expect(await restored.admitFaceCheck(faceJws)).toEqual({
        status: "blocked",
        reason: "missing-context",
      });
    }
    expect(
      (await restored.trace()).events.some(
        ({ agent, kind, packet }) =>
          agent === NORTH.party && kind === "message-out" && packet?.kind === "deliver",
      ),
    ).toBe(false);
    expect(await restored.tools.applyForDecision("org:north")).toMatchObject({
      status: "face-check",
    });
    expect(faceCheck(restored).actionDigest).not.toBe(face.actionDigest);
    await restored.close();
  });
});

describe("failed exchanges and mandate races", () => {
  it.each([
    "payment submission",
    "lender acceptance",
    "evidence delivery",
    "decision reply",
    "evidence release",
  ] as const)("consumes the exact signed approval after failed %s", async (stage) => {
    const f = fixture();
    const host = await f.open();
    const purchase = stage === "payment submission";
    if (purchase) await host.tools.buyProduct(socks);
    else {
      await host.tools.applyForDecision("org:north");
      expect(
        await host.admitFaceCheck(await host.signApproval(faceCheck(host), "approve")),
      ).toMatchObject({ status: "approval" });
    }
    const ask = approval(host);
    const jws = await host.signApproval(ask, "approve");
    const failed = vi.fn();
    const run = DirectBus.prototype.run;
    const original = AgentRuntime.prototype.submitApproval;
    const intercept =
      stage === "evidence release"
        ? vi.spyOn(AgentRuntime.prototype, "submitApproval").mockImplementation(async function (
            this: AgentRuntime,
            ...args: Parameters<AgentRuntime["submitApproval"]>
          ) {
            if (!args[1]?.consumeOnly) {
              // Execute the original submission before failing the exchange. The replacement
              // checkpoint must consume the same signature without doing any release.
              await original.apply(this, args);
              failed();
              throw new Error("release failed");
            }
            return original.apply(this, args);
          })
        : vi.spyOn(DirectBus.prototype, "run").mockImplementation(function (
            this: DirectBus,
            hook,
            guard,
          ) {
            return run.call(
              this,
              (hop) => {
                const { from, to, out } = hop;
                const match =
                  stage === "payment submission"
                    ? to.identity.party === PROVIDER && out.kind === "invoke"
                    : stage === "lender acceptance"
                      ? to.identity.party === NORTH.party && out.kind === "accept"
                      : stage === "evidence delivery"
                        ? to.identity.party === NORTH.party && out.kind === "deliver"
                        : from.identity.party === NORTH.party && out.kind === "deliver";
                if (match) {
                  failed();
                  throw new Error("peer exchange failed");
                }
                return hook?.(hop);
              },
              guard,
            );
          });
    try {
      expect(await host.answer(ask, jws)).toMatchObject({
        reason: "execution-failed",
        signedDecision: "approve",
        ...(purchase ? { purchase: { status: "blocked" } } : { mortgage: { status: "blocked" } }),
      });
      expect(failed).toHaveBeenCalledOnce();
    } finally {
      intercept.mockRestore();
    }
    expect(host.pending()).toEqual([]);
    expect(f.savedRow()[1].snapshot.payments).toEqual([]);
    await host.close();
    const restored = await f.open();
    expect(await restored.answer(ask, jws)).toMatchObject({
      reason: "approval-denied",
      outbound: [],
      detail: "approval already used",
    });
    expect((await restored.exportRecords())?.records.filter((record) => record === jws)).toEqual([
      jws,
    ]);
    if (purchase) {
      expect(await restored.tools.buyProduct(socks)).toMatchObject({ status: "approval" });
    } else {
      expect(await restored.tools.applyForDecision("org:north")).toMatchObject({
        status: "face-check",
      });
      expect(
        await restored.admitFaceCheck(await restored.signApproval(faceCheck(restored), "approve")),
      ).toMatchObject({ status: "approval" });
    }
    expect(approval(restored).actionDigest).not.toBe(ask.actionDigest);
    expect(f.savedRow()[1].snapshot.payments).toEqual([]);
    await restored.close();
  });

  it.each([
    "mandate",
    "representation",
  ] as const)("refuses a superseded raise while its %s signature is in flight", async (stage) => {
    const f = fixture();
    const host = await f.open();
    await limit(host, 1500);
    await host.tools.buyProduct(socks);
    await host.tools.buyProduct(socks);
    const old = host.mandateDraft(
      {
        kind: "monthly",
        store: "store:stride",
        limit: { minor: 10000, currency: "USD" },
      },
      approval(host),
    );
    const entered = deferred();
    const release = deferred();
    const original = CompactSign.prototype.sign;
    let calls = 0;
    const signing = vi.spyOn(CompactSign.prototype, "sign").mockImplementation(async function (
      this: CompactSign,
      ...args: Parameters<CompactSign["sign"]>
    ) {
      if (++calls === (stage === "mandate" ? 1 : 2)) {
        entered.resolve();
        await release.promise;
      }
      return original.apply(this, args);
    });
    const raising = expect(host.setMandate(old)).rejects.toThrow(/draft changed/);
    try {
      await entered.promise;
      await host.changeSpending({ kind: "off", store: "store:stride" });
      release.resolve();
      await raising;
    } finally {
      release.resolve();
      signing.mockRestore();
    }
    expect(host.meters()).toEqual([]);
    expect(f.savedRow()[1].snapshot.payments).toHaveLength(1);
    const versions = (await host.exportRecords())?.records
      .map((jws) => decodeJwt(jws))
      .filter(({ type }) => type === "OwnerMandate")
      .map(({ version }) => version);
    expect(versions).toEqual([1, 2, 3]);
    await host.close();
  });

  it.each([
    "before checkout starts",
    "during payment authorisation",
    "during receipt signing",
  ] as const)("aborts an old-version purchase when turn-off is signed %s", async (stage) => {
    const f = fixture();
    const host = await f.open();
    await limit(host, 2500);
    expect(await host.tools.buyProduct(socks)).toMatchObject({ status: "settled" });
    const previous = f.savedRow()[1].snapshot.payments;
    const entered = deferred();
    const release = deferred();
    const pause = async () => {
      entered.resolve();
      await release.promise;
    };
    const send = AgentRuntime.prototype.sendMessage;
    const invoke = AgentRuntime.prototype.startInvocation;
    const mint = AgentRuntime.prototype.mintIdentifier;
    const intercept =
      stage === "before checkout starts"
        ? vi.spyOn(AgentRuntime.prototype, "mintIdentifier").mockImplementation(async function (
            this: AgentRuntime,
          ) {
            const id = await mint.call(this);
            if (this.identity.party === "store:stride") await pause();
            return id;
          })
        : stage === "during payment authorisation"
          ? vi.spyOn(AgentRuntime.prototype, "startInvocation").mockImplementation(async function (
              this: AgentRuntime,
              ...args: Parameters<AgentRuntime["startInvocation"]>
            ) {
              const result = await invoke.apply(this, args);
              if (this.identity.actor === ERRAND && args[0].peer.actor.includes("payment-provider"))
                await pause();
              return result;
            })
          : vi.spyOn(AgentRuntime.prototype, "sendMessage").mockImplementation(async function (
              this: AgentRuntime,
              ...args: Parameters<AgentRuntime["sendMessage"]>
            ) {
              if (this.identity.party === PROVIDER && args[1].kind === "deliver") await pause();
              return send.apply(this, args);
            });
    const buying = expect(host.tools.buyProduct(socks)).rejects.toThrow(/mandate changed/);
    const signed = vi.spyOn(CompactSign.prototype, "sign");
    try {
      await entered.promise;
      signed.mockClear();
      const turnOff = host.changeSpending({ kind: "off", store: "store:stride" });
      const changing = expect(turnOff).resolves.toBeUndefined();
      await vi.waitFor(() => expect(signed).toHaveBeenCalledTimes(2));
      await Promise.all(signed.mock.results.map(({ value }) => value));
      // The signing helper verifies each produced JWS before the host accepts it.
      await vi.waitFor(() => expect(signed).toHaveBeenCalledTimes(2), { interval: 10 });
      release.resolve();
      await Promise.all([buying, changing]);
    } finally {
      release.resolve();
      intercept.mockRestore();
      signed.mockRestore();
    }
    expect(f.savedRow()[1].snapshot.payments).toEqual(previous);
    expect(host.receipts()).toHaveLength(1);
    expect(host.meters()).toEqual([]);
    await host.stop();
    await host.close();
    const restored = await f.open();
    await restored.resume();
    expect(restored.meters()).toEqual([]);
    expect(await restored.tools.buyProduct(socks)).toMatchObject({ status: "approval" });
    expect(restored.receipts()).toHaveLength(1);
    await restored.close();
  });
});

const legacyClock = "2026-11-13T12:00:00.000Z";

it("compares the exact legacy signed approval times as instants at expiry", async () => {
  const f = fixture(legacyClock);
  const host = await f.open();
  await host.tools.buyProduct(socks);
  const ask = approval(host);
  const draft = host.approvalDraft(ask, "approve");
  const { principal } = f.savedRow()[1].snapshot;
  for (const [issuedAt, validUntil, detail] of [
    ["2026-11-13T11:00:00Z", "2026-11-13T12:00:00Z", "approval expired"],
    ["2026-11-13T12:00:00.001Z", "2026-11-13T12:10:00Z", "approval not yet issued"],
    ["2026-11-13T10:00:00+02:00", "2026-11-13T13:00:00+02:00", "approval expired"],
  ]) {
    const jws = await sign(
      principal,
      encodePayload({ ...draft, issuedAt, validUntil }),
      "awp-approval+jws",
    );
    expect(await host.answer(ask, jws)).toMatchObject({
      reason: "approval-denied",
      detail,
      outbound: [],
    });
    expect(approval(host)).toEqual(ask);
    expect(f.savedRow()[1].snapshot.payments).toEqual([]);
  }
  const valid = await sign(
    principal,
    encodePayload({
      ...draft,
      issuedAt: "2026-11-13T12:00:00Z",
      validUntil: "2026-11-13T12:10:00Z",
    }),
    "awp-approval+jws",
  );
  expect(await host.answer(ask, valid)).toMatchObject({ purchase: { status: "settled" } });
  expect(f.savedRow()[1].snapshot.payments).toHaveLength(1);
  await host.close();
});

it.each([
  ["expired", { expiresAt: legacyClock }],
  ["wrong-audience", { to: { actor: "agent:elsewhere" } }],
])("pauses the mortgage after the exact legacy %s bank reply", async (reason, overrides) => {
  const f = fixture(legacyClock);
  const host = await f.open();
  await host.tools.applyForDecision("org:north");
  const approvalJws = await host.signApproval(faceCheck(host), "approve");
  const key = required(f.savedRow()[1].snapshot.runtimes[HARBOUR]?.actorKey);
  const run = DirectBus.prototype.run;
  const applied = vi.fn();
  const intercept = vi.spyOn(DirectBus.prototype, "run").mockImplementation(function (
    this: DirectBus,
    hook,
    guard,
  ) {
    return run.call(
      this,
      (hop) => {
        if (
          hop.from.identity.party === HARBOUR &&
          hop.to.identity.actor === ERRAND &&
          hop.out.kind === "deliver"
        ) {
          const receive = hop.to.receive.bind(hop.to);
          vi.spyOn(hop.to, "receive").mockImplementationOnce(async (_wire, meta) => {
            const jws = await new CompactSign(
              encodePayload({
                ...hop.out.message,
                id: "urn:errand:bank-balance",
                createdAt: "2026-11-13T11:59:00.000Z",
                expiresAt: "2026-11-13T12:01:00.000Z",
                ...overrides,
              }),
            )
              .setProtectedHeader({ alg: key.alg, kid: key.kid, typ: "awp-message+jws" })
              .sign(key.privateKey);
            const result = await receive({ format: "awp-jws-compact/0.1", jws }, meta);
            applied(result.reason);
            return result;
          });
        }
        return hook?.(hop);
      },
      guard,
    );
  });
  try {
    expect(await host.admitFaceCheck(approvalJws)).toEqual({ status: "blocked", reason });
    expect(applied).toHaveBeenCalledExactlyOnceWith(reason);
    expect(host.pending()).toEqual([]);
    expect(
      (await host.trace()).events.some(
        ({ agent, kind, packet }) =>
          agent === NORTH.party && kind === "message-in" && packet?.kind === "invoke",
      ),
    ).toBe(false);
  } finally {
    intercept.mockRestore();
    await host.close();
  }
});

it.each([
  ["expired", "2026-11-13T11:45:00.000Z", legacyClock],
  ["future", "2026-11-14T12:00:00.000Z", "2026-11-14T12:15:00.000Z"],
])("refuses the exact legacy %s face-check timestamp", async (_stage, issuedAt, validUntil) => {
  const f = fixture(legacyClock);
  const host = await f.open();
  await host.tools.applyForDecision("org:north");
  const face = faceCheck(host);
  const key = required(
    f.savedRow()[1].snapshot.runtimes["https://id-provider.example/#org"]?.ownerKey,
  );
  const attestation = faceCheckAttestation({
    at: issuedAt,
    actionDigest: face.actionDigest,
    operation: face.intent.operation,
    challenge: face.intent.parameters.challenge as NonNullable<
      Parameters<typeof faceCheckAttestation>[0]["challenge"]
    >,
  });
  const proof = await sourceClaim(key, {
    ...attestation,
    subject: SAM,
    approves: { ...(attestation.approves as object), actor: ERRAND },
    validUntil,
    simulated: true,
  });
  const jws = await host.signApproval(face, "approve");
  expect(await host.admitFaceCheck(jws, proof.value)).toMatchObject({ status: "blocked" });
  expect(faceCheck(host)).toEqual(face);
  expect(
    (await host.trace()).events.some(
      ({ agent, kind, packet }) =>
        agent === HARBOUR && kind === "message-out" && packet?.kind === "deliver",
    ),
  ).toBe(false);
  await host.close();
});
