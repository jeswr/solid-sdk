// AUTHORED-BY GPT-6.3 Astra
import { DataFactory, Store } from "n3";
import { expect, it, vi } from "vitest";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  type Progress,
  planMigration,
} from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { serialize } from "../../src/engine/rdf.js";
import type { MoveRow } from "../../src/engine/record.js";
import { contentHash } from "../../src/engine/resource-body.js";
import { accountPair, listMoves, openMove, removeMove } from "../../src/history.js";
import { browserHistory } from "../ui/history-fake.js";
import { FakePod } from "./fake-pod.js";
import { acl, grant, pods, policy, resolve, stranger } from "./helpers.js";
import { RdfNode } from "./rdf-node.js";

const folders = ["public/", "one/"] as const;

it.each([
  "",
  "private bytes",
])("reveals only a neutral empty item until the file is locked (%s)", async (data) => {
  const { source, target } = await pods("acp", "wac");
  const src = `${source.root}office/`,
    dest = `${target.root}office/`;
  const from = `${src}a`,
    to = `${dest}a`;
  source.store(src, "", "text/turtle");
  target.store(dest, "", "text/turtle");
  target.setAcl(dest, await acl(target, dest, policy(grant(undefined, { appliesTo: "both" }))));
  source.store(from, data, "application/pdf");
  const previous = new Map<string, MoveRow>();
  const sides = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: {
      previous,
      async put(row: MoveRow) {
        previous.set(row.sourceUrl, row);
      },
    },
  };
  const run = async (signal?: AbortSignal) => {
    const plan = await planMigration(sides);
    return executeMigration(finalizePlan(plan, resolve(plan)), { ...sides, signal });
  };
  const stop = new AbortController();
  target.afterWrite = (url) => {
    if (url === to) {
      stop.abort();
      stop.signal.throwIfAborted();
    }
  };
  expect((await run(stop.signal)).cancelled).toBe(true);
  expect(await source.permissions(from)).toEqual(new Set());
  const seen = await target.publicFetch(to);
  expect(seen.status).toBe(200);
  expect(await seen.text()).toBe("");
  expect(seen.headers.get("content-type")).toBe(
    `application/octet-stream; move=${previous.get(from)?.marker}`,
  );
  target.afterWrite = undefined;
  const result = await run();
  expect(result).toMatchObject({ verified: true, copied: [to] });
  expect((await target.publicFetch(to)).status).toBe(401);
  expect(target.data.get(to)?.type).toBe("application/pdf");
  expect(target.data.get(to)?.bytes).toEqual(source.data.get(from)?.bytes);
});

it.each([
  false,
  true,
])("distinguishes an empty file from its placeholder after closing during upload (delivered %s)", async (delivered) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}empty`,
    to = `${target.root}empty`;
  source.store(from, "", "text/plain");
  source.setAcl(from, await acl(source, from, policy(grant())));
  const previous = new Map<string, MoveRow>();
  const stop = new AbortController();
  const sides = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: {
      previous,
      put: async (row: MoveRow) => {
        previous.set(row.sourceUrl, row);
        if (!delivered && row.stage === "copying") stop.abort();
      },
    },
  };
  target.afterWrite = (url) => {
    if (delivered && url === to && previous.get(from)?.stage === "copying") {
      stop.abort();
      stop.signal.throwIfAborted();
    }
  };
  const first = await planMigration(sides);
  const stopped = await executeMigration(finalizePlan(first, resolve(first)), {
    ...sides,
    signal: stop.signal,
  });
  expect(stopped.cancelled).toBe(true);
  expect(previous.get(from)?.stage).toBe("copying");
  expect(target.data.get(to)?.bytes).toHaveLength(0);
  expect(await target.permissions(to)).toEqual(new Set());
  target.afterWrite = undefined;
  const before = target.requests.length;
  const next = await planMigration(sides);
  const match = next.resources.find((r) => r.sourceUrl === from);
  expect(Boolean(match?.already)).toBe(delivered);
  if (!delivered)
    expect(
      next.report.find((item) => item.resourceUrl === from && item.kind === "target-exists")
        ?.recommended,
    ).toBe("overwrite");
  if (delivered)
    expect(next.report.find((i) => i.kind === "not-shared")).toMatchObject({
      recommended: "owner-only",
      affected: [from],
    });
  const result = await executeMigration(
    finalizePlan(next, resolve(next, { "not-shared": "per-resource" })),
    sides,
  );
  expect(result).toMatchObject({ verified: true, failed: [], copied: delivered ? [] : [to] });
  expect(
    target.requests.slice(before).filter((r) => r.method === "PUT" && r.url === to),
  ).toHaveLength(delivered ? 0 : 1);
  expect(target.data.get(to)?.type).toBe("text/plain");
  expect(target.data.get(to)?.bytes).toHaveLength(0);
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
  expect(previous.get(from)?.stage).toBe("verified");
});

it.each([
  "folder",
  "file",
  "empty file",
  "empty file with a normalized media type",
])("asks to finish a newly created %s that still inherits public Read after the tab closes", async (kind) => {
  const { source, target } = await pods("acp", "wac");
  const path = kind === "folder" ? "one/" : "one";
  const from = source.root + path,
    to = target.root + path;
  const contents = kind === "file" ? "my notes" : "";
  source.store(from, contents, kind === "folder" ? "text/turtle" : "text/plain");
  const who = [[{ kind: "agent" as const, webId: stranger }]];
  source.setAcl(from, await acl(source, from, policy(grant(who))));
  if (kind === "folder") source.store(`${from}child`, "my notes");
  target.setAcl(
    target.root,
    await acl(target, target.root, policy(grant(undefined, { appliesTo: "both" }))),
  );
  const previous = new Map<string, MoveRow>();
  const options = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: {
      previous,
      put: async (row: MoveRow) => {
        previous.set(row.sourceUrl, row);
      },
    },
  };
  const stop = new AbortController();
  target.afterWrite = (url) => {
    if (url === to) {
      stop.abort();
      stop.signal.throwIfAborted();
    }
  };
  const first = await planMigration(options);
  const interrupted = await executeMigration(finalizePlan(first, resolve(first)), {
    ...options,
    signal: stop.signal,
  });
  expect(interrupted.cancelled).toBe(true);
  expect(previous.get(from)?.stage).toBe("creating");
  if (kind === "empty file with a normalized media type") {
    const stored = target.data.get(to);
    if (stored) stored.type = "text/plain";
  }
  expect(target.data.get(to)?.bytes).toHaveLength(0);
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
  const exposed: string[] = [];
  target.afterWrite = async () => {
    for (const [url, file] of target.data)
      if (url.startsWith(to) && file.bytes.length && (await target.permissions(url)).size)
        exposed.push(url);
  };
  const next = await planMigration(options);
  const question = next.report.find(
    (item) =>
      item.resourceUrl === from &&
      item.severity === "needs-decision" &&
      item.options.some((o) => o.id === "skip"),
  );
  expect(question).toBeDefined();
  if (!question) throw new Error("Expected a choice before resuming");
  const declined = await executeMigration(
    finalizePlan(next, { ...resolve(next), [question.id]: "skip" }),
    options,
  );
  expect(declined.aclWritten).toEqual([]);
  expect(declined.copied).toEqual([]);
  if (question.kind === "finish") {
    expect(declined.skipped).toContainEqual({ url: from, reason: reasons.finish });
    expect(declined.unshared).toEqual([to]);
  } else expect(declined.skipped).toContainEqual({ url: from, reason: reasons.notChosen });
  if (kind === "empty file with a normalized media type") expect(question.recommended).toBe("skip");
  const result = await executeMigration(
    finalizePlan(next, resolve(next, { finish: "per-resource" })),
    options,
  );
  expect(result).toMatchObject({ verified: true, failed: [] });
  expect(await target.permissions(to)).toEqual(new Set());
  expect(await target.permissions(to, { agent: stranger })).toEqual(new Set(["read"]));
  const file = kind === "folder" ? `${to}child` : to;
  expect(target.data.get(file)?.type).toBe("text/plain");
  expect(new TextDecoder().decode(target.data.get(file)?.bytes)).toBe(
    kind.startsWith("empty") ? "" : "my notes",
  );
  expect([...target.data.keys()]).toEqual([...new Set([target.root, to, file])]);
  expect(exposed).toEqual([]);
});

it("leaves an interrupted folder alone when a new child arrives after review but before the lock", async () => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}empty/`,
    to = `${target.root}empty/`;
  source.store(from, "", "text/turtle");
  source.setAcl(from, await acl(source, from, policy(grant())));
  target.store(to, "", "text/turtle");
  const options = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: {
      previous: new Map<string, MoveRow>([
        [from, { sourceUrl: from, targetUrl: to, stage: "creating", pending: true }],
      ]),
      put: async (row: MoveRow) => {
        if (row.stage === "locking") target.store(`${to}mine`, "mine");
      },
    },
  };
  const plan = await planMigration(options);
  expect(plan.report.some((item) => item.kind === "finish")).toBe(true);
  const declined = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(declined.skipped).toContainEqual({ url: from, reason: reasons.finish });
  expect(declined.unshared).toEqual([to]);
  expect(target.data.has(`${to}mine`)).toBe(false);
  const result = await executeMigration(
    finalizePlan(plan, resolve(plan, { finish: "per-resource" })),
    options,
  );
  expect(target.data.has(`${to}mine`)).toBe(true);
  expect(result.verified).toBe(false);
  expect(target.access.has(target.acl(to))).toBe(false);
  expect(target.requests.some((r) => r.method === "PUT" || r.method === "DELETE")).toBe(false);
});

// Serve the large, completely private part of the inventory in constant time per request.
// The ordinary fake evaluates both folders with pending permissions independently.
async function withArchive(pod: FakePod, count: number, reads: Set<string>, bytes: Uint8Array) {
  const here = `${pod.root}archive/`;
  pod.store(here, "", "text/turtle");
  const store = new Store();
  const archive = new RdfNode(here, store, DataFactory);
  for (let i = 0; i < count; i++) archive.add("http://www.w3.org/ns/ldp#contains", here + i);
  const listing = await serialize(store);
  const side = pod.side();
  const http = side.http;
  const file = (url: string) => url.startsWith(here) && /^\d+$/.test(url.slice(here.length));
  const headers = (url: string) => ({
    "content-type": "text/plain",
    etag: '"unchanged"',
    link: `<${pod.acl(url)}>; rel="acl"`,
  });
  side.http = {
    ...http,
    head: async (url, init) =>
      file(url) ? new Response(null, { headers: headers(url) }) : http.head(url, init),
    get: async (url, init) => {
      if (url === here)
        return new Response(listing, { headers: { "content-type": "text/turtle" } });
      if (!file(url)) return http.get(url, init);
      reads.add(url);
      return new Response(bytes, { headers: headers(url) });
    },
  };
  return side;
}

it("reopens 10,001 verified copies and finishes the interrupted sharing of folders and files", async ({
  onTestFinished,
}) => {
  vi.stubGlobal("navigator", {});
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { stores, writes } = browserHistory();
  const { source, target, previous, stop, check } = await example();
  await stop();
  const pair = accountPair(source.side(), target.side());
  const options = {
    destination: target.root,
    leaving: true,
    rewriteIris: false,
    rewriteWebId: false,
  };
  const count = 10_001;
  const bytes = new TextEncoder().encode("content");
  const hash = await contentHash(bytes);
  const start = await openMove(pair, options);
  await start.run([], async () => {
    for (let i = 0; i < count; i++)
      await start.journal.put({
        sourceUrl: `${source.root}archive/${i}`,
        targetUrl: `${target.root}archive/${i}`,
        stage: "verified",
        etag: '"unchanged"',
        sourceVersion: '"unchanged"',
        hash,
        contentType: "text/plain",
      });
    for (const row of previous.values()) await start.journal.put(row);
    return false;
  });
  expect(stores.get("items")?.size).toBe(count + 4);
  const reopened = await openMove(pair, options);
  const reads = new Set<string>();
  const next = {
    source: await withArchive(source, count, reads, bytes),
    target: await withArchive(target, count, reads, bytes),
    journal: reopened.journal,
    leaving: true,
  };
  const before = target.requests.length;
  const beforeWrites = writes.length;
  const plan = await planMigration(next);
  expect(plan.resources.filter((r) => r.already)).toHaveLength(count + 2);
  expect(reads.size).toBe(0);
  const run = finalizePlan(plan, resolve(plan));
  const finished = await reopened.run([], async () => {
    const result = await executeMigration(run, next);
    expect(result).toMatchObject({ verified: true, failed: [], copied: [] });
    expect(result.unshared).toBeUndefined();
    expect(result.stillPrivate).toBeUndefined();
    return result.verified;
  });
  expect(reads.size).toBe(count);
  expect([...reads].every((url) => url.startsWith(target.root))).toBe(true);
  expect(writes.length - beforeWrites).toBeLessThan(18);
  expect(
    target.requests
      .slice(before)
      .filter((r) => r.method === "PUT")
      .map((r) => r.url)
      .sort(),
  ).toEqual(
    folders
      .flatMap((f) => [target.acl(target.root + f), target.acl(`${target.root}${f}file`)])
      .sort(),
  );
  await check();
  expect(finished.done).toBe(true);
  await removeMove(pair, finished);
  expect(await listMoves(pair)).toEqual([]);
  expect(stores.get("items")?.size).toBe(0);
}, 120_000);
async function example(writeEtags = false) {
  const source = new FakePod("https://old.example/pod/", "acp", "https://ids.example/old", "ess");
  const target = new FakePod("https://new.example/pod/", "wac");
  target.writeEtags = writeEtags;
  await source.initialize(await acl(source, source.root));
  await target.initialize(await acl(target, target.root));
  for (const folder of folders) {
    const here = source.root + folder;
    const who = folder === "one/" ? [[{ kind: "agent" as const, webId: stranger }]] : undefined;
    const controls = policy(grant(who), grant(who, { appliesTo: "members" }));
    source.store(here, "", "text/turtle");
    source.setAcl(here, await acl(source, here, controls));
    source.store(`${here}file`, "content");
  }
  const previous = new Map<string, MoveRow>();
  const journal = {
    previous,
    put: async (row: MoveRow) => {
      previous.set(row.sourceUrl, structuredClone(row));
    },
  };
  const sides = { source: source.side(), target: target.side(), leaving: true, journal };
  const run = async (onProgress?: (p: Progress) => void, signal?: AbortSignal) => {
    const plan = await planMigration(sides);
    return executeMigration(finalizePlan(plan, resolve(plan)), { ...sides, onProgress, signal });
  };
  const stop = async () => {
    const stop = new AbortController();
    const result = await run((p) => {
      if (p.phase === "copy" && p.done === p.total) stop.abort();
    }, stop.signal);
    expect(result.cancelled).toBe(true);
    expect(result.copied).toHaveLength(2);
    return result;
  };
  async function check() {
    for (const folder of folders)
      for (const suffix of ["", "file"]) {
        const path = target.root + folder + suffix;
        expect(await target.permissions(path), path).toEqual(
          folder === "public/" ? new Set(["read"]) : new Set(),
        );
        expect(await target.permissions(path, { agent: stranger }), path).toEqual(
          new Set(["read"]),
        );
        if (suffix) expect(new TextDecoder().decode(target.data.get(path)?.bytes)).toBe("content");
      }
    expect(source.requests.every((r) => ["GET", "HEAD"].includes(r.method))).toBe(true);
  }
  return { source, target, sides, previous, run, stop, check };
}

it.each([
  "wac",
  "acp",
] as const)("one Continue restores all four levels of nested %s sharing", async (system) => {
  const { source, target } = await pods("acp", system);
  const paths = ["d/", "d/e/", "d/e/f/", "d/e/f/g/"];
  const file = "d/e/f/g/data";
  for (const path of paths) {
    const url = source.root + path;
    source.store(url, "", "text/turtle");
    source.setAcl(url, await acl(source, url, policy(grant(undefined, { appliesTo: "both" }))));
  }
  source.store(source.root + file, "contents");
  const rows = new Map<string, MoveRow>();
  const run = async (stop?: AbortController) => {
    const sides = {
      source: source.side(),
      target: target.side(),
      leaving: true,
      journal: {
        previous: structuredClone(rows),
        async put(row: MoveRow) {
          rows.set(row.sourceUrl, structuredClone(row));
        },
      },
    };
    const plan = await planMigration(sides);
    return executeMigration(finalizePlan(plan, resolve(plan)), {
      ...sides,
      signal: stop?.signal,
      onProgress({ phase }) {
        if (phase === "copy") stop?.abort();
      },
    });
  };
  expect((await run(new AbortController())).cancelled).toBe(true);
  for (const path of [...paths, file])
    expect(await target.permissions(target.root + path)).toEqual(new Set());
  const after = target.requests.length;
  const next = await run();
  expect(next).toMatchObject({ verified: true, failed: [], copied: [] });
  expect(next.unshared).toBeUndefined();
  expect(next.stillPrivate).toBeUndefined();
  expect(next.skipped.filter((s) => paths.includes(s.url.slice(source.root.length)))).toEqual([]);
  expect(
    target.requests.slice(after).some((r) => r.method === "PUT" && r.url === target.root + file),
  ).toBe(false);
  for (const path of [...paths, file]) {
    expect(await target.permissions(target.root + path)).toEqual(new Set(["read"]));
    expect(rows.get(source.root + path)?.stage).toBe("verified");
  }
});

for (const system of ["wac", "acp"] as const)
  it.each([
    "leave out",
    "keep mine",
    "keep both",
    "never copied",
    "later rule edit",
    "lock saved again",
  ])(`finishes a resumed ${system} move with a choice inside a shared folder (%s)`, async (choice) => {
    const { source, target } = await pods("acp", system);
    target.writeEtags = false;
    const paths = ["d/", "d/sub/"];
    for (const path of paths) {
      const url = source.root + path;
      source.store(url, "", "text/turtle");
      source.setAcl(url, await acl(source, url, policy(grant(undefined, { appliesTo: "both" }))));
    }
    for (const name of ["a", "b", "c"]) source.store(`${source.root}d/sub/${name}`, name);
    const rows = new Map<string, MoveRow>();
    const sides = () => ({
      source: source.side(),
      target: target.side(),
      leaving: true,
      journal: {
        previous: structuredClone(rows),
        async put(row: MoveRow) {
          rows.set(row.sourceUrl, structuredClone(row));
        },
      },
    });
    const first = sides();
    const plan = await planMigration(first);
    const stop = new AbortController();
    const stopped = await executeMigration(finalizePlan(plan, resolve(plan)), {
      ...first,
      signal: stop.signal,
      onProgress({ phase, done }) {
        if (phase === "copy" && done === 2) stop.abort();
      },
    });
    const dir = `${target.root}d/sub/`;
    const kept = `${dir}a`;
    expect(stopped).toMatchObject({ cancelled: true, copied: [kept, `${dir}b`] });
    const edited = choice === "keep mine" || choice === "keep both";
    if (edited) target.store(kept, "owner edit");
    const before = target.data.get(kept);
    const rule = target.access.get(target.acl(kept));
    const parent = `${target.root}d/`;
    const ownRule = await acl(target, parent, policy(grant()));
    const next = sides();
    const locks = paths.map((path) => rows.get(source.root + path)?.aclEtag);
    const again = await planMigration(next);
    const answers = resolve(again, choice === "keep mine" ? { "target-exists": "skip" } : {});
    const leave = choice === "never copied" ? "c" : "a";
    const result = await executeMigration(
      finalizePlan(again, answers, edited ? [] : [`${source.root}d/sub/${leave}`]),
      {
        ...next,
        onProgress({ phase, current }) {
          if (choice === "later rule edit" && phase === "verify" && current === parent)
            target.setAcl(parent, ownRule);
        },
      },
    );
    expect(result).toMatchObject({ failed: [], verified: true });
    expect(result.unshared).toBeUndefined();
    expect(await target.permissions(`${dir}b`)).toEqual(new Set(["read"]));
    if (choice === "never copied") {
      expect(target.data.has(`${dir}c`)).toBe(false);
      expect(await target.permissions(parent)).toEqual(new Set(["read"]));
      expect(await target.permissions(dir)).toEqual(new Set(["read"]));
      expect(result.stillPrivate).toBeUndefined();
      return;
    }
    expect(target.data.get(kept)).toBe(before);
    expect(target.access.get(target.acl(kept))).toBe(rule);
    expect(await target.permissions(kept)).toEqual(new Set());
    expect(await target.permissions(`${dir}c`)).toEqual(new Set(["read"]));
    const confirmed = choice === "later rule edit" ? [dir] : [parent, dir];
    for (const url of confirmed) expect(await target.permissions(url)).toEqual(new Set());
    expect(result.stillPrivate?.toSorted()).toEqual(confirmed);
    expect(result.foldersWithKeptItems?.toSorted()).toEqual(confirmed);
    for (const [index, path] of paths.entries()) {
      expect(locks[index]).toBeTruthy();
      expect(rows.get(source.root + path)).toMatchObject({
        stage: "sharing",
        pending: true,
        aclEtag: locks[index],
      });
    }
    expect(result.log.some(({ message }) => message === "Migration verified")).toBe(false);
    if (choice === "keep both") expect(result.copied).toContain(`${dir}a-from-old-pod`);
    if (choice !== "leave out" && choice !== "lock saved again") return;

    // The same omission on another plan must keep both receipts, without
    // asking for a Continue that could not make any more progress.
    const repeat = sides();
    const repeated = await planMigration(repeat);
    const held = await executeMigration(
      finalizePlan(repeated, resolve(repeated), [`${source.root}d/sub/a`]),
      repeat,
    );
    expect(held.foldersWithKeptItems?.toSorted()).toEqual([parent, dir]);
    expect(held.unshared).toBeUndefined();
    expect(held.verified).toBe(true);
    if (choice === "lock saved again") {
      const old = target.access.get(target.acl(parent));
      target.setAcl(parent, new TextDecoder().decode(old?.bytes));
    }
    const parentLock = target.access.get(target.acl(parent));
    const start = target.requests.length;
    const include = sides();
    const all = await planMigration(include);
    const finished = await executeMigration(finalizePlan(all, resolve(all)), include);
    expect(finished).toMatchObject({ copied: [], failed: [], verified: true });
    expect(finished.unshared).toBeUndefined();
    expect(target.data.get(kept)).toBe(before);
    const restored = choice === "leave out" ? [kept, dir, parent] : [kept, dir];
    expect(
      target.requests
        .slice(start)
        .filter((r) => r.method === "PUT")
        .map((r) => r.url),
    ).toEqual(restored.map((url) => target.acl(url)));
    for (const url of restored) {
      expect(await target.permissions(url)).toEqual(new Set(["read"]));
      expect(rows.get(source.root + url.slice(target.root.length))).toMatchObject({
        stage: "verified",
        pending: false,
      });
    }
    if (choice === "lock saved again") {
      expect(target.access.get(target.acl(parent))).toBe(parentLock);
      expect(await target.permissions(parent)).toEqual(new Set());
    } else expect(finished.stillPrivate).toBeUndefined();
  });

for (const system of ["wac", "acp"] as const)
  it.each([
    "file",
    "folder",
  ])(`keeps a skipped Finish choice open inside a ${system} folder (%s)`, async (kind) => {
    const { source, target } = await pods("acp", system);
    target.writeEtags = false;
    const dir = `${source.root}d/`,
      copy = `${target.root}d/`;
    const item = kind === "file" ? "a" : "a/";
    const file = kind === "file" ? item : `${item}child`;
    source.store(dir, "", "text/turtle");
    source.setAcl(dir, await acl(source, dir, policy(grant(undefined, { appliesTo: "both" }))));
    if (kind === "folder") source.store(dir + item, "", "text/turtle");
    source.store(dir + file, "a", "image/png");
    source.store(`${dir}b`, "b", "image/png");
    const rows = new Map<string, MoveRow>();
    const run = async (signal?: AbortSignal, approve = false) => {
      const sides = {
        source: source.side(),
        target: target.side(),
        leaving: true,
        journal: {
          previous: structuredClone(rows),
          async put(row: MoveRow) {
            rows.set(row.sourceUrl, structuredClone(row));
          },
        },
      };
      const plan = await planMigration(sides);
      if (!signal)
        expect(plan.report.find((i) => i.kind === "finish")).toMatchObject({
          resourceUrl: dir + item,
          recommended: "skip",
        });
      return executeMigration(
        finalizePlan(plan, resolve(plan, approve ? { finish: "per-resource" } : {})),
        { ...sides, signal },
      );
    };
    const stop = new AbortController();
    target.afterWrite = (url) => {
      if (url === target.acl(copy + item)) {
        stop.abort();
        stop.signal.throwIfAborted();
      }
    };
    expect((await run(stop.signal)).cancelled).toBe(true);
    target.afterWrite = undefined;
    const lock = target.access.get(target.acl(copy + item));
    const empty = target.data.get(copy + item);
    const skipped = await run();
    expect(skipped.skipped).toContainEqual({ url: dir + item, reason: reasons.finish });
    expect(skipped).toMatchObject({
      failed: [],
      unshared: [copy + item],
      foldersWithKeptItems: [copy],
      stillPrivate: [copy],
    });
    expect(rows.get(dir)).toMatchObject({ stage: "sharing", pending: true });
    expect(rows.get(dir + item)).toMatchObject({ stage: "locking", pending: true });
    expect(await target.permissions(copy)).toEqual(new Set());
    expect(target.data.get(copy + item)).toBe(empty);
    expect(target.access.get(target.acl(copy + item))).toBe(lock);
    const sibling = target.data.get(`${copy}b`);
    expect(sibling?.bytes).toEqual(source.data.get(`${dir}b`)?.bytes);
    const finished = await run(undefined, true);
    expect(finished).toMatchObject({ failed: [], verified: true, copied: [copy + file] });
    expect(finished.unshared).toBeUndefined();
    expect(finished.stillPrivate).toBeUndefined();
    expect(target.data.get(`${copy}b`)).toBe(sibling);
    expect(target.data.get(copy + file)?.bytes).toEqual(source.data.get(dir + file)?.bytes);
    for (const url of [copy, copy + item, copy + file, `${copy}b`])
      expect(await target.permissions(url)).toEqual(new Set(["read"]));
  });

it("can close the tab after every delivered request and resume without a broader permission at any write", async () => {
  const attempt = async (cut: number) => {
    const { source, target, sides, check } = await example();
    const stop = new AbortController();
    const history: string[] = [];
    const violations: string[] = [];
    let running = false;
    target.afterWrite = async () => {
      for (const url of target.data.keys()) {
        if (url === target.root) continue;
        const path = url.slice(target.root.length);
        for (const identity of [
          {},
          { agent: "https://people.example/other" },
          { agent: stranger },
        ]) {
          const rights = await target.permissions(url, identity);
          for (const right of rights)
            if (right !== "read" || (!path.startsWith("public/") && identity.agent !== stranger))
              violations.push(`${path} ${right} ${identity.agent}`);
        }
      }
    };
    for (const [side, pod] of [
      [sides.source, source],
      [sides.target, target],
    ] as const) {
      side.http = createPodHttp({
        root: pod.root,
        fetch: async (input, init) => {
          stop.signal.throwIfAborted();
          const response = await pod.fetch(input, init);
          if (running) {
            history.push(`${init?.method} ${input}`);
            if (history.length === cut) {
              // The server acted. No acknowledgement reaches this tab, and it can
              // make no further requests or update the row from the response.
              stop.abort();
              stop.signal.throwIfAborted();
            }
          }
          return response;
        },
      });
    }
    const plan = await planMigration(sides);
    running = true;
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
      ...sides,
      signal: stop.signal,
    });
    if (cut) {
      expect(result.cancelled).toBe(true);
      sides.source = source.side();
      sides.target = target.side();
      const next = await planMigration(sides);
      // The owner recognizes the item and explicitly approves finishing
      // when a crash prevented the move from recording a server version.
      for (const item of next.report) {
        if (item.kind === "not-shared") expect(item.recommended).toBe("owner-only");
        if (item.kind === "finish") expect(item.severity).toBe("needs-decision");
      }
      const approved = resolve(next, { finish: "per-resource", "not-shared": "per-resource" });
      const resumed = await executeMigration(finalizePlan(next, approved), sides);
      expect(resumed).toMatchObject({ verified: true, failed: [] });
      expect(resumed.stillPrivate).toBeUndefined();
    } else expect(result.verified).toBe(true);
    expect(violations).toEqual([]);
    await check();
    expect([...target.data.keys()].sort()).toEqual(
      [
        target.root,
        ...folders.flatMap((folder) => [target.root + folder, `${target.root}${folder}file`]),
      ].sort(),
    );
    return history;
  };
  const history = await attempt(0);
  expect(history.length).toBeGreaterThan(30);
  for (const [index, request] of history.entries()) {
    try {
      await attempt(index + 1);
    } catch (cause) {
      throw new Error(`Closing during request ${index + 1}, ${request}`, { cause });
    }
  }
}, 120000);

it.each([
  false,
  true,
])("finishes both public and individual folder sharing after Stop (PUT ETags %s)", async (tags) => {
  const { target, stop, run, check, previous } = await example(tags);
  const first = await stop();
  expect(first.unshared?.slice().sort()).toEqual(
    folders.flatMap((f) => [target.root + f, `${target.root + f}file`]).sort(),
  );
  expect(previous.size).toBe(4);
  expect([...previous.values()].every((row) => row.aclEtag)).toBe(true);
  const writes = target.requests.length;
  const next = await run();
  expect(next).toMatchObject({ copied: [], failed: [], verified: true });
  expect(next.stillPrivate).toBeUndefined();
  expect(
    target.requests
      .slice(writes)
      .filter((r) => r.method === "PUT")
      .map((r) => r.url)
      .sort(),
  ).toEqual(
    folders
      .flatMap((f) => [target.acl(target.root + f), target.acl(`${target.root + f}file`)])
      .sort(),
  );
  expect(next.unshared).toBeUndefined();
  await check();
});

it.each([
  "absent",
  "weak",
  "strong",
  "edited lock",
])("checks a resumed folder and keeps moving siblings with %s folder version", async (mode) => {
  const { source, target, sides, previous, run, stop } = await example();
  const folder = `${target.root}public/`;
  sides.target.http = createPodHttp({
    root: target.root,
    fetch: async (input, init) => {
      const response = await target.fetch(input, init);
      if (input === folder && mode !== "strong") {
        response.headers.delete("etag");
        if (mode === "weak") response.headers.set("etag", 'W/"weak"');
      }
      return response;
    },
  });
  await stop();
  expect(previous.get(`${source.root}public/`)?.aclEtag).toBe(
    target.access.get(target.acl(folder))?.etag,
  );
  if (mode === "edited lock") target.setAcl(folder, await acl(target, folder));
  const intended = target.access.get(target.acl(folder));
  source.store(`${source.root}sibling`, "hello");
  const sibling = `${target.root}sibling`;
  expect(await run()).toMatchObject({ verified: true, copied: [sibling], failed: [] });
  expect(new TextDecoder().decode(target.data.get(sibling)?.bytes)).toBe("hello");
  expect(await run()).toMatchObject({ verified: true, copied: [], failed: [] });
  expect(await target.permissions(folder)).toEqual(
    mode === "edited lock" ? new Set() : new Set(["read"]),
  );
  if (mode === "edited lock") expect(target.access.get(target.acl(folder))).toBe(intended);
});

it("finishes the folders also for a stopped run that supplied only pending paths", async () => {
  const { sides, stop, check } = await example();
  const first = await stop();
  const plan = await planMigration({ ...sides, journal: undefined, unshared: first.unshared });
  const next = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(next).toMatchObject({ verified: true, failed: [] });
  expect(next.stillPrivate).toBeUndefined();
  await check();
});

it("checks previously copied files on a sharing-only resume even if the only new file is damaged", async () => {
  const { source, stop, run, check } = await example();
  await stop();
  const url = `${source.root}bad.ttl`;
  source.store(url, "broken Turtle", "text/turtle");
  const result = await run();
  expect(result.skipped).toContainEqual({ url, reason: reasons.invalid });
  expect(result).toMatchObject({ copied: [], failed: [], verified: true });
  expect(result.unshared).toBeUndefined();
  await check();
});

it.each([
  "share again",
  "keep private",
  "no changes",
])("saves the matching bytes and type with their own versions on resume (%s)", async (choice) => {
  const { source, target, sides, previous, run, stop } = await example();
  const from = `${source.root}public/file`,
    to = `${target.root}public/file`;
  await stop();
  const before = previous.get(from);
  if (choice !== "no changes") {
    source.store(from, "v2", "application/pdf");
    target.store(to, "v2", "application/pdf");
  }
  const current = target.data.get(to);
  if (!current) throw new Error("Expected the earlier copy");
  const records: MoveRow[] = [];
  const save = sides.journal.put;
  sides.journal.put = async (row) => {
    if (row.sourceUrl === from) records.push(structuredClone(row));
    await save(row);
  };
  const plan = await planMigration(sides);
  const decisions: Record<string, string> =
    choice === "share again" ? { "not-shared": "per-resource" } : {};
  const result = await executeMigration(finalizePlan(plan, resolve(plan, decisions)), sides);
  expect(result).toMatchObject({ verified: true, copied: [], failed: [] });
  if (choice === "keep private") {
    expect(result.stillPrivate).toContain(to);
    expect(previous.get(from)).toEqual(before);
    expect(records).toHaveLength(0);
  } else {
    expect(await target.permissions(to)).toEqual(new Set(["read"]));
    expect(records.map((r) => r.stage)).toEqual(["sharing", "shared", "verified"]);
    for (const row of records)
      expect(row).toMatchObject({
        hash: await contentHash(current.bytes),
        contentType: current.type,
        etag: current.etag,
        sourceVersion: source.data.get(from)?.etag,
      });
  }
  for (let i = 0; i < 2; i++)
    expect(await run()).toMatchObject({ verified: true, copied: [], failed: [] });
});

it("preserves identical-looking rules with new versions and reports only private items", async () => {
  const { target, stop, run } = await example();
  await stop();
  const changed = [`${target.root}public/`, `${target.root}one/file`];
  for (const url of changed) target.setAcl(url, await acl(target, url));
  const opened = `${target.root}one/`;
  target.setAcl(opened, await acl(target, opened, policy(grant())));
  const preserved = [...changed, opened].map((url) => target.access.get(target.acl(url)));
  const result = await run();
  expect(result.stillPrivate?.sort()).toEqual([...changed].sort());
  expect([...changed, opened].map((url) => target.access.get(target.acl(url)))).toEqual(preserved);
  expect(await target.permissions(`${target.root}public/file`)).toEqual(new Set(["read"]));
});

it("does not give inherited access to an unrelated child added during a pause", async () => {
  const { target, stop, run } = await example();
  await stop();
  const folder = `${target.root}public/`;
  target.store(`${folder}mine`, "private");
  const before = target.access.get(target.acl(folder));
  const result = await run();
  expect(result.stillPrivate).toEqual([folder]);
  expect(target.access.get(target.acl(folder))).toBe(before);
  expect(await target.permissions(`${folder}mine`)).toEqual(new Set());
  expect(await target.permissions(`${folder}file`)).toEqual(new Set(["read"]));
});

it("refuses an edited lock before filling the file even when the PUT response had no tag", async () => {
  const { target, run } = await example();
  const file = `${target.root}one/file`;
  target.afterWrite = async (url) => {
    if (url === target.acl(file)) target.setAcl(file, await acl(target, file, policy(grant())));
  };
  const result = await run();
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.error).toContain("changed after write");
  expect(target.data.get(file)?.bytes.length).toBe(0);
});

it("never converts a replacement that keeps the person's rules into a pending grant", async () => {
  const { source, target, sides, previous, run } = await example(true);
  const path = "public/file";
  const from = source.root + path,
    to = target.root + path;
  target.store(`${target.root}public/`, "", "text/turtle");
  target.store(to, "previous");
  target.setAcl(to, await acl(target, to));
  const oldRules = target.access.get(target.acl(to));
  const plan = await planMigration(sides);
  const choices = resolve(plan);
  const item = plan.report.find(
    (item) => item.resourceUrl === from && item.kind === "target-exists",
  );
  if (!item) throw new Error("Expected a replacement question");
  const stop = new AbortController();
  const first = await executeMigration(finalizePlan(plan, { ...choices, [item.id]: "overwrite" }), {
    ...sides,
    signal: stop.signal,
    onProgress: (p) => {
      if (p.phase === "copy" && p.current === to) stop.abort();
    },
  });
  expect(first.cancelled).toBe(true);
  expect(previous.get(from)?.stage).toBe("copied");
  expect((await run()).verified).toBe(true);
  expect(await target.permissions(to)).toEqual(new Set());
  expect(target.access.get(target.acl(to))).toBe(oldRules);
});

it("does not automatically share a matching file whose bytes on both sides changed after Stop", async () => {
  const { source, target, stop, run } = await example(false);
  await stop();
  const from = `${source.root}public/file`,
    to = `${target.root}public/file`;
  source.store(from, "changed");
  target.store(to, "changed");
  const old = target.access.get(target.acl(to));
  const next = await run();
  expect(next.stillPrivate).toContain(to);
  expect(target.access.get(target.acl(to))).toBe(old);
  expect(await target.permissions(to)).toEqual(new Set());
});
