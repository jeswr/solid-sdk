// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { executeMigration, finalizePlan, planMigration } from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { acl, grant, pods, policy, resolve } from "./helpers.js";

it.each([
  true,
  false,
])("checks an earlier match with no destination ETag at execution (present at review %s)", async (tagAtReview) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "same");
  target.store(to, "same");
  source.store(`${source.root}b`, "other");
  const sides = { source: source.side(), target: target.side() };
  const http = sides.target.http;
  let showTag = tagAtReview;
  sides.target.http = {
    ...http,
    head: async (url, init) => {
      const response = await http.head(url, init);
      if (url === to && !showTag) response.headers.delete("etag");
      return response;
    },
  };
  const plan = await planMigration(sides);
  expect(plan.resources.find((r) => r.sourceUrl === from)?.already).toBe(true);
  const executable = finalizePlan(plan, resolve(plan));
  showTag = false;
  const before = target.requests.length;
  const result = await executeMigration(executable, sides);
  expect(result).toMatchObject({ verified: true, copied: [`${target.root}b`], failed: [] });
  expect(result.skipped).toContainEqual({
    url: from,
    reason: tagAtReview ? reasons.targetChanged : reasons.already,
  });
  const after = target.requests.slice(before).filter((r) => r.url === to);
  expect(after.every((r) => r.method === "HEAD" || r.method === "GET")).toBe(true);
  expect(after.filter((r) => r.method === "GET")).toHaveLength(tagAtReview ? 0 : 1);
});

it.each([
  true,
  false,
])("does not even change the rules of a competing file before locking (ETags %s)", async (tags) => {
  const { source, target } = await pods("acp", "wac");
  target.writeEtags = tags;
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "old");
  source.store(`${source.root}z`, "other");
  target.afterWrite = (url) => {
    if (url === to) target.store(to, "competing version");
  };
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(new TextDecoder().decode(target.data.get(to)?.bytes)).toBe("competing version");
  expect(target.access.has(target.acl(to))).toBe(false);
  expect(result.skipped).toContainEqual({ url: from, reason: reasons.targetChanged });
  expect(result.copied).toEqual([`${target.root}z`]);
});

it("does not count an excluded earlier match as a checked copy", async () => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "same");
  target.store(to, "same");
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  expect(plan.resources.find((item) => item.sourceUrl === from)?.already).toBe(true);
  const reviewed = finalizePlan(plan, resolve(plan), [from]);
  target.store(to, "my own version");
  const before = target.requests.length;
  const result = await executeMigration(reviewed, options);
  expect(result.skipped.filter(({ url }) => url === from)).toEqual([
    { url: from, reason: reasons.leftOut },
  ]);
  expect(result.log.some(({ message }) => message === "No copies to check")).toBe(true);
  expect(target.requests.slice(before).some((r) => r.url === to && r.method !== "HEAD")).toBe(
    false,
  );
  expect(result.stillPrivate).toBeUndefined();
});

it.each([
  "pending",
  "matched",
  "removed",
])("leaves an earlier copy alone if it changes after review (%s)", async (kind) => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "same");
  source.store(`${source.root}z`, "also");
  source.setAcl(from, await acl(source, from, policy(grant())));
  target.store(to, "same");
  target.setAcl(to, await acl(target, to));
  const options = {
    source: source.side(),
    target: target.side(),
    unshared: kind === "pending" ? [to] : [],
  };
  const plan = await planMigration(options);
  expect(plan.resources.find((item) => item.sourceUrl === from)?.already).toBe(true);
  const reviewed = finalizePlan(plan, resolve(plan));
  if (kind === "removed") target.data.delete(to);
  else target.store(to, "my new version");
  const previous = target.data.get(to),
    rules = target.access.get(target.acl(to));
  const result = await executeMigration(reviewed, options);
  expect(result.copied).toEqual([`${target.root}z`]);
  expect(result.skipped.filter(({ url }) => url === from)).toEqual([
    { url: from, reason: reasons.targetChanged },
  ]);
  expect(result).toMatchObject({ verified: true, failed: [] });
  expect(result.stillPrivate).toBeUndefined();
  expect(target.data.get(to)).toBe(previous);
  expect(target.access.get(target.acl(to))).toBe(rules);
});

it("removes only its own empty placeholder if the new pod rejects the contents", async () => {
  const { source, target } = await pods("acp", "wac");
  const from = `${source.root}a`,
    to = `${target.root}a`;
  source.store(from, "rejected");
  source.store(`${source.root}z`, "ok");
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  let tag: string | undefined;
  target.afterWrite = (url) => {
    if (url === target.acl(to)) {
      tag = target.data.get(to)?.etag;
      target.denied.set(`PUT ${to}`, 415);
    }
  };
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(result).toMatchObject({ verified: true, failed: [], copied: [`${target.root}z`] });
  expect(result.skipped).toContainEqual({ url: from, reason: reasons.rejected });
  expect(tag).toBeTruthy();
  expect(target.data.has(to)).toBe(false);
  expect(target.requests.find((r) => r.method === "DELETE")?.headers.get("if-match")).toBe(tag);
});

it("leaves out each bad file with a reason and copies the others, including later files", async () => {
  const { source, target } = await pods("acp", "wac");
  const from = source.root;
  const to = target.root;
  source.store(`${from}a`, "first");
  source.store(`${from}bad.ttl`, "broken Turtle", "text/turtle");
  for (const name of ["gone", "closed", "edited", "refused", "taken", "z"])
    source.store(from + name, "old");
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  source.data.delete(`${from}gone`);
  source.denied.set(`GET ${from}closed`, 403);
  source.store(`${from}edited`, "new");
  target.denied.set(`PUT ${to}refused`, 415);
  target.store(`${to}taken`, "mine");
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(result.failed).toEqual([]);
  expect(result.copied.sort()).toEqual([`${to}a`, `${to}z`]);
  expect(result.verified).toBe(true);
  const left = result.skipped.filter(({ url }) => url !== from);
  expect(left).toHaveLength(6);
  for (const [file, reason] of Object.entries({
    "bad.ttl": reasons.invalid,
    gone: reasons.missing,
    closed: reasons.refused,
    edited: reasons.changed,
    refused: reasons.rejected,
    taken: reasons.targetChanged,
  })) {
    expect(reason).toBeTruthy();
    expect(left).toContainEqual({ url: from + file, reason });
    if (file !== "refused")
      expect(
        target.requests.some(({ method, url }) => method === "PUT" && url.startsWith(to + file)),
      ).toBe(false);
  }
  expect([...target.data.keys()].sort()).toEqual([to, `${to}a`, `${to}taken`, `${to}z`]);
  expect(new TextDecoder().decode(target.data.get(`${to}taken`)?.bytes)).toBe("mine");
  expect(source.requests.every(({ method }) => method === "GET" || method === "HEAD")).toBe(true);
});

it("reports individual refused and missing files during listing without losing the folder", async () => {
  const { source, target } = await pods();
  for (const [file, status] of [
    ["gone", 410],
    ["closed", 403],
  ] as const) {
    source.store(source.root + file, "");
    source.denied.set(`HEAD ${source.root}${file}`, status);
  }
  source.store(`${source.root}other`, "ok");
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  expect(plan.resources.map(({ sourceUrl }) => sourceUrl)).toEqual([
    source.root,
    `${source.root}other`,
  ]);
  expect(
    plan.report
      .filter((i) => i.kind === "resource-unreadable")
      .map((i) => i.resourceUrl)
      .sort(),
  ).toEqual([`${source.root}closed`, `${source.root}gone`]);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(result.copied).toEqual([`${target.root}other`]);
  expect(result.skipped).toEqual(
    expect.arrayContaining([
      { url: `${source.root}gone`, reason: reasons.missing },
      { url: `${source.root}closed`, reason: reasons.refused },
    ]),
  );
});

it("keeps a concurrent destination edit that wins the If-Match race", async () => {
  const { source, target } = await pods();
  source.store(`${source.root}one`, "replace");
  source.store(`${source.root}two`, "ok");
  const path = `${target.root}one`;
  target.store(path, "before");
  const reviewed = target.data.get(path)?.etag;
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  source.responses.set(`GET ${source.root}one`, () => {
    target.store(path, "concurrent edit");
    // Keep the reviewed type unchanged so the conditional PUT actually races the edit.
    return new Response("replace", { headers: { "content-type": "text/plain" } });
  });
  const result = await executeMigration(
    finalizePlan(plan, resolve(plan, { "target-exists": "overwrite" })),
    options,
  );
  expect(result.copied).toEqual([`${target.root}two`]);
  expect(
    target.requests.find((r) => r.url === path && r.method === "PUT")?.headers.get("if-match"),
  ).toBe(reviewed);
  expect(result.skipped).toContainEqual({
    url: `${source.root}one`,
    reason: reasons.targetChanged,
  });
  expect(new TextDecoder().decode(target.data.get(path)?.bytes)).toBe("concurrent edit");
});
