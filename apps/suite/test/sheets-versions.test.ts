// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
import { assert, describe, expect, it, vi } from "vitest";
import { WorkbookConflictError } from "../src/apps/sheets/lib/contract";
import { createVersionHistory } from "../src/apps/sheets/lib/versions";
import { createWorkbookService } from "../src/apps/sheets/lib/workbook";
import { harness, listing, NOW, snapshot } from "./sheets-workbook-helpers";

function required<T>(value: T | undefined): T {
  assert(value !== undefined);
  return value;
}

async function fixture() {
  const h = await harness();
  const book = await h.service.create({ title: "History", snapshot: snapshot() });
  const history = createVersionHistory({
    ...h.options,
    container: book.container,
    author: h.options.webId,
  });
  return { ...h, book, history, root: `${book.container}versions/` };
}

/** Wait for the background prune a save starts after it returns. */
async function settlePrune(h: { calls: { method: string; url: string }[]; root: string }) {
  await vi.waitFor(() =>
    expect(h.calls.some((c) => c.method === "GET" && c.url === h.root)).toBe(true),
  );
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("JSON spreadsheet versions", () => {
  it("captures exact JSON, lists newest first with names/authors, reads and conditionally names", async () => {
    const h = await fixture();
    expect(await h.history.list()).toEqual([]);
    await h.history.capture("First");
    h.setDate(new Date(NOW.getTime() + 1000));
    const ack = await h.history.beforeSave(h.book.version.snapshotEtag);
    ack();
    const versions = await h.history.list();
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({
      created: new Date(NOW.getTime() + 1000).toISOString(),
      author: h.options.webId,
    });
    const first = required(versions[1]);
    expect(first.name).toBe("First");
    expect(await h.history.load(first.url)).toEqual(h.book.snapshot);
    await h.history.name(first, "  Protected  ");
    expect((await h.history.list())[1]?.name).toBe("Protected");
    await expect(h.history.name(first, "Stale")).rejects.toThrow("changed");
    const writes = h.calls.filter((call) => call.method === "PUT" && call.url.startsWith(h.root));
    expect(writes.slice(0, 4).every((call) => call.headers.get("if-none-match") === "*")).toBe(
      true,
    );
    expect(writes.at(-1)?.headers.get("if-match")).toBe(first.etag);
    expect(
      h.calls
        .filter((call) => call.url.startsWith(h.root))
        .every((call) => call.init.redirect === "manual"),
    ).toBe(true);
    expect(h.calls.some((call) => call.url.endsWith(".acl"))).toBe(false);
  });

  it("throttles accepted saves, reuses failed-save captures, and always snapshots before restore", async () => {
    const h = await fixture();
    const first = await h.history.beforeSave(h.book.version.snapshotEtag);
    await h.history.beforeSave(h.book.version.snapshotEtag);
    expect(await h.history.list()).toHaveLength(1);
    expect(first()).toBe((await h.history.list())[0]?.url);
    expect(first()).toBe(false);
    expect((await h.history.beforeSave(h.book.version.snapshotEtag))()).toBe(false);
    expect(await h.history.list()).toHaveLength(1);
    h.setDate(new Date(NOW.getTime() + 30 * 60 * 1000 - 1));
    expect((await h.history.beforeSave(h.book.version.snapshotEtag))()).toBe(false);
    expect(await h.history.list()).toHaveLength(1);
    h.setDate(new Date(NOW.getTime() + 30 * 60 * 1000));
    // An accepted save is told which version it captured, so its prune can protect it.
    const acknowledged = (await h.history.beforeSave(h.book.version.snapshotEtag))();
    expect(acknowledged).toBe((await h.history.list()).find((v) => !v.name)?.url);
    expect(await h.history.list()).toHaveLength(2);
    (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    expect(await h.history.list()).toHaveLength(3);
  });

  it("bounds listing membership and isolates broken metadata", async () => {
    const h = await fixture();
    await h.history.capture("Valid");
    const [valid] = await h.history.list();
    h.setHook((call) => {
      if (call.url === h.root)
        return listing(h.root, [
          { url: required(valid).url, container: false },
          { url: `${h.root}bad.meta.json`, container: false },
          { url: `${h.root}missing.meta.json`, container: false },
          { url: `${h.root}nested/child.meta.json`, container: false },
          { url: `${h.root}sub/`, container: true },
          { url: `${h.book.container}outside.meta.json`, container: false },
          { url: "https://evil.example/foreign.meta.json", container: false },
          { url: `${h.root}alias.meta.json?x`, container: false },
          { url: `${h.root}alias.meta.json#x`, container: false },
        ]);
      if (call.url.endsWith("bad.meta.json")) return new Response('{"created":"bad"}');
    });
    h.calls.length = 0;
    expect(await h.history.list()).toEqual([valid]);
    expect(h.calls.map((call) => call.url)).toEqual([
      h.root,
      required(valid).url,
      `${h.root}bad.meta.json`,
      `${h.root}missing.meta.json`,
    ]);
    for (const url of [
      "https://evil.example/a.meta.json",
      `${h.root}../x.meta.json`,
      `${h.root}x.meta.json?x`,
      `${h.root}x/y.meta.json`,
    ]) {
      await expect(h.history.load(url)).rejects.toThrow("Invalid");
      await expect(h.history.name({ ...required(valid), url }, "Bad")).rejects.toThrow("Invalid");
    }
    expect(() =>
      createVersionHistory({ fetch: h.fetch, container: `${h.book.container}workbook.json` }),
    ).toThrow("container");
  });

  it("refuses redirects for listings, reads and writes", async () => {
    const h = await fixture();
    await h.history.capture("Version");
    const [version] = await h.history.list();
    h.setHook(
      () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
    );
    await expect(h.history.list()).rejects.toThrow();
    await expect(h.history.load(required(version).url)).rejects.toThrow();
    await expect(h.history.capture("Redirect")).rejects.toThrow();
    expect(h.calls.some((call) => call.url.startsWith("https://evil.example"))).toBe(false);
  });

  it("rejects stale baselines, invalid snapshots/names, and missing or weak sidecar validators", async () => {
    const h = await fixture();
    await expect(h.history.beforeSave('"stale"')).rejects.toBeInstanceOf(WorkbookConflictError);
    await expect(h.history.capture(" ")).rejects.toThrow();
    await h.history.capture("Good");
    const [version] = await h.history.list();
    await expect(h.history.name(required(version), " ")).rejects.toThrow();
    for (const etag of [null, 'W/"weak"']) {
      h.setHook(async (call) => {
        if (call.url !== required(version).url || call.method !== "GET") return;
        const response = await h.pod.fetch(call.url, call.init);
        const headers = new Headers(response.headers);
        if (etag === null) headers.delete("etag");
        else headers.set("etag", etag);
        return new Response(response.body, { headers });
      });
      await expect(h.history.name({ ...required(version), etag }, "Valid")).rejects.toThrow(
        "strong ETag",
      );
    }
    for (const body of ["[]", "null", "1"]) {
      h.setHook((call) => (call.url.endsWith("workbook.json") ? new Response(body) : undefined));
      await expect(h.history.capture("Invalid")).rejects.toThrow("JSON object");
    }
    h.setHook((call) =>
      call.url.endsWith(".json") && !call.url.endsWith(".meta.json")
        ? new Response("null")
        : undefined,
    );
    await expect(h.history.load(required(version).url)).rejects.toThrow("JSON object");
  });

  it("preserves raw legacy snapshots and sanitizes optional comment/chart metadata for preview", async () => {
    const h = await fixture();
    const legacy = {
      ...h.book.snapshot,
      commentAnchors: { version: 2, anchors: {} },
      charts: { version: 1, entries: [] },
    };
    await h.fetch(`${h.book.container}workbook.json`, {
      method: "PUT",
      body: JSON.stringify(legacy),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await h.history.capture("Legacy");
      const version = required((await h.history.list())[0]);
      const raw = await h.fetch(version.url.replace(".meta.json", ".json"));
      expect(await raw.json()).toEqual(legacy);
      expect(await h.history.load(version.url)).toEqual({
        ...h.book.snapshot,
        charts: legacy.charts,
      });
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps 50 automatic versions, retains all named versions, and guards both deletes", async () => {
    const h = await fixture();
    await h.history.capture("Never prune");
    for (let i = 0; i < 52; i++) {
      h.setDate(new Date(NOW.getTime() + i * 1000));
      (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    }
    await h.history.prune();
    const versions = await h.history.list();
    expect(versions).toHaveLength(51);
    expect(versions.filter((v) => v.name)).toHaveLength(1);
    expect(versions.filter((v) => !v.name).at(-1)?.created).toBe(
      new Date(NOW.getTime() + 2000).toISOString(),
    );
    const deletes = h.calls.filter((c) => c.method === "DELETE");
    expect(deletes).toHaveLength(4);
    expect(deletes.every((c) => c.headers.has("if-match"))).toBe(true);
    expect(deletes[0]?.url).toContain(".meta.json");
  });

  it("pruning tolerates absent validators, races with naming, and snapshot delete failures", async () => {
    const h = await fixture();
    for (let i = 0; i < 53; i++) {
      h.setDate(new Date(NOW.getTime() + i * 1000));
      (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    }
    const old = (await h.history.list()).slice(50);
    await h.history.name(required(old[1]), "Raced name");
    h.setHook((call) => {
      if (
        call.method === "HEAD" &&
        call.url === required(old[0]).url.replace(".meta.json", ".json")
      )
        return new Response(null);
      if (
        call.method === "DELETE" &&
        call.url.endsWith(".json") &&
        !call.url.endsWith(".meta.json")
      )
        return new Response(null, { status: 503 });
    });
    await h.history.prune();
    expect((await h.history.list()).some((v) => v.name === "Raced name")).toBe(true);
    expect(h.pod.has(required(old[2]).url.replace(".meta.json", ".json"))).toBe(true);
    // Concurrent naming after listing causes If-Match failure; the snapshot survives.
    h.setHook(async (call) => {
      if (call.method === "DELETE" && call.url === required(old[0]).url) {
        const current = required((await h.history.list()).find((v) => v.url === call.url));
        await h.history.name(current, "Named during cleanup");
      }
    });
    // Add another version to make the oldest eligible again.
    (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    await h.history.prune();
    expect((await h.history.list()).some((v) => v.name === "Named during cleanup")).toBe(true);
  });

  it("supports anonymous authors and a default clock, sorts equal times deterministically, and blocks view-only writes", async () => {
    const h = await fixture();
    const plain = createVersionHistory({ fetch: h.fetch, container: h.book.container });
    await plain.capture("Default clock");
    expect((await plain.list())[0]?.author).toBeUndefined();
    await h.history.capture("Same time one");
    await h.history.capture("Same time two");
    const all = await h.history.list();
    const same = all.filter((v) => v.created === NOW.toISOString());
    expect(same.map((v) => v.url)).toEqual(
      same
        .map((v) => v.url)
        .sort()
        .reverse(),
    );
    const viewer = createVersionHistory({
      fetch: h.fetch,
      container: h.book.container,
      readOnly: true,
    });
    expect(await viewer.load(required(all[0]).url)).toEqual(h.book.snapshot);
    await expect(viewer.capture("No")).rejects.toThrow("View-only");
    await expect(viewer.name(required(all[0]), "No")).rejects.toThrow("View-only");
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("deleting a version (pr564 F7)", () => {
  it("deletes the sidecar then the snapshot, both conditionally, and refuses a renamed one", async () => {
    const h = await fixture();
    await h.history.capture("Keep");
    await h.history.capture("Drop");
    const versions = await h.history.list();
    const drop = required(versions.find((v) => v.name === "Drop"));
    // A rename elsewhere changes the sidecar ETag: the listed one no longer matches.
    await h.history.name(drop, "Renamed");
    await expect(h.history.remove(drop)).rejects.toThrow("412");
    const renamed = required((await h.history.list()).find((v) => v.name === "Renamed"));
    h.calls.length = 0;
    await h.history.remove(renamed);
    const deletes = h.calls.filter((c) => c.method === "DELETE");
    expect(deletes.map((c) => c.url)).toEqual([
      renamed.url,
      renamed.url.replace(".meta.json", ".json"),
    ]);
    expect(deletes.every((c) => c.headers.has("if-match"))).toBe(true);
    expect((await h.history.list()).map((v) => v.name)).toEqual(["Keep"]);
  });

  it.each([
    404, 410,
  ])("deletes just the sidecar when the snapshot is already gone (%i)", async (status) => {
    const h = await fixture();
    await h.history.capture("Keep");
    await h.history.capture("Orphaned");
    const orphaned = required((await h.history.list()).find((v) => v.name === "Orphaned"));
    const snapshotUrl = orphaned.url.replace(".meta.json", ".json");
    h.setHook((call) =>
      call.method === "HEAD" && call.url === snapshotUrl
        ? new Response(null, { status })
        : undefined,
    );
    h.calls.length = 0;
    await h.history.remove(orphaned);
    h.setHook(() => undefined);
    const deletes = h.calls.filter((c) => c.method === "DELETE");
    expect(deletes.map((c) => c.url)).toEqual([orphaned.url]);
    expect(deletes[0]?.headers.get("if-match")).toBe(orphaned.etag);
    expect((await h.history.list()).map((v) => v.name)).toEqual(["Keep"]);
  });

  it("keeps the sidecar when the snapshot check fails for another reason", async () => {
    const h = await fixture();
    await h.history.capture("One");
    const version = required((await h.history.list())[0]);
    h.setHook((call) => (call.method === "HEAD" ? new Response(null, { status: 503 }) : undefined));
    await expect(h.history.remove(version)).rejects.toThrow("503");
    h.setHook(() => undefined);
    expect(h.calls.filter((c) => c.method === "DELETE")).toEqual([]);
    expect((await h.history.list()).map((v) => v.name)).toEqual(["One"]);
  });

  it("refuses view-only histories, foreign URLs and versions without a strong ETag", async () => {
    const h = await fixture();
    await h.history.capture("One");
    const version = required((await h.history.list())[0]);
    const viewer = createVersionHistory({
      fetch: h.fetch,
      container: h.book.container,
      readOnly: true,
    });
    await expect(viewer.remove(version)).rejects.toThrow("View-only");
    await expect(
      h.history.remove({ ...version, url: `${h.book.container}workbook.json` }),
    ).rejects.toThrow("Invalid spreadsheet version URL");
    await expect(h.history.remove({ ...version, etag: 'W/"weak"' })).rejects.toThrow("strong ETag");
    h.setHook((call) => (call.method === "HEAD" ? new Response(null, { status: 200 }) : undefined));
    await expect(h.history.remove(version)).rejects.toThrow("strong ETag");
    h.setHook(() => undefined);
    expect(h.calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });
});

describe("orphan snapshot sweep (pr564 F7)", () => {
  const Day = 24 * 60 * 60 * 1000;
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  /** A pod that reports Last-Modified for the snapshots named in `modified`. */
  async function sweepFixture() {
    const h = await fixture();
    const modified = new Map<string, Date>();
    const dated: Parameters<typeof h.setHook>[0] = async (call) => {
      const at = modified.get(call.url);
      if (call.method !== "HEAD" || !at) return undefined;
      const response = await h.pod.fetch(call.url, call.init);
      const headers = new Headers(response.headers);
      headers.set("last-modified", at.toUTCString());
      return new Response(null, { status: response.status, headers });
    };
    h.setHook(dated);
    const put = async (name: string, lastModified?: Date) => {
      const url = `${h.root}${name}`;
      await h.pod.fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (lastModified) modified.set(url, lastModified);
      return url;
    };
    const old = new Date(NOW.getTime() - 8 * Day);
    const stem = (n: number, at = old) => `${at.getTime()}-${id(n)}`;
    return { ...h, dated, modified, put, old, stem };
  }
  const exists = async (h: { pod: { fetch: typeof fetch } }, url: string) =>
    (await h.pod.fetch(url, { method: "HEAD" })).ok;

  it("removes only an old snapshot of its own naming that no sidecar names, conditionally", async () => {
    const h = await sweepFixture();
    await h.history.capture("Kept");
    const [kept] = await h.history.list();
    const young = new Date(NOW.getTime() - Day);
    const orphan = await h.put(`${h.stem(1)}.json`, h.old);
    const youngName = await h.put(`${h.stem(2, young)}.json`, h.old);
    const youngFile = await h.put(`${h.stem(3)}.json`, young);
    const undated = await h.put(`${h.stem(4)}.json`);
    const foreign = await h.put("notes.json", h.old);
    const lookalike = await h.put(`${h.stem(5)}.backup.json`, h.old);
    // A sidecar with no readable metadata still claims its snapshot.
    const claimed = await h.put(`${h.stem(6)}.json`, h.old);
    await h.put(`${h.stem(6)}.meta.json`);
    h.calls.length = 0;
    await h.history.prune();
    expect(await exists(h, orphan)).toBe(false);
    for (const url of [youngName, youngFile, undated, foreign, lookalike, claimed])
      expect(await exists(h, url)).toBe(true);
    expect(await h.history.list()).toEqual([kept]);
    const deletes = h.calls.filter((call) => call.method === "DELETE");
    expect(deletes.map((call) => call.url)).toEqual([orphan]);
    expect(deletes[0]?.headers.get("if-match")).toMatch(/^"[^"]+"$/);
    // Files that are not candidates are never even probed.
    const probed = h.calls.filter((call) => call.method === "HEAD").map((call) => call.url);
    expect(probed).not.toContain(youngName);
    expect(probed).not.toContain(foreign);
    expect(probed).not.toContain(lookalike);
    expect(probed).not.toContain(claimed);
  });

  it("keeps a snapshot whose sidecar appears, whose ETag is weak, or whose requests fail", async () => {
    const h = await sweepFixture();
    const racing = await h.put(`${h.stem(1)}.json`, h.old);
    const weak = await h.put(`${h.stem(2)}.json`, h.old);
    const refused = await h.put(`${h.stem(3)}.json`, h.old);
    const unknown = await h.put(`${h.stem(4)}.json`, h.old);
    const offline = await h.put(`${h.stem(5)}.json`, h.old);
    h.setHook(async (call) => {
      // Another tab finishes its capture between the listing and the sweep.
      if (call.method === "HEAD" && call.url === racing.replace(".json", ".meta.json"))
        return new Response(null, { status: 200 });
      // An unreadable sidecar is not proof that there is none.
      if (call.method === "HEAD" && call.url === unknown.replace(".json", ".meta.json"))
        return new Response(null, { status: 403 });
      if (call.method === "HEAD" && call.url === offline.replace(".json", ".meta.json"))
        throw new TypeError("Failed to fetch");
      if (call.method === "HEAD" && call.url === weak)
        return new Response(null, {
          headers: { etag: 'W/"1"', "last-modified": h.old.toUTCString() },
        });
      if (call.method === "DELETE" && call.url === refused)
        return new Response(null, { status: 412 });
      return h.dated(call);
    });
    await h.history.prune();
    for (const url of [racing, weak, refused, unknown, offline])
      expect(await exists(h, url)).toBe(true);
    const deletes = h.calls.filter((call) => call.method === "DELETE");
    expect(deletes.map((call) => call.url)).toEqual([refused]);
  });

  it("examines at most twenty orphans per prune and finishes on later ones", async () => {
    const h = await sweepFixture();
    const orphans: string[] = [];
    for (let n = 1; n <= 23; n++) orphans.push(await h.put(`${h.stem(n)}.json`, h.old));
    const left = async () => {
      let count = 0;
      for (const url of orphans) if (await exists(h, url)) count += 1;
      return count;
    };
    await h.history.prune();
    expect(await left()).toBe(3);
    await h.history.prune();
    expect(await left()).toBe(0);
  });

  it("sweeps the snapshot a failed prune delete left behind, once it is old enough", async () => {
    const h = await sweepFixture();
    for (let i = 0; i < 52; i++) {
      h.setDate(new Date(NOW.getTime() + i * 1000));
      (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    }
    const oldest = required((await h.history.list()).at(-1));
    const snapshotUrl = oldest.url.replace(".meta.json", ".json");
    h.setHook((call) =>
      call.method === "DELETE" && call.url === snapshotUrl
        ? new Response(null, { status: 503 })
        : undefined,
    );
    await h.history.prune();
    // The sidecar is gone, the workbook copy is not: nothing lists it any more.
    expect(await exists(h, oldest.url)).toBe(false);
    expect(await exists(h, snapshotUrl)).toBe(true);
    h.modified.set(snapshotUrl, NOW);
    h.setHook(h.dated);
    await h.history.prune();
    expect(await exists(h, snapshotUrl)).toBe(true);
    h.setDate(new Date(NOW.getTime() + 8 * Day));
    await h.history.prune();
    expect(await exists(h, snapshotUrl)).toBe(false);
    expect(await h.history.list()).toHaveLength(50);
  });
});

describe("workbook save hooks", () => {
  it("prunes only after acknowledging a capture, including one retained from a failed save", async () => {
    const h = await fixture();
    h.calls.length = 0;
    h.setHook((c) =>
      c.method === "PUT" && c.url.endsWith("workbook.json")
        ? new Response(null, { status: 503 })
        : undefined,
    );
    await expect(
      h.service.save(h.book.container, snapshot("Failed"), h.book.version),
    ).rejects.toMatchObject({ status: 503 });
    expect(h.calls.filter((c) => c.method === "PUT" && c.url.startsWith(h.root))).toHaveLength(2);
    expect(h.calls.some((c) => c.method === "GET" && c.url === h.root)).toBe(false);

    h.calls.length = 0;
    h.setHook(() => undefined);
    const first = await h.service.save(h.book.container, snapshot("Retry"), h.book.version);
    expect(h.calls.some((c) => c.method === "PUT" && c.url.startsWith(h.root))).toBe(false);
    // Pruning runs after the save has returned (pr564 F8), never between its writes.
    await settlePrune(h);
    expect(h.calls.filter((c) => c.method === "GET" && c.url === h.root)).toHaveLength(1);

    h.calls.length = 0;
    const second = await h.service.save(h.book.container, snapshot("Throttled"), first.version);
    expect(h.calls.some((c) => c.url.startsWith(h.root))).toBe(false);

    h.calls.length = 0;
    h.setDate(new Date(NOW.getTime() + 30 * 60 * 1000));
    await h.service.save(h.book.container, snapshot("Next capture"), second.version);
    expect(h.calls.filter((c) => c.method === "PUT" && c.url.startsWith(h.root))).toHaveLength(2);
    await settlePrune(h);
    expect(h.calls.filter((c) => c.method === "GET" && c.url === h.root)).toHaveLength(1);
  });

  it("keeps a save that captured a version when its background prune fails", async () => {
    const h = await fixture();
    h.calls.length = 0;
    // The prune's listing of versions/ fails; the save has already returned by then.
    h.setHook((c) =>
      c.method === "GET" && c.url === h.root ? new Response(null, { status: 500 }) : undefined,
    );
    const saved = await h.service.save(h.book.container, snapshot("Saved"), h.book.version);
    expect(h.calls.filter((c) => c.method === "PUT" && c.url.startsWith(h.root))).toHaveLength(2);
    await settlePrune(h);
    h.setHook(() => undefined);
    expect(saved.metadata.title).toBeDefined();
    expect(await h.history.list()).toHaveLength(1);
  });

  it("never prunes the copy it just captured, even when a skewed clock makes it the oldest (pr564 F6)", async () => {
    const h = await fixture();
    for (let i = 0; i < 50; i++) {
      h.setDate(new Date(NOW.getTime() + i * 1000));
      (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    }
    // A device whose clock is a day behind captures a restore safety copy.
    h.setDate(new Date(NOW.getTime() - 24 * 60 * 60 * 1000));
    (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    await h.history.prune();
    const versions = await h.history.list();
    expect(versions).toHaveLength(50);
    expect(versions.at(-1)?.created).toBe(new Date(NOW.getTime() - 86_400_000).toISOString());
    // The newest regular version survives; the oldest regular one went instead.
    expect(versions.some((v) => v.created === new Date(NOW.getTime()).toISOString())).toBe(false);
  });

  it("keeps both copies when a second capture lands while a prune is still listing (pr564 F6)", async () => {
    const h = await fixture();
    for (let i = 0; i < 50; i++) {
      h.setDate(new Date(NOW.getTime() + i * 1000));
      (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    }
    // A device whose clock is a day behind captures a copy and starts the background prune.
    h.setDate(new Date(NOW.getTime() - 24 * 60 * 60 * 1000));
    const first = (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    assert(first !== false);
    let second: Promise<unknown> | undefined;
    h.setHook(async (call) => {
      if (call.method !== "GET" || call.url !== h.root || second) return;
      // Two more captures finish before the first prune has read the listing.
      h.setDate(new Date(NOW.getTime() - 24 * 60 * 60 * 1000 + 1000));
      second = h.history.beforeSave(h.book.version.snapshotEtag, true).then((ack) => ack());
      await second;
      h.setDate(new Date(NOW.getTime() - 24 * 60 * 60 * 1000 + 2000));
      (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    });
    await h.history.prune(first);
    const created = (await h.history.list()).map((v) => v.created);
    expect(created).toHaveLength(50);
    for (const offset of [0, 1000, 2000])
      expect(created).toContain(new Date(NOW.getTime() - 86_400_000 + offset).toISOString());
    // Later prunes protect only what they are told about and what is newest.
    h.setHook(() => undefined);
    await h.history.prune();
    expect((await h.history.list()).map((v) => v.created)).toContain(
      new Date(NOW.getTime() - 86_400_000 + 2000).toISOString(),
    );
  });

  it("preserves the session baseline and throttles, restarts sessions, and captures restore's current state", async () => {
    const h = await fixture();
    const first = await h.service.save(h.book.container, snapshot("Second"), h.book.version);
    const history = required(h.service.versions?.(h.book.container));
    const [baseline] = await history.list();
    expect(await history.load(required(baseline).url)).toEqual(h.book.snapshot);
    const next = await h.service.save(h.book.container, snapshot("Third"), first.version);
    expect(await history.list()).toHaveLength(1);
    const restored = await h.service.save(h.book.container, h.book.snapshot, next.version, {
      snapshotCurrent: true,
    });
    expect(restored.version.snapshotEtag).not.toBe(next.version.snapshotEtag);
    const versions = await history.list();
    expect(versions).toHaveLength(2);
    expect(await Promise.all(versions.map((v) => history.load(v.url)))).toContainEqual(
      snapshot("Third"),
    );
    const opened = await h.service.open(h.book.container);
    await h.service.save(h.book.container, snapshot("New session"), opened.version);
    expect(await history.list()).toHaveLength(3);
  });

  it.each([
    "network",
    "forbidden",
    "sidecar",
    "malformed",
  ])("saves despite an automatic %s capture failure and retries capture on the next save", async (failure) => {
    const h = await fixture();
    const current = snapshot("Saved without history");
    h.calls.length = 0;
    h.setHook(async (c) => {
      if (c.method === "GET" && c.url.endsWith("workbook.json") && failure === "malformed") {
        const response = await h.pod.fetch(c.url, c.init);
        return new Response("null", { headers: response.headers });
      }
      if (c.method !== "PUT" || !c.url.startsWith(h.root)) return;
      if (failure === "network") throw new TypeError("Network unavailable");
      if (failure === "forbidden") return new Response(null, { status: 403 });
      if (c.url.endsWith(".meta.json")) return new Response(null, { status: 503 });
    });
    const saved = await h.service.save(h.book.container, current, h.book.version);
    h.setHook(() => undefined);
    expect((await h.storage.loadSnapshot(h.book.container)).value).toEqual(current);
    expect(h.calls.some((c) => c.method === "GET" && c.url === h.root)).toBe(false);

    h.calls.length = 0;
    const history = required(h.service.versions?.(h.book.container));
    await h.service.save(h.book.container, snapshot("Next edit"), saved.version);
    expect(h.calls.filter((c) => c.method === "PUT" && c.url.startsWith(h.root))).toHaveLength(2);
    expect(h.calls.filter((c) => c.method === "GET" && c.url === h.root)).toHaveLength(1);
    const versions = await history.list();
    expect(versions).toHaveLength(1);
    expect(await history.load(required(versions[0]).url)).toEqual(current);
  });

  it("keeps automatic capture conflicts on the conflict path without writing or pruning", async () => {
    const h = await fixture();
    h.calls.length = 0;
    h.setHook((c) =>
      c.method === "GET" && c.url.endsWith("workbook.json")
        ? new Response(JSON.stringify(h.book.snapshot), { headers: { etag: '"changed"' } })
        : undefined,
    );
    await expect(
      h.service.save(h.book.container, snapshot("New"), h.book.version),
    ).rejects.toBeInstanceOf(WorkbookConflictError);
    expect(h.calls.some((c) => c.method === "PUT" || c.url === h.root)).toBe(false);
  });

  it("aborts restore when safety capture fails and ignores pruning failures after publication", async () => {
    const h = await fixture();
    h.setHook((c) =>
      c.method === "PUT" && c.url.startsWith(h.root)
        ? new Response(null, { status: 503 })
        : undefined,
    );
    await expect(
      h.service.save(h.book.container, snapshot("New"), h.book.version, { snapshotCurrent: true }),
    ).rejects.toMatchObject({ status: 503 });
    expect(
      h.calls.filter((c) => c.method === "PUT" && c.url.endsWith("workbook.json")),
    ).toHaveLength(1);
    h.setHook((c) => (c.url === h.root ? new Response(null, { status: 503 }) : undefined));
    await expect(
      h.service.save(h.book.container, snapshot("New"), h.book.version),
    ).resolves.toBeDefined();
  });

  it("uses credential-free history reads for public shared workbooks and forbids mutations", async () => {
    const h = await fixture();
    await h.history.capture("Shared");
    const publicFetch = vi.fn(h.fetch);
    const recipient = createWorkbookService({
      ...h.options,
      podRoot: "https://pod.example/bob/",
      publicFetch,
    });
    const history = required(recipient.versions?.(h.book.container));
    const [version] = await history.list();
    expect(await history.load(required(version).url)).toEqual(h.book.snapshot);
    expect(publicFetch).toHaveBeenCalled();
    expect(
      publicFetch.mock.calls.every(
        ([, init]) => init?.credentials === "omit" && init.redirect === "manual",
      ),
    ).toBe(true);
    await expect(history.name(required(version), "No")).rejects.toThrow("View-only");
    expect(() => recipient.versions?.("https://foreign.example/book/")).toThrow();
  });

  it("caps sidecar and snapshot bodies and the number of sidecars fetched", async () => {
    const h = await fixture();
    await h.history.capture("Valid");
    const [valid] = await h.history.list();
    const stem = required(valid).url.replace(".meta.json", "");
    // Oversized sidecar (declared and streamed) is skipped, not buffered.
    h.setHook((call) => {
      if (call.url === required(valid).url && call.method === "GET")
        return new Response("x".repeat(20 * 1024));
    });
    expect(await h.history.list()).toEqual([]);
    h.setHook((call) => {
      if (call.url === required(valid).url && call.method === "GET")
        return new Response("{}", { headers: { "content-length": String(1 << 20) } });
    });
    expect(await h.history.list()).toEqual([]);
    // A sidecar without a body, and an oversized declaration without a body, are skipped.
    h.setHook((call) => {
      if (call.url === required(valid).url && call.method === "GET")
        return new Response(null, { headers: { "content-length": String(1 << 20) } });
    });
    expect(await h.history.list()).toEqual([]);
    h.setHook((call) => {
      if (call.url === required(valid).url && call.method === "GET") return new Response(null);
    });
    expect(await h.history.list()).toEqual([]);
    // Snapshot bodies: declared length and an undeclared stream both fail closed.
    h.setHook((call) => {
      if (call.url === `${stem}.json` && call.method === "GET")
        return new Response("{}", { headers: { "content-length": String(1 << 30) } });
    });
    await expect(h.history.load(required(valid).url)).rejects.toThrow("exceeds");
    const big = new Uint8Array(1 << 20);
    h.setHook((call) => {
      if (call.url === `${stem}.json` && call.method === "GET")
        return new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(big);
            },
          }),
        );
    });
    await expect(h.history.load(required(valid).url)).rejects.toThrow("exceeds");
    // Capture refuses to copy an oversized workbook.json into history.
    h.setHook((call) => {
      if (call.url.endsWith("workbook.json") && call.method === "GET")
        return new Response("{}", { headers: { "content-length": String(1 << 30) } });
    });
    await expect(h.history.capture("Huge")).rejects.toThrow("exceeds");
    // Another pod's history only fetches the newest 500 well-formed sidecars; other members
    // are never read.
    const members = Array.from({ length: 600 }, (_, i) => ({
      url: `${h.root}${String(1000 + i)}-a.meta.json`,
      container: false,
    }));
    h.setHook((call) => {
      if (call.url === h.root)
        return listing(h.root, [...members, { url: `${h.root}note.txt`, container: false }]);
      return new Response("{}", { status: 404 });
    });
    const shared = createVersionHistory({
      ...h.options,
      container: h.book.container,
      readOnly: true,
    });
    h.calls.length = 0;
    expect(await shared.list()).toEqual([]);
    const fetched = h.calls.filter((call) => call.url.endsWith(".meta.json"));
    expect(fetched).toHaveLength(500);
    expect(fetched[0]?.url).toBe(`${h.root}1599-a.meta.json`);
    expect(h.calls.some((call) => call.url.endsWith("note.txt"))).toBe(false);
    // The account's own history reads every sidecar (sst-sdmh).
    h.calls.length = 0;
    expect(await h.history.list()).toEqual([]);
    expect(h.calls.filter((call) => call.url.endsWith(".meta.json"))).toHaveLength(600);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("keeps the oldest named version listed past 500 sidecars in the account's own history (sst-sdmh)", async () => {
    const h = await fixture();
    const sidecar = (i: number, name?: string) =>
      JSON.stringify({ created: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(), name });
    const members = Array.from({ length: 520 }, (_, i) => ({
      url: `${h.root}${String(1000 + i)}-a.meta.json`,
      container: false,
    }));
    h.setHook((call) => {
      if (call.url === h.root) return listing(h.root, members);
      const match = /(\d+)-a\.meta\.json$/.exec(call.url);
      if (match && call.method === "GET") {
        const i = Number(match[1]) - 1000;
        return new Response(sidecar(i, i === 0 ? "Oldest named" : undefined), {
          headers: { etag: `"${i}"`, "content-type": "application/json" },
        });
      }
    });
    const versions = await h.history.list();
    expect(versions).toHaveLength(520);
    expect(versions.at(-1)).toMatchObject({
      name: "Oldest named",
      url: `${h.root}1000-a.meta.json`,
    });
    // Another pod's history still stops at the newest 500.
    const shared = createVersionHistory({
      ...h.options,
      container: h.book.container,
      readOnly: true,
    });
    expect((await shared.list()).some((version) => version.name === "Oldest named")).toBe(false);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("captures and restores own workbooks over 32 MiB; another pod's history keeps the 32 MiB cap (sst-sdmh)", async () => {
    const h = await fixture();
    await h.history.capture("Valid");
    const [valid] = await h.history.list();
    const stem = required(valid).url.replace(".meta.json", "");
    const body = JSON.stringify(h.book.snapshot);
    const declared = String(40 * 1024 * 1024);
    h.setHook((call) => {
      if (call.url === `${stem}.json` && call.method === "GET")
        return new Response(body, { headers: { "content-length": declared } });
    });
    // The declared length passes the own cap; the real body is the snapshot.
    await expect(h.history.load(required(valid).url)).resolves.toEqual(h.book.snapshot);
    const shared = createVersionHistory({
      ...h.options,
      container: h.book.container,
      readOnly: true,
    });
    await expect(shared.load(required(valid).url)).rejects.toThrow("exceeds");
  });

  // AUTHORED-BY Claude Opus 5.5
  it("captures an own workbook over 32 MiB and records its size; over 64 MiB gets no version (review M6, security L5)", async () => {
    const h = await fixture();
    const workbook = `${h.book.container}workbook.json`;
    let declared = String(40 * 1024 * 1024);
    h.setHook(async (call) => {
      if (call.url !== workbook || call.method !== "GET") return;
      const real = await h.pod.fetch(workbook, {});
      const headers = new Headers(real.headers);
      headers.set("content-length", declared);
      return new Response(await real.text(), { headers });
    });
    await h.history.capture("Large");
    const [large] = await h.history.list();
    const body = JSON.stringify(h.book.snapshot);
    expect(large).toMatchObject({ name: "Large", bytes: new TextEncoder().encode(body).length });
    expect(await h.history.load(required(large).url)).toEqual(h.book.snapshot);
    // Over the own cap: refused before the body is read, and nothing is written.
    declared = String(64 * 1024 * 1024 + 1);
    await expect(h.history.capture("Too large")).rejects.toThrow("exceeds");
    expect(await h.history.list()).toHaveLength(1);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("lists at most the newest 5,000 sidecars of the account's own history (security L5)", async () => {
    const h = await fixture();
    const members = Array.from({ length: 5010 }, (_, i) => ({
      url: `${h.root}${String(10000 + i)}-a.meta.json`,
      container: false,
    }));
    h.setHook((call) => {
      if (call.url === h.root) return listing(h.root, members);
      return new Response("{}", { status: 404 });
    });
    h.calls.length = 0;
    expect(await h.history.list()).toEqual([]);
    const fetched = h.calls.filter((call) => call.url.endsWith(".meta.json"));
    expect(fetched).toHaveLength(5000);
    expect(fetched[0]?.url).toBe(`${h.root}15009-a.meta.json`);
    expect(fetched.some((call) => call.url === `${h.root}10009-a.meta.json`)).toBe(false);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("prunes automatic versions past a 512 MiB budget as well as past fifty (review M6)", async () => {
    const h = await fixture();
    await h.history.capture("Named");
    for (let i = 0; i < 10; i++) {
      h.setDate(new Date(NOW.getTime() + i * 1000));
      (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    }
    const automatic = (await h.history.list()).filter((version) => !version.name);
    expect(automatic).toHaveLength(10);
    const MiB = 1024 * 1024;
    const unsized = required(automatic[2]).url;
    const unreadable = required(automatic[3]).url;
    const unknown = required(automatic[0]).url;
    h.setHook(async (call) => {
      const real = await h.pod.fetch(call.url, call.init);
      if (call.method === "GET" && call.url.endsWith(".meta.json")) {
        const metadata = JSON.parse(await real.text());
        // Old sidecars carry no size; the named version's size never counts.
        if ([unsized, unreadable, unknown].includes(call.url)) delete metadata.bytes;
        else if (!metadata.name) metadata.bytes = 100 * MiB;
        return new Response(JSON.stringify(metadata), { headers: real.headers });
      }
      const sized = automatic.some(
        ({ url }) =>
          url.replace(".meta.json", ".json") === call.url && ![unknown, unreadable].includes(url),
      );
      if (call.method === "HEAD" && sized) {
        const headers = new Headers(real.headers);
        headers.set("content-length", String(100 * MiB));
        return new Response(null, { headers });
      }
      if (call.method === "HEAD" && call.url === unknown.replace(".meta.json", ".json")) {
        const headers = new Headers(real.headers);
        headers.set("content-length", "unknown");
        return new Response(null, { headers });
      }
      if (call.method === "HEAD" && call.url === unreadable.replace(".meta.json", ".json"))
        return new Response(null, { status: 500 });
      return real;
    });
    // The newest (protected, no usable length) counts 0, then 100 + 100 (by HEAD) +
    // 0 (unreadable) + 100 + 100 + 100 fit in 512 MiB; the eighth would not, so it and the
    // two older ones go.
    await h.history.prune();
    h.setHook(() => undefined);
    const left = await h.history.list();
    expect(left.filter((version) => version.name)).toHaveLength(1);
    expect(left.filter((version) => !version.name).map((version) => version.url)).toEqual(
      automatic.slice(0, 7).map((version) => version.url),
    );
  });

  // A sidecar's size is a claim that any editor can write. One wrong number used to use up the
  // whole budget, so the next save removed every older version.
  it("asks the server before a claimed size removes a version", async () => {
    const h = await fixture();
    for (let i = 0; i < 6; i++) {
      h.setDate(new Date(NOW.getTime() + i * 1000));
      (await h.history.beforeSave(h.book.version.snapshotEtag, true))();
    }
    const all = (await h.history.list()).map((version) => version.url);
    let claim: number | undefined = 2 ** 50;
    let sizes = true;
    h.setHook(async (call) => {
      const real = await h.pod.fetch(call.url, call.init);
      if (call.method === "GET" && call.url === all[1])
        return new Response(JSON.stringify({ ...JSON.parse(await real.text()), bytes: claim }), {
          headers: real.headers,
        });
      if (call.method !== "HEAD" || sizes) return real;
      const headers = new Headers(real.headers);
      headers.delete("content-length");
      return new Response(null, { headers });
    });
    await h.history.prune();
    expect((await h.history.list()).map((version) => version.url)).toEqual(all);
    // A server that gives no size: the claim counts, but never as more than a version can be.
    sizes = false;
    await h.history.prune();
    expect((await h.history.list()).map((version) => version.url)).toEqual(all);
    // One with no claim at all is asked about too.
    claim = undefined;
    await h.history.prune();
    expect((await h.history.list()).map((version) => version.url)).toEqual(all);
    claim = 10;
    h.calls.length = 0;
    await h.history.prune();
    expect(h.calls.filter((call) => call.method === "HEAD")).toEqual([]);
  });
});
