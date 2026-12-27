// AUTHORED-BY GPT-6.3 Astra
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { movedContent } from "../../src/engine/content.js";
import {
  executeMigration,
  finalizePlan,
  type MigrationPlan,
  planMigration,
} from "../../src/engine/index.js";
import { serialize } from "../../src/engine/rdf.js";
import type { MoveRow } from "../../src/engine/record.js";
import { contentHash } from "../../src/engine/resource-body.js";
import { acl, grant, pods, policy, resolve } from "./helpers.js";
import { RdfNode } from "./rdf-node.js";

it.each([
  "start updating the old WebID",
  "stop updating the old WebID",
  "stop updating links",
])("checks unchanged RDF against new choices to %s", async (choice) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}profile.ttl`,
    to = `${target.root}profile.ttl`;
  const store = new Store();
  const node = new RdfNode(from, store, DataFactory);
  node.add("https://example.org/author", source.owner);
  node.add("https://example.org/photo", `${source.root}picture`);
  source.store(from, await serialize(store), "text/turtle");
  const rows = new Map<string, MoveRow>();
  const sides = {
    source: source.side(),
    target: target.side(),
    rewriteIris: choice === "stop updating links",
    rewriteWebId: choice === "stop updating the old WebID",
    journal: {
      previous: rows,
      async put(row: MoveRow) {
        rows.set(row.sourceUrl, row);
      },
    },
  };
  const first = await planMigration(sides);
  expect(await executeMigration(finalizePlan(first, resolve(first)), sides)).toMatchObject({
    verified: true,
    copied: [to],
  });
  const earlier = required(target.data.get(to));
  sides.rewriteIris = false;
  sides.rewriteWebId = choice === "start updating the old WebID";
  const plan = await planMigration(sides);
  const executable = finalizePlan(plan, resolve(plan, { "target-exists": "overwrite" }));
  const expected = await movedContent(from, to, {
    ...sides,
    places: new Map(executable.plan.resources.map((r) => [r.sourceUrl, r.targetUrl])),
    onGraphProofOnly() {},
  });
  expect(earlier.bytes).not.toEqual(expected.bytes);
  const result = await executeMigration(executable, sides);
  expect(result).toMatchObject({ verified: true, copied: [to] });
  expect(target.data.get(to)?.bytes).toEqual(expected.bytes);
  expect(rows.get(from)?.hash).toBe(await contentHash(expected.bytes));
});

it("compares rewritten links against a verified copy before suggesting a replacement", async () => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}page.ttl`,
    to = `${target.root}page.ttl`;
  const edit = async (link: string) => {
    const store = new Store();
    new RdfNode(from, store, DataFactory).add("https://example.org/see", source.root + link);
    source.store(from, await serialize(store), "text/turtle");
  };
  const rows = new Map<string, MoveRow>();
  const sides = {
    source: source.side(),
    target: target.side(),
    rewriteIris: true,
    journal: {
      previous: rows,
      async put(row: MoveRow) {
        rows.set(row.sourceUrl, row);
      },
    },
  };
  await edit("first");
  const initial = await planMigration(sides);
  const first = await executeMigration(finalizePlan(initial, resolve(initial)), sides);
  expect(first).toMatchObject({ copied: [to], verified: true });
  expect(rows.get(from)?.stage).toBe("verified");
  expect(new TextDecoder().decode(target.data.get(to)?.bytes)).toContain(`${target.root}first`);
  source.requests.length = 0;
  const sameTags = await planMigration(sides);
  expect(sameTags.resources.find((r) => r.sourceUrl === from)?.already).toBe(true);
  // Even unchanged RDF may refer to another file whose chosen location has changed.
  expect(source.requests.some((r) => r.method === "GET" && r.url === from)).toBe(true);
  await edit("first");
  const same = await planMigration(sides);
  expect(same.resources.find((r) => r.sourceUrl === from)?.already).toBe(true);
  await edit("second");
  const changed = await planMigration(sides);
  expect(
    changed.report.find((r) => r.kind === "target-exists" && r.resourceUrl === from),
  ).toMatchObject({
    recommended: "overwrite",
    unchangedCopy: true,
  });
  const result = await executeMigration(finalizePlan(changed, resolve(changed)), sides);
  expect(result).toMatchObject({ verified: true, copied: [to] });
  expect(new TextDecoder().decode(target.data.get(to)?.bytes)).toContain(`${target.root}second`);
});

it("checks and reports a private match when its original rules cannot be read", async () => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "same");
  source.denied.set(`GET ${source.acl(from)}`, 403);
  target.store(to, "same");
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result).toMatchObject({ verified: true, stillPrivate: [to], copied: [] });
  expect(target.requests.some((r) => r.method === "PUT")).toBe(false);
});

function required<T>(value: T | undefined) {
  if (value === undefined) throw new Error("Missing fixture");
  return value;
}

it.each([
  "edited source",
  "edited target",
  "replace in place",
  "keep old links",
  "removed copy",
])("checks a page against the photo address chosen at review (%s)", async (change) => {
  const { source, target } = await pods("acp", "wac");
  const page = `${source.root}page.ttl`,
    copy = `${target.root}page.ttl`;
  const photo = `${source.root}photo.jpg`,
    first = `${target.root}photo.jpg`;
  const beside = `${target.root}photo-from-old-pod.jpg`;
  const graph = new Store();
  new RdfNode(page, graph, DataFactory).add("https://example.org/photo", photo);
  source.store(page, await serialize(graph), "text/turtle");
  source.store(photo, "first", "image/jpeg");
  if (change === "removed copy") target.store(first, "mine", "image/jpeg");
  const rows = new Map<string, MoveRow>();
  const sides = {
    source: source.side(),
    target: target.side(),
    rewriteIris: true,
    rewriteWebId: false,
    journal: {
      previous: rows,
      async put(row: MoveRow) {
        rows.set(row.sourceUrl, row);
      },
    },
  };
  const initial = await planMigration(sides);
  expect(await executeMigration(finalizePlan(initial, resolve(initial)), sides)).toMatchObject({
    verified: true,
    copied: expect.arrayContaining([copy]),
  });
  const before = required(target.data.get(copy));
  if (change === "edited target") target.store(first, "a different photo", "image/jpeg");
  else if (change === "removed copy") target.data.delete(beside);
  else source.store(photo, "second", "image/jpeg");
  const p = await planMigration(sides);
  const answers = {
    ...resolve(p, {
      "target-exists": change === "replace in place" ? "overwrite" : "per-resource",
      "update-links": change === "keep old links" ? "skip" : "overwrite",
    }),
  };
  const question = p.report.find(
    (item) => item.kind === "update-links" && item.resourceUrl === page,
  );
  if (change !== "removed copy") {
    expect(question?.severity).toBe("needs-decision");
    const missing = { ...answers };
    delete missing[required(question).id];
    expect(() => finalizePlan(p, missing)).toThrow(/Resolve report item/);
  }
  const selected = finalizePlan(p, answers);
  const result = await executeMigration(selected, sides);
  const places = new Map(selected.plan.resources.map((r) => [r.sourceUrl, r.targetUrl]));
  expect(places.get(photo)).toBe(change === "replace in place" ? first : beside);
  const wanted = await movedContent(page, copy, { ...sides, places, onGraphProofOnly() {} });
  const actual = required(target.data.get(copy));
  expect(source.requests.every((r) => r.method === "GET" || r.method === "HEAD")).toBe(true);
  if (change === "keep old links") {
    expect(result.verified).toBe(false);
    expect(result.skipped).toContainEqual({ url: page, reason: expect.stringMatching(/links/i) });
    expect(actual).toEqual(before);
    expect(actual.bytes).not.toEqual(wanted.bytes);
  } else {
    expect(result).toMatchObject({ failed: [], verified: true });
    expect(actual.bytes).toEqual(wanted.bytes);
    expect(rows.get(page)?.hash).toBe(await contentHash(wanted.bytes));
    if (change === "replace in place" || change === "removed copy") expect(actual).toEqual(before);
    else expect(result.copied).toContain(copy);
    const next = await planMigration(sides);
    expect(await executeMigration(finalizePlan(next, resolve(next)), sides)).toMatchObject({
      verified: true,
      copied: [],
    });
  }
});
const name = "photo.jpg";

it("never offers to overwrite a linked page which the server protects as a description", async () => {
  const { source, target } = await pods("acp", "wac");
  const page = `${source.root}page.ttl`,
    to = `${target.root}page.ttl`;
  const photo = source.root + name;
  const graph = new Store();
  new RdfNode(page, graph, DataFactory).add("https://example.org/photo", photo);
  source.store(page, await serialize(graph), "text/turtle");
  source.store(photo, "old", "image/jpeg");
  const sides = { source: source.side(), target: target.side(), rewriteIris: true };
  const first = await planMigration(sides);
  expect((await executeMigration(finalizePlan(first, resolve(first)), sides)).verified).toBe(true);
  const before = target.data.get(to);
  target.store(target.root + name, "owner's new image", "image/jpeg");
  const head = sides.target.http.head;
  sides.target.http = {
    ...sides.target.http,
    head: async (url, init) => {
      const response = await head(url, init);
      if (url === target.root + name) {
        response.headers.append("link", `<${to}>; rel="describedby"`);
        response.headers.delete("content-type");
      }
      return response;
    },
  };
  const plan = await planMigration(sides);
  const item = plan.report.find((i) => i.resourceUrl === page && i.kind === "update-links");
  expect(item?.options.map((o) => o.id)).toEqual(["skip", "abort"]);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.verified).toBe(false);
  expect(target.data.get(to)).toBe(before);
  expect(result.skipped).toContainEqual({ url: page, reason: expect.stringMatching(/links/) });
});

async function scenario(beside = false) {
  const { source, target } = await pods("acp", "wac");
  const from = source.root + name,
    original = target.root + name;
  const to = beside ? `${target.root}photo-from-old-pod.jpg` : original;
  target.writeEtags = false;
  const store = (value: string) => source.store(from, value, "image/jpeg");
  store("v1");
  if (beside) target.store(original, "already here", "image/jpeg");
  const rows = new Map<string, MoveRow>();
  const sides = {
    source: source.side(),
    target: target.side(),
    journal: {
      previous: rows,
      put: async (row: MoveRow) => {
        rows.set(row.sourceUrl, row);
      },
    },
  };
  const plan = () => planMigration(sides);
  const run = (p: MigrationPlan, choices = {}) =>
    executeMigration(finalizePlan(p, resolve(p, choices)), sides);
  const question = (p: MigrationPlan) =>
    p.report.find((i) => i.kind === "target-exists" && i.resourceUrl === from);
  expect(await run(await plan())).toMatchObject({ verified: true, copied: [to] });
  return { source, target, sides, store, from, original, to, rows, plan, run, question };
}

it.each([
  false,
  true,
])("suggests updating the last verified version after each edit (beside %s)", async (beside) => {
  const { source, target, store, from, original, to, rows, plan, run, question } =
    await scenario(beside);
  for (const value of ["v2", "v3"]) {
    expect(rows.get(from)).toMatchObject({
      stage: "verified",
      targetUrl: to,
      sourceVersion: source.data.get(from)?.etag,
      etag: target.data.get(to)?.etag,
      aclEtag: target.access.get(target.acl(to))?.etag,
      hash: await contentHash(required(target.data.get(to)).bytes),
    });
    store(value);
    const p = await plan();
    expect(question(p)).toMatchObject({ recommended: "overwrite", unchangedCopy: true });
    expect(p.resources.find((item) => item.sourceUrl === from)?.targetUrl).toBe(to);
    const answer = { ...resolve(p) };
    delete answer[required(question(p)).id];
    expect(() => finalizePlan(p, answer)).toThrow();
    expect(await run(p)).toMatchObject({ verified: true, copied: [to] });
    expect(new TextDecoder().decode(target.data.get(to)?.bytes)).toBe(value);
    if (beside)
      expect(new TextDecoder().decode(target.data.get(original)?.bytes)).toBe("already here");
  }
  expect([...target.data.keys()]).toHaveLength(beside ? 3 : 2);
});

it.each([
  "data",
  "empty",
  "rules",
  "weak",
  "malformed",
] as const)("keeps both after a change to the target or missing evidence (%s)", async (what) => {
  const { target, store, from, to, rows, plan, run, question } = await scenario();
  const old = required(rows.get(from));
  if (what === "data" || what === "empty")
    target.store(to, what === "empty" ? "" : "personal", "image/jpeg");
  if (what === "rules") target.setAcl(to, await acl(target, to, policy(grant())));
  if (what === "weak" || what === "malformed") {
    const tag = what === "weak" ? 'W/"v1"' : "*";
    required(target.data.get(to)).etag = tag;
    old.etag = tag;
  }
  const keep = target.data.get(to);
  store("v2");
  const p = await plan();
  expect(question(p)?.recommended).toBe("per-resource");
  expect(question(p)?.unchangedCopy).toBeUndefined();
  expect(await run(p)).toMatchObject({
    verified: true,
    copied: [`${target.root}photo-from-old-pod.jpg`],
  });
  expect(target.data.get(to)).toBe(keep);
});

it("does not overwrite even a verified copy if the person chooses to keep both", async () => {
  const { target, store, to, plan, run, question } = await scenario();
  store("v2");
  const p = await plan();
  expect(question(p)?.recommended).toBe("overwrite");
  expect(await run(p, { "target-exists": "per-resource" })).toMatchObject({
    verified: true,
    copied: [`${target.root}photo-from-old-pod.jpg`],
  });
  expect(new TextDecoder().decode(target.data.get(to)?.bytes)).toBe("v1");
});

it("uses strong version evidence to avoid comparing downloads but still reads the destination for final verification", async () => {
  const { source, target, from, to, plan, run } = await scenario();
  source.requests.length = 0;
  target.requests.length = 0;
  const p = await plan();
  expect(p.resources.find((r) => r.sourceUrl === from)?.already).toBe(true);
  expect(source.requests.some((r) => r.method === "GET" && r.url === from)).toBe(false);
  expect(target.requests.some((r) => r.method === "GET" && r.url === to)).toBe(false);
  target.data.get(to)?.bytes.set(new TextEncoder().encode("XX"));
  const result = await run(p);
  expect(result).toMatchObject({
    verified: false,
    copied: [],
    failed: [{ url: to, error: "Content verification failed" }],
  });
  expect(target.requests.filter((r) => r.method === "GET" && r.url === to)).toHaveLength(1);
});

it.each([
  "absent",
  "same date",
  "weak",
  "strong",
  "media type",
  "read refused",
  "unchanged",
  "target",
])("binds a replacement to the two reviewed versions (%s)", async (change) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}photo.jpg`,
    to = `${target.root}photo.jpg`;
  source.store(from, "reviewed", "image/jpeg");
  source.store(`${source.root}other`, "healthy");
  target.store(to, "mine", "image/jpeg");
  const reader = source.side();
  reader.http = { ...reader.http };
  for (const method of ["get", "head"] as const) {
    const read = reader.http[method];
    reader.http[method] = async (url, init) => {
      const response = await read(url, init);
      if (url !== from || change === "strong") return response;
      response.headers.delete("etag");
      if (change === "same date")
        response.headers.set("last-modified", "Sat, 26 Dec 2026 16:00:00 GMT");
      if (change === "weak") response.headers.set("etag", 'W/"same"');
      return response;
    };
  }
  if (change === "read refused") source.denied.set(`GET ${from}`, 403);
  const sides = { source: reader, target: target.side(), rewriteIris: true };
  const plan = await planMigration(sides);
  const chosen = finalizePlan(plan, resolve(plan, { "target-exists": "overwrite" }));
  expect(source.requests.some((r) => r.method === "GET" && r.url === from)).toBe(true);
  if (change === "read refused") source.denied.clear();
  else if (change === "target") target.store(to, "edited", "image/jpeg");
  else if (change === "media type") source.store(from, "reviewed", "image/png");
  else if (change !== "unchanged") source.store(from, "unreviewed", "image/jpeg");
  const before = target.data.get(to);
  const result = await executeMigration(chosen, sides);
  expect(result.copied).toContain(`${target.root}other`);
  if (change === "unchanged") {
    expect(result.copied).toContain(to);
    expect(target.data.get(to)?.bytes).toEqual(source.data.get(from)?.bytes);
  } else {
    expect(target.data.get(to)).toBe(before);
    expect(target.requests.filter((r) => r.url === to && r.method === "PUT")).toEqual([]);
    expect(result.skipped).toContainEqual({
      url: from,
      reason: expect.stringMatching(/changed|check/),
    });
  }
});

it("checks a weak source tag by downloading that file again", async () => {
  const { source, target, from, to, rows, plan, question } = await scenario();
  const tag = 'W/"x"';
  required(source.data.get(from)).etag = tag;
  required(rows.get(from)).sourceVersion = tag;
  source.data.get(from)?.bytes.set(new TextEncoder().encode("v2"));
  source.requests.length = 0;
  target.requests.length = 0;
  const p = await plan();
  expect(question(p)?.recommended).toBe("overwrite");
  expect(source.requests.filter((r) => r.method === "GET" && r.url === from)).toHaveLength(1);
  expect(target.requests.some((r) => r.method === "GET" && r.url === to)).toBe(false);
});

it.each([
  false,
  true,
])("checks the representation when HEAD changes type but keeps the reviewed tag (GET changed %s)", async (changed) => {
  const { source, target, from, to, plan, run, sides } = await scenario();
  const sourceHttp = sides.source.http;
  sides.source.http = {
    ...sourceHttp,
    head: async (url, init) => {
      const head = await sourceHttp.head(url, init);
      if (url === from) head.headers.set("content-type", "image/png");
      return head;
    },
  };
  if (changed) required(source.data.get(from)).type = "image/png";
  source.requests.length = 0;
  const before = target.data.get(to);
  const result = await run(await plan());
  expect(source.requests.some((request) => request.url === from && request.method === "GET")).toBe(
    true,
  );
  expect(result.verified).toBe(!changed);
  expect(target.data.get(to)).toBe(before);
  if (changed)
    expect(result.skipped).toContainEqual({ url: from, reason: expect.stringMatching(/changed/) });
});

it("shows both modification dates for different versions and rejects unrelated saved paths", async () => {
  const { target, from, to, store, sides, rows, plan, question } = await scenario();
  const other = `${target.root}family.jpg`;
  target.store(other, "v1", "image/jpeg");
  required(rows.get(from)).targetUrl = other;
  required(rows.get(from)).etag = target.data.get(other)?.etag;
  store("v2");
  for (const [side, url, date] of [
    [sides.source, from, "Mon, 14 Dec 2026 10:00:00 GMT"],
    [sides.target, to, "Fri, 25 Dec 2026 10:00:00 GMT"],
  ] as const) {
    const head = side.http.head;
    side.http = {
      ...side.http,
      head: async (path, init) => {
        const response = await head(path, init);
        if (path === url) response.headers.set("last-modified", date);
        return response;
      },
    };
  }
  const p = await plan();
  expect(p.resources.find((r) => r.sourceUrl === from)?.targetUrl).toBe(to);
  expect(question(p)).toMatchObject({
    recommended: "per-resource",
    dates: { source: "2026-12-14T10:00:00.000Z", target: "2026-12-25T10:00:00.000Z" },
  });
});

it.each([
  "*",
  '"one", "another"',
  'W/"weak"',
])("refuses a non-specific validator for content and access (%s)", async (tag) => {
  const { target, to, store, plan } = await scenario();
  required(target.data.get(to)).etag = tag;
  required(target.access.get(target.acl(target.root))).etag = tag;
  store("v2");
  const proposed = await plan();
  expect(() => finalizePlan(proposed, resolve(proposed, { "target-exists": "overwrite" }))).toThrow(
    /ETag/,
  );
  expect(() => finalizePlan(proposed, resolve(proposed, { "protected-target": "merge" }))).toThrow(
    /ETag/,
  );
});
