// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { executeMigration, finalizePlan, planMigration } from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { FakePod } from "./fake-pod.js";
import { acl, grant, pods, policy, resolve } from "./helpers.js";

it.each([
  "file",
  "folder/",
])("keeps the entire %s private when only part of its sharing can be stated", async (name) => {
  const { source, target } = await pods("acp", "wac");
  const from = source.root + name,
    to = target.root + name;
  const friend = { kind: "agent" as const, webId: "https://people.example/reader" };
  const except = { kind: "agent" as const, webId: "https://people.example/except" };
  const partial = policy(grant([[friend]]), grant(undefined, { except: [except] }));
  source.store(from, name.endsWith("/") ? "" : "private");
  source.setAcl(from, await acl(source, from, partial));
  const opts = { source: source.side(), target: target.side() };
  const plan = await planMigration(opts);
  expect(plan.report.some((i) => i.kind === "exclusion-unsupported")).toBe(true);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(result.failed).toEqual([]);
  expect(target.data.has(to)).toBe(true);
  for (const agent of [friend.webId, except.webId, source.owner])
    expect(await target.permissions(to, { agent })).toEqual(new Set());
  expect(result.stillPrivate).toContain(to);
  expect(result.log.some((line) => line.level === "warn" && line.message.includes(to))).toBe(true);
});

it("reports only private copies, including when the source rules could not be read", async () => {
  const { source, target } = await pods("wac", "wac");
  source.store(`${source.root}x`, "x");
  source.denied.set(`GET ${source.acl(`${source.root}x`)}`, 403);
  const opts = { source: source.side(), target: target.side() };
  const plan = await planMigration(opts);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), opts);
  expect(result.stillPrivate).toEqual([`${target.root}x`]);
});

it("refuses overlapping pod roots even when a server decodes unreserved URL characters", async () => {
  const { source } = await pods();
  const target = new FakePod("https://shared.example/%61lice/", "wac");
  await target.initialize(await acl(target, target.root));
  await expect(planMigration({ source: source.side(), target: target.side() })).rejects.toThrow(
    "disjoint",
  );
  expect(source.requests).toEqual([]);
  expect(target.requests).toEqual([]);
});

it("does not share changed bytes on a sharing-only resume, even under an unchanged tag", async () => {
  const { source, target } = await pods("wac", "wac");
  const from = `${source.root}shared`;
  const to = `${target.root}shared`;
  source.store(from, "good");
  source.setAcl(from, await acl(source, from, policy(grant())));
  target.store(to, "good");
  target.setAcl(to, await acl(target, to));
  const options = { source: source.side(), target: target.side(), unshared: [to] };
  const plan = await planMigration(options);
  target.data.get(to)?.bytes.set(new TextEncoder().encode("evil"));
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(result.verified).toBe(false);
  expect(result.failed).toEqual([{ url: to, error: "Content verification failed" }]);
  expect(await target.permissions(to)).toEqual(new Set());
});

it("never calls existing files private after someone opened them during review", async () => {
  const { source, target } = await pods("wac", "wac");
  const from = `${source.root}same`,
    to = `${target.root}same`;
  source.store(from, "same");
  source.setAcl(from, await acl(source, from, policy(grant())));
  target.store(to, "same");
  target.setAcl(to, await acl(target, to));
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  target.setAcl(to, await acl(target, to, policy(grant())));
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(result.stillPrivate).toBeUndefined();
  expect(target.requests.every(({ method }) => method === "HEAD" || method === "GET")).toBe(true);
});

it("distinguishes identical bytes in a different media type", async () => {
  const { source, target } = await pods();
  source.store(`${source.root}a`, "hello", "text/plain");
  target.store(`${target.root}a`, "hello", "text/html");
  const plan = await planMigration({ source: source.side(), target: target.side() });
  expect(plan.resources[1]?.already).toBeUndefined();
  expect(plan.resources[1]?.besideUrl).toBe(`${target.root}a-from-old-pod`);
});

it("rechecks the destination rules before replacing a file, even when its content did not change", async () => {
  const { source, target } = await pods("wac", "wac");
  const from = `${source.root}file`,
    to = `${target.root}file`;
  source.store(from, "secret");
  target.store(to, "old");
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  const open = await acl(target, to, policy(grant()));
  source.responses.set(`GET ${from}`, () => {
    target.setAcl(to, open);
    return new Response("secret");
  });
  const result = await executeMigration(
    finalizePlan(plan, resolve(plan, { "target-exists": "overwrite" })),
    options,
  );
  expect(result.verified).toBe(false);
  expect(new TextDecoder().decode(target.data.get(to)?.bytes)).toBe("old");
});

it.each([
  "unrelated",
  "rule removed",
  "source closed",
] as const)("rechecks member sharing just before opening the folder (%s)", async (change) => {
  const { source, target } = await pods("wac", "wac");
  const from = `${source.root}folder/`,
    to = `${target.root}folder/`;
  source.store(from, "", "text/turtle");
  source.setAcl(from, await acl(source, from, policy(grant(undefined, { appliesTo: "both" }))));
  source.store(`${from}data`, "private");
  source.setAcl(`${from}data`, await acl(source, `${from}data`));
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  const closed = await acl(source, from, policy(grant()));
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
    ...options,
    onProgress: (p) => {
      if (p.phase !== "grant" || p.current !== `${to}data`) return;
      if (change === "unrelated") target.store(`${to}new`, "mine");
      if (change === "rule removed") target.access.delete(target.acl(`${to}data`));
      if (change === "source closed") source.setAcl(from, closed);
    },
  });
  expect(await target.permissions(`${to}data`)).toEqual(new Set());
  expect(await target.permissions(`${to}new`)).toEqual(new Set());
  if (result.verified) expect(result.stillPrivate).toContain(to);
});

it("skips a previously public file deleted after review without blocking its sibling", async () => {
  const { source, target } = await pods("wac", "wac");
  const path = `${source.root}deleted`;
  source.store(path, "file");
  source.setAcl(path, await acl(source, path, policy(grant())));
  source.store(`${source.root}ok`, "ok");
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  source.data.delete(path);
  source.access.delete(source.acl(path));
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(result.copied).toEqual([`${target.root}ok`]);
  expect(result.skipped).toContainEqual({ url: path, reason: reasons.missing });
});
