// AUTHORED-BY GPT-6.3 Astra
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import { executeMigration, finalizePlan, planMigration } from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { serialize } from "../../src/engine/rdf.js";
import type { MoveRow } from "../../src/engine/record.js";
import { acl, grant, pods, policy, resolve, stranger } from "./helpers.js";
import { RdfNode } from "./rdf-node.js";

it.each([
  403,
  404,
  410,
  500,
  502,
  "changed",
  "after grant",
  "removed after copy",
  "removed after grant",
  "refused after copy",
  "refused after grant",
] as const)("checks the healthy sibling when a copy cannot be read back (%s)", async (status) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`,
    other = `${target.root}z`;
  for (const url of [from, `${source.root}z`]) {
    source.store(url, "shared");
    source.setAcl(url, await acl(source, url, policy(grant())));
  }
  const rows = new Map<string, MoveRow>();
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
  const plan = await planMigration(sides);
  const afterGrant = String(status).endsWith("after grant");
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...sides,
    onProgress({ phase, current }) {
      if (current !== to || phase !== (afterGrant ? "grant" : "copy")) return;
      if (status === "changed") target.store(to, "edited");
      else if (status === "removed after copy" || status === "removed after grant") {
        target.data.delete(to);
        target.access.delete(target.acl(to));
      } else if (status === "refused after copy" || status === "refused after grant")
        target.denied.set(`HEAD ${to}`, 403);
      else target.denied.set(`GET ${to}`, status === "after grant" ? 500 : status);
    },
  });
  expect(result.verified).toBe(false);
  expect(rows.get(from)?.stage).not.toBe("verified");
  if (!afterGrant) expect(await target.permissions(to)).toEqual(new Set());
  if (String(status).startsWith("removed")) expect(target.data.has(to)).toBe(false);
  if (status === 502) {
    expect(result.paused).toBe("busy");
    expect(result.skipped.some((s) => s.url === from)).toBe(false);
    return;
  }
  expect(result.paused).toBeUndefined();
  expect(result.copied).toEqual([other]);
  expect(result.skipped).toContainEqual({
    url: from,
    reason: expect.stringMatching(/new pod|check this copy/),
  });
  expect(await target.permissions(other)).toEqual(new Set(["read"]));
  expect(rows.get(`${source.root}z`)?.stage).toBe("verified");
});

it.each([
  "strong",
  "weak",
  "strong, type missing from HEAD",
] as const)("rejects a changed media type after upload with an unchanged %s tag", async (tag) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}file`,
    to = `${target.root}file`;
  source.store(from, "shared", "text/plain");
  source.setAcl(from, await acl(source, from, policy(grant())));
  const file = source.data.get(from);
  if (!file) throw new Error("Missing source");
  if (tag === "weak") file.etag = 'W/"same"';
  const sides = { source: source.side(), target: target.side() };
  if (tag === "strong, type missing from HEAD") {
    const { http } = sides.source;
    sides.source.http = {
      ...http,
      async head(url, init) {
        const head = await http.head(url, init);
        if (url === from) head.headers.delete("content-type");
        return head;
      },
    };
  }
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...sides,
    onProgress({ phase }) {
      if (phase === "copy") file.type = "text/html";
    },
  });
  expect(await target.permissions(to)).toEqual(new Set());
  expect(result.verified).toBe(false);
  expect(result.skipped).toContainEqual({ url: from, reason: reasons.changed });
});

it("refuses a narrower source folder grant before creating its children", async () => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}folder/`;
  source.store(from, "", "text/turtle");
  source.store(`${from}file`, "private");
  source.setAcl(from, await acl(source, from, policy(grant())));
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  source.setAcl(from, await acl(source, from));
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.error).toMatch(/widens/);
  expect(target.requests.every((r) => r.method !== "PUT")).toBe(true);
});

it("does not create a folder whose only child was left out in preflight", async () => {
  const { source, target } = await pods("acp", "wac");
  const folder = `${source.root}folder/`,
    file = `${folder}file`;
  source.store(folder, "", "text/turtle");
  source.store(file, "old");
  source.setAcl(file, await acl(source, file, policy(grant())));
  source.store(`${source.root}other`, "new");
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  source.setAcl(file, await acl(source, file));
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.skipped).toContainEqual({ url: file, reason: reasons.ruleChanged });
  expect(result.copied).toEqual([`${target.root}other`]);
  expect(result.folders).toEqual([]);
  expect(target.requests.filter((r) => r.method === "PUT" && r.url.includes("folder"))).toEqual([]);
});

it.each([
  false,
  true,
])("checks HEAD against the upload if GET omits the version (replaced %s)", async (replace) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}file`,
    to = `${target.root}file`;
  source.store(from, "readable");
  source.setAcl(from, await acl(source, from, policy(grant())));
  const sides = { source: source.side(), target: target.side() };
  const get = sides.target.http.get;
  sides.target.http = {
    ...sides.target.http,
    get: async (url, init) => {
      const response = await get(url, init);
      if (url === to) {
        response.headers.delete("etag");
        if (replace) target.store(to, "readable");
      }
      return response;
    },
  };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.verified).toBe(!replace);
  expect(await target.permissions(to)).toEqual(new Set(replace ? [] : ["read"]));
});

it.each([
  401,
  403,
  404,
  410,
  "new plan",
  "tighter rule",
  "while sharing",
  "removed while sharing",
] as const)("isolates a pending file from a healthy sibling after a change at %s", async (change) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  const healthy = `${source.root}z`,
    next = `${target.root}z`;
  source.store(from, "waiting");
  source.setAcl(from, await acl(source, from, policy(grant())));
  const privateRule = await acl(source, from);
  const previous = new Map<string, MoveRow>();
  const sides = {
    source: source.side(),
    target: target.side(),
    leaving: true,
    journal: {
      previous,
      async put(row: MoveRow) {
        previous.set(row.sourceUrl, row);
        if (row.sourceUrl === from && row.stage === "sharing") {
          if (change === "while sharing") source.setAcl(from, privateRule);
          if (change === "removed while sharing") source.data.delete(from);
        }
      },
    },
  };
  if (change !== "new plan") {
    const first = await planMigration(sides);
    const stop = new AbortController();
    const result = await executeMigration(finalizePlan(first, resolve(first)), {
      ...sides,
      signal: stop.signal,
      onProgress({ phase }) {
        if (phase === "copy") stop.abort();
      },
    });
    expect(result.cancelled).toBe(true);
  }
  source.store(healthy, "this can move");
  source.setAcl(healthy, await acl(source, healthy, policy(grant())));
  const plan = await planMigration(sides);
  const selected = finalizePlan(plan, resolve(plan));
  if (change === "new plan" || change === "tighter rule") source.setAcl(from, privateRule);
  const before = target.access.get(target.acl(to));
  const result = await executeMigration(selected, {
    ...sides,
    onProgress({ phase, current }) {
      if (typeof change === "number" && phase === "compare" && current === from)
        source.denied.set(`HEAD ${from}`, change);
    },
  });
  expect(target.access.get(target.acl(to))).toBe(before);
  if (change !== "new plan") expect(await target.permissions(to)).toEqual(new Set());
  else expect(target.data.has(to)).toBe(false);
  if (change === 401) {
    expect(result.paused).toBe("signin");
    expect(result.copied).toEqual([]);
    return;
  }
  expect(result.failed).toEqual([]);
  expect(result.copied).toEqual([next]);
  expect(await target.permissions(next)).toEqual(new Set(["read"]));
  expect(previous.get(healthy)?.stage).toBe("verified");
  expect(previous.get(from)?.stage).not.toBe("verified");
  expect(result.skipped.filter((s) => s.url === from)).toEqual([
    {
      url: from,
      reason:
        change === 403
          ? reasons.refused
          : change === 404 || change === 410 || change === "removed while sharing"
            ? reasons.missing
            : expect.stringMatching(/sharing.*changed/),
    },
  ]);
});

it.each([
  "copy",
  "old rules",
  "new child",
] as const)("checks a change to the %s while saving the sharing receipt before opening anything", async (change) => {
  const { source, target } = await pods("acp", "wac");
  const path = change === "new child" ? "folder/" : "file";
  const from = source.root + path,
    to = target.root + path;
  source.store(from, path.endsWith("/") ? "" : "public");
  source.setAcl(
    from,
    await acl(
      source,
      from,
      policy(grant(undefined, { appliesTo: path.endsWith("/") ? "both" : "resource" })),
    ),
  );
  const privateRules = await acl(source, from);
  const protectedFile = change === "new child" ? `${to}secret` : to;
  let changed = false;
  const leaks: string[] = [];
  target.afterWrite = async (url) => {
    if (changed && (await target.permissions(protectedFile)).has("read")) leaks.push(url);
  };
  const sides = {
    source: source.side(),
    target: target.side(),
    journal: {
      previous: new Map(),
      async put(row: MoveRow) {
        if (row.targetUrl !== to || row.stage !== "sharing") return;
        changed = true;
        if (change === "old rules") source.setAcl(from, privateRules);
        else target.store(protectedFile, "this is private");
      },
    },
  };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(changed).toBe(true);
  expect(leaks).toEqual([]);
  expect(await target.permissions(protectedFile)).toEqual(new Set());
  if (change === "new child") expect(result.stillPrivate).toEqual([to]);
  else expect(result.verified).toBe(false);
});

it("does not claim a disappeared file is still there and private", async () => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "mine");
  source.denied.set(`GET ${source.acl(from)}`, 403);
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...sides,
    onProgress: ({ phase, current }) => {
      if (phase === "verify" && current === to) target.data.delete(to);
    },
  });
  expect(target.data.has(to)).toBe(false);
  expect(result.stillPrivate).toBeUndefined();
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.url).toBe(to);
});

it.each([
  "edited",
  "missing",
  "refused",
  "weak",
  "unversioned",
] as const)("does not verify or grant an earlier match when its source is %s after review", async (what) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}matched`,
    to = `${target.root}matched`;
  source.store(from, "draft");
  source.store(`${source.root}other`, "go ahead");
  target.store(to, "draft");
  source.setAcl(from, await acl(source, from, policy(grant())));
  target.setAcl(to, await acl(target, to));
  const item = source.data.get(from);
  if (!item) throw new Error("Missing source");
  if (what === "weak") item.etag = 'W/"first"';
  if (what === "unversioned") item.etag = "";
  const sides = { source: source.side(), target: target.side(), unshared: [to] };
  const plan = await planMigration(sides);
  expect(plan.resources.find((file) => file.sourceUrl === from)?.already).toBe(true);
  const reviewed = finalizePlan(plan, resolve(plan));
  if (what === "missing") source.data.delete(from);
  else if (what === "refused") source.denied.set(`HEAD ${from}`, 403);
  else if (what === "edited") source.store(from, "new text");
  else item.bytes.set(new TextEncoder().encode("later"));
  const result = await executeMigration(reviewed, sides);
  expect(await target.permissions(to)).toEqual(new Set());
  expect(result.failed).toEqual([]);
  expect(result.copied).toEqual([`${target.root}other`]);
  expect(result.skipped.filter(({ url }) => url === from)).toEqual([
    {
      url: from,
      reason: what === "missing" || what === "refused" ? reasons[what] : reasons.changed,
    },
  ]);
  expect(result.verified).toBe(true);
  expect(
    target.requests.filter(({ method, url }) => method === "PUT" && url === target.acl(to)),
  ).toEqual([]);
});

it.each([
  "edited",
  "missing",
  "refused",
] as const)("leaves a file %s after download but before its content PUT out of the move", async (change) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}draft`,
    to = `${target.root}draft`;
  source.store(from, "old text");
  source.store(`${source.root}other`, "keep moving");
  source.setAcl(from, await acl(source, from, policy(grant())));
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  target.afterWrite = (url) => {
    if (url !== target.acl(to)) return;
    if (change === "edited") source.store(from, "new text");
    if (change === "missing") source.data.delete(from);
    if (change === "refused") source.denied.set(`HEAD ${from}`, 403);
  };
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.copied).toEqual([`${target.root}other`]);
  expect(result.skipped).toContainEqual({
    url: from,
    reason: change === "edited" ? reasons.changed : reasons[change],
  });
  expect(result.failed).toEqual([]);
  expect(result.verified).toBe(true);
  expect(target.data.has(to)).toBe(false);
  expect(target.requests.filter(({ url, method }) => url === to && method === "PUT")).toHaveLength(
    1,
  );
});

it("does not expand a group from the old snapshot after a member has been removed mid-copy", async () => {
  const { source, target } = await pods("wac", "acp");
  const from = `${source.root}file`,
    to = `${target.root}file`;
  const list = `${source.root}group`,
    group = `${list}#friends`;
  const members = new Store();
  new RdfNode(group, members, DataFactory).add(
    "http://www.w3.org/2006/vcard/ns#hasMember",
    stranger,
  );
  source.store(list, await serialize(members), "text/turtle");
  source.setAcl(list, await acl(source, list, policy(grant())));
  source.store(from, "notes");
  source.setAcl(from, await acl(source, from, policy(grant([[{ kind: "group", group }]]))));
  const sides = { source: source.side(), target: target.side(), leaving: true };
  const plan = await planMigration(sides);
  const executable = finalizePlan(plan, resolve(plan, { "group-unsupported": "expand" }));
  const leaked: string[] = [];
  target.afterWrite = async (url) => {
    if (
      target.data.get(to)?.bytes.length &&
      (await target.permissions(to, { agent: stranger })).has("read")
    )
      leaked.push(url);
  };
  const result = await executeMigration(executable, {
    ...sides,
    onProgress: ({ phase, done, total }) => {
      if (phase === "copy" && done === total) source.store(list, "", "text/turtle");
    },
  });
  expect(leaked).toEqual([]);
  expect(await target.permissions(to, { agent: stranger })).toEqual(new Set());
  expect(result.verified).toBe(false);
  expect(result.failed[0]?.error).toContain("Group membership changed");
});

it("does not send file contents when a lock changes while the receipt is saved", async () => {
  const { source, target } = await pods("acp", "wac");
  source.store(`${source.root}note`, "must stay private");
  const to = `${target.root}note`;
  const sides = {
    source: source.side(),
    target: target.side(),
    journal: {
      previous: new Map(),
      async put(row: { targetUrl: string; stage: string }) {
        if (row.targetUrl === to && row.stage === "copying")
          target.setAcl(to, await acl(target, to, policy(grant())));
      },
    },
  };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(target.data.get(to)?.bytes.length).toBe(0);
  expect(result.verified).toBe(false);
  expect(result.copied).toEqual([]);
  expect(await target.permissions(to)).toEqual(new Set(["read"]));
});
