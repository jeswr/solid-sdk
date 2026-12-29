// AUTHORED-BY Claude Opus 5.5
// L1 / N3: which apply path each relay sync message takes, and what it costs.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import * as apply from "./apply.js";
import { FakeRelay } from "./testRelay.js";
import { makeStorage, withRealtime } from "./testStorage.js";
import { YSolidProvider } from "./y-solid-provider.js";

vi.mock("./apply.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./apply.js")>();
  return { ...original, applyUntrusted: vi.fn(original.applyUntrusted) };
});

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
});

describe("relay message apply paths", () => {
  it("sync step 2 goes through applyUntrusted; incremental updates take the cheap path", async () => {
    const { storage, container } = await makeStorage();
    const relay = new FakeRelay();
    relay.room(container).doc.getText("t").insert(0, "seeded", "seed");
    const spy = vi.mocked(apply.applyUntrusted);
    const make = () =>
      new YSolidProvider({
        doc: new Y.Doc(),
        storage: withRealtime(storage),
        container,
        compaction: false,
        fetch: relay.fetch,
        live: { roomTemplate: relay.roomTemplate, WebSocket: relay.socketClass },
      });
    const a = make();
    const b = make();
    cleanup.push(() => {
      a.destroy();
      b.destroy();
      relay.destroy();
    });
    await vi.waitFor(() => expect(a.doc.getText("t").toString()).toBe("seeded"));
    await vi.waitFor(() => expect(b.doc.getText("t").toString()).toBe("seeded"));
    const updates = (spy.mock.calls as unknown[][]).filter(
      ([doc, list]) => doc === a.doc && (list as Uint8Array[]).length === 1,
    );
    expect(updates.length).toBeGreaterThan(0); // a's sync step 2 payload
    spy.mockClear();
    for (let i = 0; i < 20; i++) b.doc.getText("t").insert(0, "k");
    await vi.waitFor(() => expect(a.doc.getText("t").toString()).toBe(`${"k".repeat(20)}seeded`));
    expect(spy.mock.calls.filter(([doc]) => doc === a.doc)).toHaveLength(0);
  });

  it("measures per-update cost on a ~1 MB document (scratch path vs probe + apply)", () => {
    const big = new Y.Doc();
    const text = big.getText("t");
    for (let i = 0; i < 2000; i++) text.insert(text.length, `${"x".repeat(500)}${i}\n`);
    const base = Y.encodeStateAsUpdate(big);
    const peer = new Y.Doc();
    Y.applyUpdate(peer, base);
    const updates: Uint8Array[] = [];
    peer.on("update", (u: Uint8Array) => updates.push(u));
    for (let i = 0; i < 100; i++) peer.getText("t").insert(i, "k");
    const scratchDoc = new Y.Doc();
    Y.applyUpdate(scratchDoc, base);
    let started = performance.now();
    for (const u of updates) apply.applyUntrusted(scratchDoc, [u], "x");
    const scratch = (performance.now() - started) / updates.length;
    const cheapDoc = new Y.Doc();
    Y.applyUpdate(cheapDoc, base);
    started = performance.now();
    for (const u of updates) {
      if (!apply.isDecodableUpdate(u)) throw new Error("undecodable");
      Y.applyUpdate(cheapDoc, u, "x");
    }
    const cheap = (performance.now() - started) / updates.length;
    console.info(
      `[y-solid perf] doc ${base.byteLength} B: scratch ${scratch.toFixed(3)} ms/update, probe+apply ${cheap.toFixed(3)} ms/update`,
    );
    expect(cheapDoc.getText("t").toString()).toBe(scratchDoc.getText("t").toString());
    expect(cheap).toBeLessThan(scratch);
  });
});
