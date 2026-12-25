// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { executeMigration, finalizePlan, planMigration } from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { pods, resolve } from "./helpers.js";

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
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  source.responses.set(`GET ${source.root}one`, () => {
    target.store(path, "concurrent edit");
    return new Response("replace");
  });
  const result = await executeMigration(
    finalizePlan(plan, resolve(plan, { "target-exists": "overwrite" })),
    options,
  );
  expect(result.copied).toEqual([`${target.root}two`]);
  expect(result.skipped).toContainEqual({
    url: `${source.root}one`,
    reason: reasons.targetChanged,
  });
  expect(new TextDecoder().decode(target.data.get(path)?.bytes)).toBe("concurrent edit");
});
