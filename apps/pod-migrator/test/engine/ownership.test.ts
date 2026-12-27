// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { executeMigration, finalizePlan, planMigration } from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import type { MoveRow } from "../../src/engine/record.js";
import { acl, grant, pods, policy, resolve } from "./helpers.js";

async function move(folder: boolean, system: "wac" | "acp" = "wac") {
  const { source, target } = await pods("acp", system);
  target.writeEtags = false;
  const path = folder ? "photos/" : "note";
  const from = source.root + path,
    to = target.root + path;
  source.store(from, folder ? "" : "shared", folder ? "text/turtle" : "text/plain");
  source.setAcl(
    from,
    await acl(source, from, policy(grant(undefined, { appliesTo: folder ? "both" : "resource" }))),
  );
  const rows = new Map<string, MoveRow>();
  const stop = new AbortController();
  const close = () => {
    stop.abort();
    stop.signal.throwIfAborted();
  };
  const run = async (cut?: MoveRow["stage"], leaveOut: string[] = []) => {
    const options = {
      source: source.side(),
      target: target.side(),
      leaving: true,
      journal: {
        previous: structuredClone(rows),
        async put(row: MoveRow) {
          rows.set(row.sourceUrl, structuredClone(row));
          if (row.stage === cut) close();
        },
      },
    };
    const plan = await planMigration(options);
    const result = await executeMigration(finalizePlan(plan, resolve(plan), leaveOut), {
      ...options,
      signal: cut ? stop.signal : undefined,
    });
    return { plan, result };
  };
  return { source, target, from, to, rows, run, close };
}

it.each([
  "wac",
  "acp",
] as const)("a creation intent cannot authorize sharing someone else's identical %s file", async (system) => {
  const { target, from, to, run } = await move(false, system);
  expect((await run("creating")).result.cancelled).toBe(true);
  expect(target.data.has(to)).toBe(false);
  target.store(to, "shared");
  target.setAcl(to, await acl(target, to));
  const before = target.access.get(target.acl(to));
  const { result } = await run();
  expect(result.stillPrivate).toContain(to);
  expect(result.skipped).toContainEqual({ url: from, reason: "It is already in the new pod" });
  expect(target.access.get(target.acl(to))).toBe(before);
  expect(await target.permissions(to)).toEqual(new Set());
});

it.each([
  false,
  true,
])("a new empty file keeps its own rule when the person replaces only its content (intent %s)", async (intent) => {
  const { target, to, source, from, run, rows } = await move(false);
  if (intent) expect((await run("creating")).result.cancelled).toBe(true);
  target.store(to, "");
  target.setAcl(to, await acl(target, to));
  const before = target.access.get(target.acl(to));
  const sides = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: { previous: rows, put: async () => {} },
  };
  const plan = await planMigration(sides);
  const answer = plan.report.find((i) => i.resourceUrl === from && i.kind === "target-exists");
  expect(answer?.recommended).toBe("per-resource");
  const result = await executeMigration(
    finalizePlan(plan, resolve(plan, { "target-exists": "overwrite" })),
    sides,
  );
  expect(result.copied).toEqual([to]);
  expect(result.stillPrivate).toContain(to);
  expect(target.access.get(target.acl(to))).toBe(before);
  expect(await target.permissions(to)).toEqual(new Set());
});

for (const folder of [false, true])
  it.each([
    "creation",
    "lock",
    "lock saved again",
    "recorded lock",
  ] as const)(`preserves new private rules after closing a ${folder ? "folder" : "file"} at %s`, async (at) => {
    const { target, from, to, rows, run, close } = await move(folder);
    target.afterWrite = (url) => {
      if (at !== "recorded lock" && url === (at === "creation" ? to : target.acl(to))) close();
    };
    expect((await run("locked")).result.cancelled).toBe(true);
    target.afterWrite = undefined;
    expect(rows.get(from)?.aclEtag !== undefined).toBe(at === "recorded lock");
    const written = target.access.get(target.acl(to));
    const next =
      at === "lock saved again" ? new TextDecoder().decode(written?.bytes) : await acl(target, to);
    target.setAcl(to, next);
    const edit = target.access.get(target.acl(to));
    const file = target.data.get(to);
    await run();
    expect(target.access.get(target.acl(to))).toBe(edit);
    expect(target.data.get(to)).toBe(file);
    expect(await target.permissions(to)).toEqual(new Set());
  });

it("does not open a file saved again with identical bytes while its grant is pending", async () => {
  const { target, from, to, run, rows } = await move(false);
  expect((await run("copied")).result.cancelled).toBe(true);
  expect(rows.get(from)?.etag).toBe(target.data.get(to)?.etag);
  target.store(to, "shared");
  const lock = target.access.get(target.acl(to));
  const { result } = await run();
  expect(result.stillPrivate).toContain(to);
  expect(target.access.get(target.acl(to))).toBe(lock);
});

it("does not finish someone else's unmarked folder from an intent alone", async () => {
  const { target, from, to, run } = await move(true);
  expect((await run("creating")).result.cancelled).toBe(true);
  target.store(to, "", "text/turtle");
  const { plan, result } = await run();
  expect(plan.report.find((i) => i.resourceUrl === from && i.kind === "finish")).toMatchObject({
    recommended: "skip",
  });
  expect(result.aclWritten).toEqual([]);
  expect(await target.permissions(to)).toEqual(new Set());
});

it.each([
  "wac",
  "acp",
] as const)("only finishes the contents of an unconfirmed %s folder on request", async (system) => {
  const { source, target, from, to, rows, run, close } = await move(true, system);
  source.store(`${from}picture`, "my picture");
  target.afterWrite = (url) => {
    if (url === target.acl(to)) close();
  };
  expect((await run("locked")).result.cancelled).toBe(true);
  target.afterWrite = undefined;
  expect(rows.get(from)?.stage).toBe("locking");
  const lock = target.access.get(target.acl(to));
  const { plan, result } = await run();
  expect(plan.report.find((i) => i.resourceUrl === from && i.kind === "finish")).toMatchObject({
    recommended: "skip",
  });
  expect(result.aclWritten).toEqual([]);
  expect(target.access.get(target.acl(to))).toBe(lock);
  expect(target.data.has(`${to}picture`)).toBe(false);
  expect(await target.permissions(to)).toEqual(new Set());
  const sides = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: { previous: rows, put: async () => {} },
  };
  const again = await planMigration(sides);
  const approved = finalizePlan(again, resolve(again, { finish: "per-resource" }));
  expect(await executeMigration(approved, sides)).toMatchObject({
    verified: true,
    copied: [`${to}picture`],
  });
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
  expect(await target.permissions(`${to}picture`)).toEqual(new Set(["read"]));
});

it("does not lock or open a newly created folder with an unexpected child", async () => {
  const { target, to, run } = await move(true);
  target.afterWrite = (url) => {
    if (url === to) target.store(`${to}mine`, "my notes");
  };
  const { result } = await run();
  expect(result.verified).toBe(false);
  expect(result.aclWritten).toEqual([]);
  expect(await target.permissions(to)).toEqual(new Set());
  expect(target.data.has(`${to}mine`)).toBe(true);
});

for (const tags of [false, true])
  it.each([
    "content",
    "rules",
  ] as const)(`never adopts an owner's identical %s resave during verification (PUT tags ${tags})`, async (edit) => {
    const { source, target, from, to, rows } = await move(false);
    target.writeEtags = tags;
    const sides = {
      source: source.side(),
      target: target.side(),
      leaving: true,
      journal: {
        previous: rows,
        async put(row: MoveRow) {
          rows.set(row.sourceUrl, row);
        },
      },
    };
    const initial = await planMigration(sides);
    let changed = false;
    await executeMigration(finalizePlan(initial, resolve(initial)), {
      ...sides,
      onProgress({ phase, current }) {
        if (phase !== "grant" || current !== to) return;
        changed = true;
        if (edit === "content") target.store(to, "shared");
        else target.setAcl(to, new TextDecoder().decode(target.access.get(target.acl(to))?.bytes));
      },
    });
    expect(changed).toBe(true);
    const owner = target.data.get(to);
    const rules = target.access.get(target.acl(to));
    expect(rows.get(from)).not.toMatchObject({ etag: owner?.etag, aclEtag: rules?.etag });
    source.store(from, "later");
    const plan = await planMigration(sides);
    expect(
      plan.report.find((i) => i.resourceUrl === from && i.kind === "target-exists")?.recommended,
    ).toBe("per-resource");
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
    expect(result.copied).toEqual([`${to}-from-old-pod`]);
    expect(target.data.get(to)).toBe(owner);
    expect(target.access.get(target.acl(to))).toBe(rules);
  });

it.each([
  "application/pdf",
  "text/plain",
  "text/plain; move=someone-else",
])("does not adopt an empty %s when creation returned no version", async (type) => {
  const { source, target, from, to, run } = await move(false);
  source.store(`${source.root}other`, "also");
  let tag: string | undefined;
  target.afterWrite = (url) => {
    if (url === to && !tag) {
      target.store(to, "", type);
      tag = target.data.get(to)?.etag;
    }
  };
  const { result } = await run();
  expect(tag).toBeTruthy();
  expect(target.data.get(to)).toMatchObject({ type, etag: tag, bytes: new Uint8Array() });
  expect(result.skipped).toContainEqual({ url: from, reason: reasons.targetChanged });
  expect(result.copied).toEqual([`${target.root}other`]);
  expect(
    target.requests.filter(
      (r) => (r.url === to || r.url === target.acl(to)) && ["PUT", "DELETE"].includes(r.method),
    ),
  ).toHaveLength(1);
});

it.each([
  false,
  true,
])("protects another writer’s empty octet-stream file between PUT and HEAD (PUT version %s)", async (version) => {
  const { source, target, from, to, run } = await move(false);
  target.writeEtags = version;
  const siblings = ["other", "rest"];
  for (const name of siblings) source.store(source.root + name, name, "image/png");
  let other: string | undefined;
  target.afterWrite = (url) => {
    if (url === to && !other) {
      target.store(to, "", "application/octet-stream");
      other = target.data.get(to)?.etag;
    }
  };
  const { result } = await run();
  target.afterWrite = undefined;
  expect(other).toBeTruthy();
  const copied = siblings.map((name) => target.root + name);
  if (version) {
    expect(result.skipped).toContainEqual({ url: from, reason: reasons.targetChanged });
    expect(result).toMatchObject({ copied, failed: [], verified: true });
    expect(result.stopped).toBeUndefined();
    expect(result.cleanup).toBeUndefined();
  } else {
    // The new pod may instead have dropped the mark. A fresh HEAD
    // version alone cannot tell us which of the two happened.
    expect(result).toMatchObject({
      stopped: "unconfirmed",
      failed: [{ url: to, error: reasons.unconfirmed }],
      copied: [],
      cleanup: [to],
      verified: false,
    });
    expect(target.requests.filter((r) => r.method === "PUT")).toHaveLength(1);
    const next = await run(undefined, [from]);
    expect(
      next.plan.report.find((q) => q.resourceUrl === from && q.kind === "finish"),
    ).toMatchObject({ recommended: "skip" });
    expect(next.result).toMatchObject({ copied, verified: true, failed: [] });
    expect(next.result.unshared).toBeUndefined();
    expect(next.result.skipped).toContainEqual({ url: from, reason: reasons.leftOut });
  }
  expect(target.data.get(to)).toEqual({
    type: "application/octet-stream",
    etag: other,
    bytes: new Uint8Array(),
  });
  expect(target.access.has(target.acl(to))).toBe(false);
  expect(
    target.requests.filter(
      (r) => (r.url === to || r.url === target.acl(to)) && ["PUT", "DELETE"].includes(r.method),
    ),
  ).toHaveLength(1);
  for (const name of siblings)
    expect(target.data.get(target.root + name)?.bytes).toEqual(
      source.data.get(source.root + name)?.bytes,
    );
});

it.each([
  "missing",
  "weak",
  "weak with mark",
])("requires a comparable version after creation when the next HEAD is %s", async (version) => {
  const { source, target, to, run } = await move(false);
  target.writeEtags = true;
  source.store(`${source.root}other`, "also");
  target.afterWrite = (url) => {
    if (url !== to) return;
    if (version !== "weak with mark") target.store(to, "", "application/octet-stream");
    const file = target.data.get(to);
    if (file) file.etag = version === "missing" ? "" : 'W/"later"';
  };
  const { result } = await run();
  expect(result.cleanup).toEqual([to]);
  expect(result.verified).toBe(false);
  expect(target.data.get(to)?.bytes).toHaveLength(0);
  expect(target.access.has(target.acl(to))).toBe(false);
  expect(
    target.requests.filter((r) => r.url === to && ["PUT", "DELETE"].includes(r.method)),
  ).toHaveLength(1);
  if (version === "weak with mark") {
    expect(result.stopped).toBeUndefined();
    expect(result.copied).toEqual([`${target.root}other`]);
  } else {
    expect(result.stopped).toBe("unconfirmed");
    expect(result.copied).toEqual([]);
    expect(target.data.has(`${target.root}other`)).toBe(false);
  }
});

it("leaves a newer empty file untouched even after the person approved finishing the previous version", async () => {
  const { source, target, from, to, rows, run } = await move(false);
  target.afterWrite = (url) => {
    if (url === to) target.store(to, "", "application/octet-stream");
  };
  expect((await run()).result.stopped).toBe("unconfirmed");
  target.afterWrite = undefined;
  source.store(`${source.root}other`, "also");
  let edit: string | undefined;
  const sides = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: {
      previous: rows,
      async put(row: MoveRow) {
        if (row.sourceUrl === from && row.stage === "locking") {
          target.store(to, "", "application/octet-stream");
          edit = target.data.get(to)?.etag;
        }
      },
    },
  };
  const plan = await planMigration(sides);
  expect(plan.report.find((q) => q.kind === "finish")?.recommended).toBe("skip");
  const result = await executeMigration(
    finalizePlan(plan, resolve(plan, { finish: "per-resource" })),
    sides,
  );
  expect(edit).toBeTruthy();
  expect(result.skipped).toContainEqual({ url: from, reason: reasons.targetChanged });
  expect(result.copied).toEqual([`${target.root}other`]);
  expect(result.cleanup).toBeUndefined();
  expect(target.data.get(to)?.etag).toBe(edit);
  expect(target.access.has(target.acl(to))).toBe(false);
  expect(
    target.requests.filter(
      (r) => (r.url === to || r.url === target.acl(to)) && ["PUT", "DELETE"].includes(r.method),
    ),
  ).toHaveLength(1);
});

it("leaves an unmarked folder alone if a different one appeared before a failed lock", async () => {
  const { target, to, run } = await move(true);
  target.afterWrite = (url) => {
    if (url === to) {
      target.store(to, "", "text/turtle");
      target.denied.set(`PUT ${target.acl(to)}`, 413);
    }
  };
  const { result } = await run();
  expect(result.verified).toBe(false);
  expect(target.data.has(to)).toBe(true);
  expect(target.requests.every((r) => r.method !== "DELETE")).toBe(true);
});

it("does not adopt an independent unmarked folder when the response cannot identify the creation", async () => {
  const { target, to, run } = await move(true);
  target.afterWrite = (url) => {
    if (url === to) target.store(to, "", "text/turtle");
  };
  const { result } = await run();
  expect(target.data.has(to)).toBe(true);
  expect(target.access.has(target.acl(to))).toBe(false);
  expect(await target.permissions(to)).toEqual(new Set());
  expect(result.verified).toBe(false);
  expect(target.requests.every((request) => request.method !== "DELETE")).toBe(true);
});

it.each([
  "file",
  "folder",
  "no metadata",
  "versioned",
] as const)("stops at the first unidentified empty item when the new pod drops the mark (%s)", async (kind) => {
  const { source, target } = await pods("acp", "wac");
  const folder = kind === "folder" ? "photos/" : "";
  if (folder) source.store(source.root + folder, "", "text/turtle");
  for (const name of ["a", "b", "c"]) source.store(source.root + folder + name, name, "image/png");
  target.writeEtags = kind === "versioned";
  const side = target.side();
  const http = side.http;
  side.http = {
    ...http,
    put: (url, body, init) =>
      http.put(url, body, { ...init, contentType: init.contentType.split(";")[0] as string }),
    head: async (url, init) => {
      const head = await http.head(url, init);
      if (kind === "no metadata" && url !== target.root) {
        head.headers.delete("content-type");
        head.headers.delete("content-length");
      }
      return head;
    },
  };
  const options = { source: source.side(), target: side, leaving: true };
  const plan = await planMigration(options);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  if (kind === "versioned") {
    expect(result.copied).toHaveLength(3);
    expect(result.verified).toBe(true);
    expect(result.cleanup).toBeUndefined();
    return;
  }
  const first = target.root + (folder || "a");
  expect(result.copied).toEqual([]);
  expect(result.verified).toBe(false);
  expect(result.cleanup).toEqual([first]);
  expect(result.stopped).toBe("unconfirmed");
  expect(result.failed).toEqual([{ url: first, error: reasons.unconfirmed }]);
  expect(result.skipped.filter(({ url }) => !url.endsWith("/"))).toEqual(
    (folder ? ["a", "b", "c"] : ["b", "c"]).map((name) => ({
      url: source.root + folder + name,
      reason: reasons.unfinished,
    })),
  );
  expect(
    target.requests.filter((r) => ["PUT", "DELETE"].includes(r.method)).map((r) => r.url),
  ).toEqual([first]);
  expect(target.data.get(first)?.bytes).toHaveLength(0);
  expect(target.access.has(target.acl(first))).toBe(false);
});

it.each([
  "created",
  "updated",
  "elsewhere",
])("checks the live folder creation when the server generates its listing (%s)", async (response) => {
  const { source, target, to } = await move(true);
  const side = target.side();
  const http = side.http;
  side.http = {
    ...http,
    head: async (url, init) => {
      const answer = await http.head(url, init);
      if (url === to) {
        answer.headers.set("content-type", "text/turtle");
        answer.headers.delete("content-length");
      }
      return answer;
    },
    put: async (url, body, init) => {
      const stored = await http.put(url, body, init);
      if (url !== to) return stored;
      expect(stored.status).toBe(201);
      expect(init.ifNoneMatch).toBe("*");
      return new Response(null, {
        status: response === "updated" ? 205 : 201,
        headers: { location: response === "elsewhere" ? target.root : to },
      });
    },
  };
  const options = { source: source.side(), target: side, leaving: true };
  const plan = await planMigration(options);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(result.verified).toBe(response === "created");
  expect(await target.permissions(to)).toEqual(new Set(response === "created" ? ["read"] : []));
  expect(target.requests.some((r) => r.method === "DELETE")).toBe(false);
});

it("does not open a filled file without a content version", async () => {
  const { target, from, to, rows, run } = await move(false);
  target.afterWrite = (url) => {
    if (url !== to || !target.data.get(to)?.bytes.length) return;
    target.responses.set(
      `GET ${to}`,
      () => new Response("shared", { headers: { "content-type": "text/plain" } }),
    );
    target.responses.set(
      `HEAD ${to}`,
      () =>
        new Response(null, {
          headers: { link: `<${target.acl(to)}>; rel="acl"`, "content-type": "text/plain" },
        }),
    );
  };
  const { result } = await run();
  expect(rows.get(from)?.etag).toBeUndefined();
  expect(result.verified).toBe(false);
  expect(await target.permissions(to)).toEqual(new Set());
});

it.each([
  "replaced",
  "removed",
])("cannot claim a grant that was %s before confirming the write", async (change) => {
  const { target, to, rows, from, run } = await move(false);
  const replacement = await acl(target, to, policy(grant()));
  target.afterWrite = (url) => {
    if (url !== target.acl(to) || !target.data.get(to)?.bytes.length) return;
    if (change === "replaced") target.setAcl(to, replacement);
    else target.access.delete(url);
  };
  const { result } = await run();
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.error).toContain("changed after write");
  expect(rows.get(from)?.stage).toBe("sharing");
});
