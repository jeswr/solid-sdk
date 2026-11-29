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
        kind: "awp-mandate+jws" | "awp-approval+jws" | "awp-principal-instruction+jws",
      ): Promise<AuthorizationResult> => ({
        status: "verified",
        challenge:
          kind === "awp-mandate+jws"
            ? digestOf(JSON.parse(new TextDecoder().decode(bytes)))
            : Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("base64url"),
      }),
    ),
  };
  return {
    storage,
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
    await first.close();
    const restored = await f.open();
    expect(restored.stopped).toBe(true);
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
    const session = new Session({ pace: 0 });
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
