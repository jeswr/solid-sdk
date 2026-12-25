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
