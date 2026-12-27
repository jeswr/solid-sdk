// AUTHORED-BY GPT-6.3 Astra
import { DataFactory, Store } from "n3";
import { expect, it } from "vitest";
import {
  createPodHttp,
  executeMigration,
  finalizePlan,
  planMigration,
} from "../../src/engine/index.js";
import { serialize } from "../../src/engine/rdf.js";
import { acl, grant, pods, policy, resolve, stranger } from "./helpers.js";
import { RdfNode } from "./rdf-node.js";

async function example() {
  const { source, target } = await pods("wac", "acp");
  const list = `${source.root}groups`;
  const members = new Store();
  const groups = [`${list}#editors`, `${list}#readers`];
  for (const [i, group] of groups.entries())
    new RdfNode(group, members, DataFactory).add(
      "http://www.w3.org/2006/vcard/ns#hasMember",
      i ? stranger : source.owner,
    );
  const graph = await serialize(members);
  for (const [i, group] of [...groups, groups[0] as string].entries()) {
    const file = source.root + i;
    source.store(file, "notes");
    source.setAcl(file, await acl(source, file, policy(grant([[{ kind: "group", group }]]))));
  }
  let reply: number | "offline" = 200;
  const requests: string[] = [];
  const publicHttp = createPodHttp({
    root: source.root,
    fetch: async (input, init) => {
      requests.push(String(input));
      expect(init?.credentials).toBe("omit");
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
      if (reply === "offline") throw new TypeError("Failed to fetch");
      if (reply !== 200) return new Response(null, { status: reply });
      return new Response(graph, { headers: { "content-type": "text/turtle" } });
    },
  });
  const sides = { source: { ...source.side(), publicHttp }, target: target.side() };
  return {
    source,
    target,
    list,
    requests,
    sides,
    respond: (status: typeof reply) => {
      reply = status;
    },
  };
}

it.each([
  401, 403,
])("only asks once about a private group list (%i), even across fragments", async (status) => {
  const { source, target, sides, list, requests, respond } = await example();
  respond(status);
  const plan = await planMigration(sides);
  const questions = plan.report.filter((item) => item.kind === "group-unsupported");
  expect(questions).toHaveLength(3);
  for (const question of questions)
    expect(question.options.map((o) => o.id)).toEqual(["skip", "abort"]);
  expect(requests).toEqual([list]);
  expect(source.requests.some((r) => r.url === list)).toBe(false);
  expect(target.requests.every((r) => ["GET", "HEAD"].includes(r.method))).toBe(true);
  respond(200);
  const again = await planMigration(sides);
  expect(requests).toEqual([list, list]);
  const groups = again.report.filter((item) => item.kind === "group-unsupported");
  expect(groups).toHaveLength(3);
  for (const item of groups) {
    expect(item.options.some((o) => o.id === "expand")).toBe(true);
    expect(item.group?.members).toEqual([
      item.resourceUrl.endsWith("/1") ? stranger : source.owner,
    ]);
  }
});

it.each([
  ["offline", "network"],
  [429, "busy"],
  [503, "busy"],
] as const)("pauses after bounded retries when group lookup fails (%s)", async (status, reason) => {
  const { target, sides, list, requests, respond } = await example();
  respond(status);
  await expect(planMigration(sides)).rejects.toMatchObject({ reason });
  expect(requests).toEqual([list, list, list]);
  expect(target.requests.every((r) => ["GET", "HEAD"].includes(r.method))).toBe(true);
});

it("isolates a single broken group document without treating it as an outage", async () => {
  const { source, target, sides, list, requests, respond } = await example();
  source.store(`${source.root}unrelated`, "healthy");
  respond(500);
  const plan = await planMigration(sides);
  expect(requests).toEqual([list, list, list]);
  for (const item of plan.report.filter((i) => i.kind === "group-unsupported"))
    expect(item.options.map((o) => o.id)).toEqual(["skip", "abort"]);
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
  expect(result.paused).toBeUndefined();
  expect(result.copied).toContain(`${target.root}unrelated`);
  for (const i of [0, 1, 2])
    expect(await target.permissions(target.root + i, { agent: stranger })).toEqual(new Set());
});

it("pauses when a public transport reports a gateway timeout directly", async () => {
  const { sides } = await example();
  sides.source.publicHttp = {
    ...sides.source.publicHttp,
    get: async () => new Response(null, { status: 504 }),
  };
  await expect(planMigration(sides)).rejects.toMatchObject({ reason: "busy" });
});

it.each([
  401,
  "offline",
] as const)("rechecks public access before writing and distinguishes a private list from a lost connection (%s)", async (status) => {
  const { target, sides, respond } = await example();
  const plan = await planMigration(sides);
  const executable = finalizePlan(plan, resolve(plan, { "group-unsupported": "expand" }));
  respond(status);
  const result = await executeMigration(executable, sides);
  expect(result.verified).toBe(false);
  expect(target.requests.every((r) => ["GET", "HEAD"].includes(r.method))).toBe(true);
  if (status === "offline") expect(result.paused).toBe("network");
  else {
    expect(result.paused).toBeUndefined();
    expect(result.failed[0]?.error).toMatch(/group.*public.*401/i);
  }
});
