// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-d)
import {
  AgentRuntime,
  digestOf,
  faceCheckAttestation,
  verifyLedger,
} from "@jeswr/agent-reference/host";
import { CompactSign, calculateJwkThumbprint, decodeJwt, exportJWK, generateKeyPair } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { type AuthorizationResult, type EngineSnapshot, sign } from "../src/engine/host/persist.js";
import { ERRAND, encodePayload, newUrn, SAM, sourceClaim } from "../src/engine/host/world.js";
import { Session } from "../src/engine/session.js";
import { indexedDbEngineStorage, type PeerEvent } from "../src/engine/storage.js";
import { type PasskeyEnv, verifySigningChallenge } from "../src/ui/passkey.js";
import { approval, faceCheck } from "./helpers/host.js";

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

type KeyRange = { lower: string; upper: string; lowerOpen: boolean; upperOpen: boolean };

beforeAll(() => {
  vi.stubGlobal("IDBKeyRange", {
    bound(lower: string, upper: string, lowerOpen: boolean, upperOpen: boolean): KeyRange {
      return { lower, upper, lowerOpen, upperOpen };
    },
  });
});
afterAll(() => vi.unstubAllGlobals());

// The same staged-write, structured-cloning IndexedDB double as storage.test.ts,
// with multiple staged writes and a barrier before transaction completion.
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing persistence fixture value");
  return value;
}

function fixture() {
  let at = Date.parse("2026-11-29T10:00:00Z");
  const databases = new Map<string, Map<IDBValidKey, Row>>();
  let failCheckpoint: "abort" | "throw" | undefined;
  let beforeCommit: (() => Promise<void>) | undefined;
  let afterCommit: (() => Promise<void>) | undefined;
  let ledgerWrites = 0;
  const transactions = new Map<string, Promise<void>>();
  const open = (name: string) => {
    const rows = databases.get(name) ?? new Map();
    databases.set(name, rows);
    const request = {
      onsuccess: () => {},
      result: {
        transaction: () => {
          const writes = new Map<IDBValidKey, Row | undefined>();
          const reads: (() => void)[] = [];
          let aborted = false;
          const read = <T>(get: () => T) => {
            const request = { result: undefined as T | undefined, onsuccess: () => {} };
            reads.push(() => {
              request.result = structuredClone(get());
              request.onsuccess();
            });
            return request;
          };
          const keysIn = ({ lower, upper, lowerOpen, upperOpen }: KeyRange) =>
            [...rows.keys()]
              .filter(
                (key) =>
                  typeof key === "string" &&
                  (key > lower || (!lowerOpen && key === lower)) &&
                  (key < upper || (!upperOpen && key === upper)),
              )
              .sort();
          const tx = {
            onabort: () => {},
            oncomplete: () => {},
            error: new Error("write aborted"),
            abort() {
              aborted = true;
              tx.onabort();
            },
            objectStore: () => ({
              get: (key: IDBValidKey) => read(() => rows.get(key)),
              getAllKeys: (range: KeyRange) => read(() => keysIn(range)),
              getAll: (range: KeyRange) => read(() => keysIn(range).map((key) => rows.get(key))),
              add(value: Row, key: IDBValidKey) {
                if (rows.has(key) || writes.has(key)) {
                  tx.abort();
                  return;
                }
                writes.set(key, structuredClone(value));
              },
              put(value: Row, key: IDBValidKey) {
                if (
                  failCheckpoint === "throw" &&
                  [...writes.values()].some((row) => row?.snapshot)
                ) {
                  failCheckpoint = undefined;
                  throw new Error("second row failed");
                }
                writes.set(key, structuredClone(value));
              },
              delete(query: string | KeyRange) {
                for (const key of typeof query === "string" ? [query] : keysIn(query)) {
                  writes.set(key, undefined);
                }
              },
            }),
          };
          const finished = (transactions.get(name) ?? Promise.resolve()).then(async () => {
            for (const read of reads) read();
            if (aborted) return;
            const checkpoint = [...writes.values()].some((row) => row?.snapshot);
            if (checkpoint && beforeCommit) {
              const wait = beforeCommit;
              beforeCommit = undefined;
              await wait();
            }
            if (checkpoint && failCheckpoint === "abort") {
              failCheckpoint = undefined;
              tx.abort();
              return;
            }
            for (const [key, value] of writes) {
              if (value === undefined) rows.delete(key);
              else {
                rows.set(key, value);
                if (value.record) ledgerWrites++;
                const snapshot = value.snapshot as MutableCheckpoint | undefined;
                for (const runtime of Object.values(snapshot?.runtimes ?? {}))
                  ledgerWrites += runtime.entries?.length ?? 0;
              }
            }
          });
          transactions.set(name, finished);
          void finished.then(() => {
            if (!aborted) tx.oncomplete();
          });
          return tx;
        },
      },
    };
    queueMicrotask(() => request.onsuccess());
    return request as unknown as IDBOpenDBRequest;
  };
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
        _kind: "awp-mandate+jws" | "awp-approval+jws" | "awp-principal-instruction+jws",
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
const jacket = "p:stormshell";
async function limit(host: EngineHost, minor: number) {
  await host.changeSpending({
    store: "store:stride",
    kind: "monthly",
    limit: { minor, currency: "USD" },
  });
}

describe("engine host persistence", { timeout: 120_000 }, () => {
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
    expect(restored.stopped).toBe(!stopped);
    await restored.close();
  });

  it("discards a correctly signed representation whose digest does not match the checkpoint", async () => {
    const f = fixture();
    const first = await f.open();
    await first.close();
    const [, row] = f.savedRow();
    const runtime = required(row.snapshot.runtimes[SAM]);
    const original = decodeJwt(required(runtime.representation));
    const replacement = await sign(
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

  it("restores Session chats, receipts and limit meters before the next purchase", async () => {
    const f = fixture();
    const open = () => new Session({ ...f.options, peers: f.peers(), demoMode: true });
    const first = open();
    await first.engine.ready;
    const authorize = f.options.authorize;
    const draft = first.engine.draftSetup();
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
    await writer.engine.setup(writer.engine.draftSetup(), f.options.authorize);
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

  it("retains the writer across Start over and clears the read-only Session", async () => {
    const f = fixture();
    const open = () => new Session({ ...f.options, peers: f.peers(), demoMode: true });
    const writer = open();
    await writer.engine.ready;
    await writer.engine.setup(writer.engine.draftSetup(), f.options.authorize);
    await writer.send("Old fictional chat");
    const follower = open();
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
        }),
      { timeout: 30000 },
    );
    expect(writer.engine.getState()).toMatchObject({
      readOnly: false,
      needsSetup: true,
      stopped: false,
    });
    await writer.engine.close();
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
      signing.mock.calls.filter(
        ([algorithm]) =>
          algorithm === "ECDSA" || (typeof algorithm === "object" && algorithm.name === "ECDSA"),
      );
    try {
      const first = await f.open(false, true);
      expect(principalSignatures()).toHaveLength(0);
      expect(f.options.authorize).not.toHaveBeenCalled();
      await first.setMandate(first.mandateDraft());
      const initial = f.savedRow()[1].snapshot.runtimes[SAM]?.representation;
      f.advance(1_000);
      await limit(first, 3000);
      const changed = required(f.savedRow()[1].snapshot.runtimes[SAM]?.representation);
      expect(changed).not.toBe(initial);
      expect(decodeJwt(changed).issuedAt).toBe(f.options.now().toISOString());
      expect(principalSignatures()).toHaveLength(4);
      await first.close();

      signing.mockClear();
      f.options.authorize.mockClear();
      const create = vi.spyOn(AgentRuntime, "create");
      try {
        const restored = await f.open();
        expect(restored.notices).toEqual([]);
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
      reason: "approval-denied",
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

  it("moves older inline ledger entries to rows while preserving spent amounts", async () => {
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
    await f.storage.begin(saved.generation);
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
  });

  it("keeps model-supplied JavaScript and HTML inert as text", async () => {
    const session = new Session({ demoMode: true });
    await session.engine.ready;
    await session.engine.setup(session.engine.draftSetup(), async (_b, _k, challenge) => ({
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
