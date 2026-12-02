// AUTHORED-BY Claude Opus 5.5
// Regression tests for the second delta review of c1292b928 (P1–P4); each case started as one
// of the reviewer's probes.
import type { StorageClient } from "@jeswr/storage-client";
import * as decoding from "lib0/decoding";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { applyUntrusted, isDecodableUpdate } from "./apply.js";
import { currentDeletions, diffSince, newDeletions } from "./delete-set.js";
import { FakeRelay, type FakeSocket } from "./testRelay.js";
import { hooked, makeStorage, members, withRealtime } from "./testStorage.js";
import { type YSolidOptions, YSolidProvider } from "./y-solid-provider.js";

const providers: YSolidProvider[] = [];
const relays: FakeRelay[] = [];
afterEach(() => {
  for (const provider of providers.splice(0)) void provider.destroy({ flush: false });
  for (const relay of relays.splice(0)) relay.destroy();
});

function open(options: Partial<YSolidOptions> & Pick<YSolidOptions, "storage" | "container">) {
  const provider = new YSolidProvider({
    doc: new Y.Doc(),
    debounceMs: 300,
    compaction: false,
    ...options,
  });
  providers.push(provider);
  return provider;
}

function lossyRelay(): FakeRelay {
  const relay = new FakeRelay();
  relays.push(relay);
  const accept = relay.accept.bind(relay);
  relay.accept = (socket: FakeSocket) => {
    accept(socket);
    const peer = socket.peer;
    if (!peer) return;
    const receive = peer.receive.bind(peer);
    peer.receive = (bytes: Uint8Array) => {
      const decoder = decoding.createDecoder(bytes);
      if (decoding.readVarUint(decoder) === 0 && decoding.readVarUint(decoder) === 0) {
        receive(bytes);
      }
    };
  };
  return relay;
}

function live(relay: FakeRelay) {
  return {
    fetch: relay.fetch,
    debounceMs: 0,
    live: { roomTemplate: relay.roomTemplate, WebSocket: relay.socketClass },
  };
}

async function deleteDocument(storage: StorageClient, container: string): Promise<void> {
  for (const url of await members(storage, container)) {
    await storage.delete(url, { ifMatch: (await storage.head(url)).etag as string });
  }
  await storage.delete(container, { ifMatch: (await storage.head(container)).etag as string });
}

async function exists(storage: StorageClient, url: string): Promise<boolean> {
  try {
    await storage.head(url);
    return true;
  } catch {
    return false;
  }
}

describe("P1: destroy() is awaitable, discardable and abortable", () => {
  for (const protocol of ["solid", "lws"] as const) {
    it(`await destroy({ flush: false }) then delete: the document stays deleted (${protocol})`, async () => {
      const { storage, container } = await makeStorage(protocol);
      const p = open({ storage, container });
      await p.whenSynced;
      p.doc.getText("t").insert(0, "typed");
      await p.destroy({ flush: false });
      await deleteDocument(storage, container);
      await new Promise((r) => setTimeout(r, 30));
      expect(await exists(storage, container)).toBe(false);
    });
  }

  it("await destroy() completes the final write", async () => {
    const { storage, container } = await makeStorage();
    const p = open({ storage, container });
    await p.whenSynced;
    p.doc.getText("t").insert(0, "kept");
    await p.destroy();
    expect(await members(storage, container)).toHaveLength(1);
    // A later call returns the same settled promise.
    await p.destroy();
  });

  it("destroy({ flush: false }) aborts a final write an earlier destroy() started", async () => {
    const { storage, container } = await makeStorage();
    const p = open({ storage, container });
    await p.whenSynced;
    p.doc.getText("t").insert(0, "late");
    const first = p.destroy();
    await p.destroy({ flush: false });
    await first;
    await deleteDocument(storage, container);
    await new Promise((r) => setTimeout(r, 30));
    expect(await exists(storage, container)).toBe(false);
  });

  it("honours an AbortSignal and never rejects", async () => {
    const { storage, container } = await makeStorage();
    const aborted = open({ storage, container });
    await aborted.whenSynced;
    aborted.doc.getText("t").insert(0, "x");
    await aborted.destroy({ signal: AbortSignal.abort() });
    expect(await members(storage, container)).toEqual([]);

    const later = new AbortController();
    const slow = hooked(storage, async (method) => {
      if (method === "create") {
        later.abort();
        await new Promise((r) => setTimeout(r, 5));
      }
    });
    const p = open({ storage: slow, container });
    await p.whenSynced;
    p.doc.getText("t").insert(0, "y");
    await expect(p.destroy({ signal: later.signal })).resolves.toBeUndefined();
    expect(await members(storage, container)).toEqual([]);

    const failing = hooked(storage, (method) => {
      if (method === "create") throw new Error("down");
    });
    const q = open({ storage: failing, container });
    await q.whenSynced;
    q.doc.getText("t").insert(0, "z");
    await expect(q.destroy()).resolves.toBeUndefined();
  });

  it("discards the unconfirmed live diff with { flush: false }", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = lossyRelay();
    const p = open({ storage: withRealtime(plain), container, ...live(relay) });
    await vi.waitFor(() => expect(p.synced && p.status === "connected").toBe(true));
    p.doc.getText("t").insert(0, "unsent");
    await p.destroy({ flush: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(await members(plain, container)).toEqual([]);
  });

  it("can be called without awaiting (fire-and-forget cleanup)", async () => {
    const { storage, container } = await makeStorage();
    const p = open({ storage, container });
    await p.whenSynced;
    p.doc.getText("t").insert(0, "bye");
    p.destroy();
    await vi.waitFor(async () => expect(await members(storage, container)).toHaveLength(1));
  });
});

describe("P2: live writes carry only deletions not yet written", () => {
  it("does not grow per delete-and-flush, and a reader rebuilds the text", async () => {
    const { storage: plain, container } = await makeStorage();
    const relay = lossyRelay();
    const p = open({ storage: withRealtime(plain), container, ...live(relay) });
    await vi.waitFor(() => expect(p.synced && p.status === "connected").toBe(true));
    const text = p.doc.getText("t");
    for (let i = 0; i < 40; i++) text.insert(text.length, `w${i} `);
    await p.flush();
    for (let i = 0; i < 10; i++) {
      text.delete(i * 3, 1);
      await p.flush();
    }
    const lens: number[] = [];
    for (const url of await members(plain, container)) {
      lens.push((await (await plain.read(url)).bytes()).byteLength);
    }
    // One insert write plus one small write per deletion; no write carries the growing set.
    expect(lens).toHaveLength(11);
    const deleteWrites = lens.filter((len) => len < 60);
    expect(deleteWrites).toHaveLength(10);
    expect(Math.max(...deleteWrites) - Math.min(...deleteWrites)).toBeLessThanOrEqual(2);
    const reader = open({ storage: plain, container, mode: "log" });
    await reader.whenSynced;
    expect(reader.doc.getText("t").toString()).toBe(text.toString());
  });

  it("subtracts written ranges and falls back to the full update when it cannot trim", () => {
    expect(
      newDeletions(
        new Map([
          [1, [[0, 10]]],
          [2, [[5, 2]]],
        ]),
        new Map([
          [
            1,
            [
              [2, 3],
              [7, 1],
            ],
          ],
          [2, [[0, 20]]],
        ]),
      ),
    ).toEqual(
      new Map([
        [
          1,
          [
            [0, 2],
            [5, 2],
            [8, 2],
          ],
        ],
      ]),
    );
    expect(newDeletions(new Map([[1, [[5, 2]]]]), new Map([[1, [[0, 1]]]]))).toEqual(
      new Map([[1, [[5, 2]]]]),
    );
    const doc = new Y.Doc();
    doc.getText("t").insert(0, "abcdef");
    doc.getText("t").delete(1, 2);
    const written = currentDeletions(doc);
    expect(diffSince(doc, Y.encodeStateVector(doc), written, false)).toBeUndefined();
    // Pending structs change the encoding: the full update comes back.
    const other = new Y.Doc();
    other.clientID = 5;
    other.getText("t").insert(0, "x");
    const sv = Y.encodeStateVector(other);
    other.getText("t").insert(1, "y");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, sv)); // missing its base: pending
    const full = Y.encodeStateAsUpdate(doc, Y.encodeStateVector(doc));
    const diff = diffSince(doc, Y.encodeStateVector(doc), new Map(), true);
    expect(diff?.update).toEqual(full);
    expect(isDecodableUpdate(diff?.update as Uint8Array)).toBe(true);
  });
});

describe("P3: disconnect() keeps denied while writes are refused", () => {
  it("returns to denied after recovery", async () => {
    const { storage: plain, container } = await makeStorage();
    let refuse = true;
    const guarded = hooked(plain, (method) => {
      if (method === "create" && refuse) {
        throw Object.assign(new Error("401"), { code: "unauthenticated" });
      }
    });
    const relay = new FakeRelay();
    relays.push(relay);
    const p = open({ storage: withRealtime(guarded), container, ...live(relay) });
    p.on("error", () => {});
    await vi.waitFor(() => expect(p.status).toBe("connected"));
    relay.openSockets()[0]?.serverClose(4403, "read-only");
    p.doc.getText("t").insert(0, "x");
    await expect(p.flush()).rejects.toThrow("401");
    await expect(p.disconnect()).rejects.toThrow("401");
    expect(p.status).toBe("read-only");
    refuse = false;
    await p.flush();
    expect(p.status).toBe("denied");
  });
});

describe("P4: decodable-but-bad incremental updates on the current Yjs", () => {
  function forge(victim: Y.Doc, base: Y.Doc, attack: (y: Y.Doc) => void): Uint8Array {
    const y = new Y.Doc();
    y.clientID = 777;
    Y.applyUpdate(y, Y.encodeStateAsUpdate(base));
    const sv = Y.encodeStateVector(y);
    attack(y);
    void victim;
    return Y.encodeStateAsUpdate(y, sv);
  }

  const cases: [string, () => { victim: () => Y.Doc; update: Uint8Array }][] = [
    [
      "map entry into a string item",
      () => {
        const victim = () => {
          const v = new Y.Doc();
          v.clientID = 1;
          v.getText("t").insert(0, "abc");
          return v;
        };
        const base = new Y.Doc();
        base.clientID = 1;
        base.getMap("m").set("k", new Y.Map());
        const update = forge(victim(), base, (y) => {
          y.getText("t").insert(0, "PART");
          (y.getMap("m").get("k") as Y.Map<number>).set("z", 1);
        });
        return { victim, update };
      },
    ],
    [
      "array into a formatted item",
      () => {
        const victim = () => {
          const v = new Y.Doc();
          v.clientID = 1;
          v.getText("t").insert(0, "abc", { bold: true });
          return v;
        };
        const base = new Y.Doc();
        base.clientID = 1;
        base.getMap("m").set("k", new Y.Array());
        const update = forge(victim(), base, (y) => {
          y.getText("t").insert(0, "PART");
          (y.getMap("m").get("k") as Y.Array<number>).insert(0, [1]);
        });
        return { victim, update };
      },
    ],
    [
      "XML children into a Y.Text",
      () => {
        const victim = () => {
          const v = new Y.Doc();
          v.clientID = 1;
          v.getMap("m").set("k", new Y.Text("hello"));
          v.getText("t").insert(0, "q");
          return v;
        };
        const base = new Y.Doc();
        base.clientID = 1;
        base.getMap("m").set("k", new Y.XmlElement("p"));
        const update = forge(victim(), base, (y) => {
          y.getText("t").insert(0, "PART");
          (y.getMap("m").get("k") as Y.XmlElement).insert(0, [new Y.XmlText("z")]);
        });
        return { victim, update };
      },
    ],
  ];

  for (const [name, make] of cases) {
    it(`${name}: direct apply does not throw and matches the scratch path`, () => {
      const { victim, update } = make();
      expect(isDecodableUpdate(update)).toBe(true);
      const direct = victim();
      expect(() => Y.applyUpdate(direct, update, "relay")).not.toThrow();
      const scratch = victim();
      const result = applyUntrusted(scratch, [update], "relay");
      expect(result.errors).toEqual([]);
      expect(direct.getText("t").toString()).toBe(scratch.getText("t").toString());
      expect(Y.encodeStateVector(direct)).toEqual(Y.encodeStateVector(scratch));
      expect(direct.getMap("m").toJSON()).toEqual(scratch.getMap("m").toJSON());
    });
  }
});

describe("final review: structural trim gate and destroy() waiting for compaction", () => {
  it("never trims while the document has pending deletions", () => {
    const source = new Y.Doc();
    source.clientID = 9;
    source.getText("t").insert(0, "abc");
    const before = Y.encodeStateVector(source);
    source.getText("t").delete(0, 1);
    const deleteOnly = Y.encodeStateAsUpdate(source, before);
    const doc = new Y.Doc();
    doc.getText("t").insert(0, "own");
    Y.applyUpdate(doc, deleteOnly); // deletes structs this doc does not have: pendingDs
    expect(doc.store.pendingDs).not.toBeNull();
    const vector = Y.encodeStateVector(doc);
    const diff = diffSince(doc, vector, currentDeletions(doc), true);
    expect(diff?.update).toEqual(Y.encodeStateAsUpdate(doc, vector));
  });

  it("await destroy() waits for a running compaction; { flush: false } aborts it", async () => {
    for (const discard of [false, true]) {
      const { storage, container } = await makeStorage();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let snapshotting = false;
      const slow = hooked(storage, async (method) => {
        if (method === "create" && snapshotting) await gate;
      });
      const p = open({ storage: slow, container, debounceMs: 0 });
      await p.whenSynced;
      for (const word of ["a", "b", "c"]) {
        p.doc.getText("t").insert(0, word);
        await p.flush();
      }
      snapshotting = true;
      const compaction = p.compact().catch(() => undefined);
      await new Promise((r) => setTimeout(r, 5));
      let settled = false;
      const destroyed = p.destroy(discard ? { flush: false } : {}).then(() => {
        settled = true;
      });
      await new Promise((r) => setTimeout(r, 5));
      expect(settled).toBe(false);
      release();
      await destroyed;
      await compaction;
      const left = await members(storage, container);
      if (discard) expect(left).toHaveLength(3);
      else expect(left.filter((u) => u.endsWith(".ysnap"))).toHaveLength(1);
      if (!discard) expect(left).toHaveLength(1);
    }
  });
});
