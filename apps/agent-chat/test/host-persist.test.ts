// AUTHORED-BY Codex GPT-6.2 Sol
import { CompactSign, calculateJwkThumbprint, exportJWK, generateKeyPair } from "jose";
import { describe, expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import type { EngineSnapshot } from "../src/engine/host/persist.js";
import { Session } from "../src/engine/session.js";
import { indexedDbEngineStorage, type PeerEvent } from "../src/engine/storage.js";

type Row = { snapshot?: unknown; interrupted?: boolean };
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

// The same staged-write, structured-cloning IndexedDB double as storage.test.ts,
// with multiple staged writes and a barrier before transaction completion.
function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing persistence fixture value");
  return value;
}

function fixture() {
  const databases = new Map<string, Map<IDBValidKey, Row>>();
  let failCheckpoint: "abort" | "throw" | undefined;
  let beforeCommit: (() => Promise<void>) | undefined;
  let afterBegin: (() => Promise<void>) | undefined;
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
          const tx = {
            onabort: () => {},
            oncomplete: () => {},
            error: new Error("write aborted"),
            abort() {
              aborted = true;
              tx.onabort();
            },
            objectStore: () => ({
              get(key: IDBValidKey) {
                const read = { result: undefined as unknown, onsuccess: () => {} };
                reads.push(() => {
                  read.result = structuredClone(rows.get(key));
                  read.onsuccess();
                });
                return read;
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
              delete(key: IDBValidKey) {
                writes.set(key, undefined);
              },
            }),
          };
          queueMicrotask(async () => {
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
              else rows.set(key, value);
            }
            if (afterBegin && [...writes.values()].some((row) => row?.interrupted)) {
              const wait = afterBegin;
              afterBegin = undefined;
              await wait();
            }
            tx.oncomplete();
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
    storage,
    now: () => new Date("2026-11-29T10:00:00Z"),
    authorize: vi.fn(async () => new Uint8Array([33, 54, 87, 107])),
  };
  return {
    storage,
    demo: indexedDbEngineStorage(true, { open }),
    open: (demoMode = false) =>
      EngineHost.open({
        ...options,
        demoMode,
        storage: demoMode ? indexedDbEngineStorage(true, { open }) : storage,
        peers: peers(),
      }),
    options,
    rows: () => required(databases.get("errand")),
    failNextCheckpoint: (method: "abort" | "throw") => {
      failCheckpoint = method;
    },
    pauseNextCheckpoint: (wait: () => Promise<void>) => {
      beforeCommit = wait;
    },
    pauseAfterBegin: (wait: () => Promise<void>) => {
      afterBegin = wait;
    },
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

describe("engine host persistence", { timeout: 30_000 }, () => {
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
    if (attack === "record") required(shopper.entries?.[0]).record.type = "changed";
    if (attack === "missing entry") required(shopper.entries).pop();
    if (attack === "missing ledger") delete shopper.entries;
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
    f.pauseAfterBegin(() => {
      entered();
      return gate;
    });
    const published = vi.fn();
    writer.subscribe(published);
    const buying = expect(writer.tools.buyProduct(jacket)).rejects.toThrow(/stopped/i);
    await begun;
    await second.stop();
    expect((await f.storage.load()).stops).toHaveLength(1);
    release();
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
    expect((await f.storage.load()).snapshot).toBeUndefined();
    expect((await f.demo.load()).snapshot).toBeUndefined();
  });

  it("works in memory when storage is unavailable", async () => {
    const host = await EngineHost.open({
      commit: "test",
      storage: indexedDbEngineStorage(false, {
        open: () => {
          throw new Error("unavailable");
        },
      }),
    });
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
