// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { AclResource, Authorization } from "@solid/object";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { bob, memoryAccess, owner, required, root } from "../../test/roles-helpers.js";
import { ACL, serialize } from "../rdf.js";
import { applyGrant } from "../requests-solid/acl.js";
import {
  addGrant,
  isRoleError,
  type RemoveCopiedGrantsCursor,
  readGrants,
  readScopedGrants,
  removeCopiedGrants,
  removeGrant,
  setGrants,
  setScopedGrants,
} from "./index.js";
import { MATERIALIZED_FROM, properties, pruneCopiedPrincipal } from "./rdf.js";

const folder = `${root}notes/`;
const file = `${folder}a.ttl`;
const sub = `${folder}sub/`;
const nested = `${sub}x.ttl`;
const carol = "https://carol.example/#me";
const dave = "https://dave.example/#me";
const family = `${root}groups/family#it`;
const bobRef = { type: "webid", id: bob } as const;

function acl(rules: string): string {
  return `@prefix acl: <http://www.w3.org/ns/auth/acl#>.\n${rules}`;
}
function rule(name: string, agents: string[], modes: string, members = true, target = "./") {
  return `<#${name}> a acl:Authorization; ${agents.map((a) => `acl:agent <${a}>`).join("; ")}; acl:accessTo <${target}>; ${members ? `acl:default <${target}>; ` : ""}acl:mode ${modes}.\n`;
}
const ownerRule = rule("owner", [owner], "acl:Read, acl:Write, acl:Control");
function listing(...members: string[]) {
  return `<> <http://www.w3.org/ns/ldp#contains> ${members.map((m) => `<${m}>`).join(", ")}.`;
}

/** A folder sharing Read with Bob (folder and members), and its listing. */
function setup(folderAcl = acl(ownerRule + rule("bob", [bob], "acl:Read"))) {
  const mem = memoryAccess("wac");
  mem.attach(folder, folderAcl);
  mem.put(folder, listing("a.ttl", "sub/"));
  mem.advertise(file);
  mem.advertise(sub);
  mem.put(sub, listing("x.ttl"));
  mem.advertise(nested);
  const options = { ...mem.options, webId: owner };
  return { mem, options };
}
/** Share a place with Carol, which makes the roles layer copy the inherited rules into it. */
async function shareWithCarol(
  options: ReturnType<typeof setup>["options"],
  url: string,
  id = carol,
) {
  const kind = url.endsWith("/") ? ("folder" as const) : ("resource" as const);
  const result = await addGrant(
    [url],
    { agent: { type: "webid", id }, role: "viewer", inherited: false, source: "" },
    { ...options, kind },
  );
  expect(result.failed).toEqual([]);
}
async function agentsOn(mem: ReturnType<typeof setup>["mem"], url: string) {
  const dataset = await parseRdf(required(mem.docs.get(`${url}.acl`)).body, "text/turtle", {
    baseIRI: `${url}.acl`,
  });
  return [...new AclResource(dataset, DataFactory).authorizations]
    .flatMap((auth) => [...properties(auth, dataset).iris(`${ACL}agent`)])
    .sort();
}

describe("removeCopiedGrants", () => {
  it("provides the two versions of each saved change for checking and undo", async () => {
    const { mem, options } = setup();
    const source = `${file}.acl`;
    // Use named rules so every term can be compared exactly across independent reads.
    const dataset = new Store();
    for (const [name, agent] of [
      ["owner", owner],
      ["copy", bob],
      ["direct", carol],
    ] as const) {
      const term = DataFactory.namedNode(`${source}#${name}`);
      const rule = new Authorization(term, dataset, DataFactory);
      rule.type.add(`${ACL}Authorization`);
      rule.accessTo = file;
      rule.agent.add(agent);
      rule.mode.add(`${ACL}Read`);
      if (agent === owner) rule.mode.add(`${ACL}Control`);
      if (agent === bob) properties(term, dataset).add(MATERIALIZED_FROM, `${folder}.acl`);
    }
    mem.attach(file, await serialize(dataset));
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    const previous = await parseRdf(required(mem.docs.get(source)).body, "text/turtle", {
      baseIRI: source,
    });
    const checked: string[] = [];
    const result = await removeCopiedGrants(folder, bobRef, {
      ...options,
      checkSaved: async (change) => {
        expect(change.source).toBe(source);
        expect([...change.before]).toEqual([...previous]);
        expect(change.body).toBe(required(mem.docs.get(source)).body);
        expect(await agentsOn(mem, file)).toEqual([owner, carol].sort());
        checked.push(change.resource);
      },
    });
    expect(result.failed).toEqual([]);
    expect(result.removed).toEqual([file]);
    expect(checked).toEqual([file]);
  });

  it("reports an unconfirmed change as failed and gives no receipt for an unsuccessful save", async () => {
    const { options } = setup();
    await shareWithCarol(options, file);
    await shareWithCarol(options, sub);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    const checkSaved = vi.fn(async () => {
      throw new Error("Could not confirm");
    });
    const result = await removeCopiedGrants(folder, bobRef, {
      ...options,
      fetch: (input, init) =>
        String(input) === `${sub}.acl` && init?.method === "PUT"
          ? Promise.resolve(new Response(null, { status: 403 }))
          : options.fetch(input, init),
      checkSaved,
    });
    expect(result.removed).toEqual([]);
    expect(result.failed.map((entry) => entry.url).sort()).toEqual([file, sub].sort());
    expect(checkSaved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ resource: file }));
  });

  it("takes a revoked folder grant's copies off files and nested folders, keeping everyone else", async () => {
    const { mem, options } = setup();
    for (const url of [file, sub]) await shareWithCarol(options, url);
    // Carol already reads the nested file through the sub-folder, so share it with Dave.
    await shareWithCarol(options, nested, dave);
    expect(await agentsOn(mem, file)).toEqual([bob, owner, carol].sort());
    expect(await agentsOn(mem, nested)).toEqual([bob, owner, carol, dave].sort());
    // The bug: removing Bob at the folder leaves his copied Read on every child.
    const folderOptions = { ...options, kind: "folder" as const };
    expect((await removeGrant([folder], bobRef, folderOptions)).failed).toEqual([]);
    const before = await readGrants(file, options);
    expect(before.grants.some((g) => g.agent.type === "webid" && g.agent.id === bob)).toBe(true);

    const result = await removeCopiedGrants(folder, bobRef, {
      ...options,
      signal: new AbortController().signal,
    });
    expect(result).toEqual({
      model: "wac",
      removed: [file, sub, nested],
      remaining: [],
      failed: [],
      incomplete: false,
      unchecked: [],
      status: "done",
    });
    for (const url of [file, sub]) expect(await agentsOn(mem, url)).toEqual([owner, carol].sort());
    expect(await agentsOn(mem, nested)).toEqual([owner, carol, dave].sort());
    for (const write of mem.writes().slice(-3))
      expect(new Headers(write.init.headers).get("if-match")).toMatch(/^"\d+"$/);
    // A replay finds nothing left to remove and writes nothing.
    const writes = mem.writes().length;
    expect((await removeCopiedGrants(folder, bobRef, options)).removed).toEqual([]);
    expect(mem.writes()).toHaveLength(writes);
  });

  it("keeps copies while the folder still grants the agent, and reports them", async () => {
    const { mem, options } = setup();
    await shareWithCarol(options, file);
    const writes = mem.writes().length;
    const result = await removeCopiedGrants(folder, bobRef, { ...options, root: undefined });
    expect(result.removed).toEqual([]);
    expect(result.remaining).toEqual([folder, file]);
    expect(mem.writes()).toHaveLength(writes);
  });

  it("reports a folder that grants the agent only on itself", async () => {
    const { options } = setup(acl(ownerRule + rule("bob", [bob], "acl:Read", false)));
    expect((await removeCopiedGrants(folder, bobRef, options)).remaining).toEqual([folder]);
  });

  it("leaves rules held directly, copies from outside the folder, and other principals on a copy", async () => {
    const { mem, options } = setup(acl(ownerRule));
    const outside = `${root}.acl`;
    mem.put(
      `${file}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "a.ttl")}` +
          `<#shared> a acl:Authorization; acl:agent <${bob}>, <${dave}>; acl:accessTo <a.ttl>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${folder}.acl>.\n` +
          `<#outside> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <a.ttl>; acl:mode acl:Write; <${MATERIALIZED_FROM}> <${outside}>.\n`,
      ),
    );
    mem.put(
      `${sub}.acl`,
      acl(
        `${ownerRule}${rule("direct", [bob], "acl:Read")}<#noagent> a acl:Authorization; acl:accessTo <./>; <${MATERIALIZED_FROM}> <${folder}.acl>.\n`,
      ),
    );
    // Sub-folder's own direct grant keeps its children's copies of it.
    mem.put(
      `${nested}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "x.ttl")}` +
          `<#copy> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <x.ttl>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${sub}.acl>.\n`,
      ),
    );
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result.removed).toEqual([file]);
    expect(result.remaining).toEqual([file, sub, nested]);
    expect(result.failed).toEqual([]);
    expect(await agentsOn(mem, file)).toEqual([bob, owner, dave].sort());
    expect(await agentsOn(mem, nested)).toEqual([bob, owner].sort());
  });

  it("walks a folder that inherits, and skips access documents in listings", async () => {
    const mem = memoryAccess("wac");
    mem.attach(root, acl(ownerRule));
    mem.advertise(folder);
    mem.put(folder, listing("a.ttl", "a.ttl.acl"));
    mem.advertise(file);
    mem.put(
      `${file}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "a.ttl")}` +
          `<#copy> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <a.ttl>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${root}.acl>.\n`,
      ),
    );
    const checkSaved = vi.fn();
    const result = await removeCopiedGrants(folder, bobRef, {
      ...mem.options,
      webId: owner,
      checkSaved,
    });
    expect(checkSaved).not.toHaveBeenCalled();
    expect(result).toMatchObject({ removed: [], remaining: [file], incomplete: false });
    expect(mem.calls.some((c) => c.url === `${file}.acl.acl`)).toBe(false);
  });

  it("does not walk an ACP folder, which never copies rules", async () => {
    const mem = memoryAccess("acp");
    mem.attach(
      folder,
      `@prefix acp: <http://www.w3.org/ns/solid/acp#>. <> acp:resource <./>; acp:accessControl [ acp:apply [ acp:allow <http://www.w3.org/ns/auth/acl#Read>; acp:allOf [ acp:agent <${owner}> ] ] ].`,
    );
    const result = await removeCopiedGrants(folder, bobRef, { ...mem.options, webId: owner });
    expect(result).toEqual({
      model: "acp",
      removed: [],
      remaining: [],
      failed: [],
      incomplete: false,
      unchecked: [],
      status: "done",
    });
    expect(mem.calls.some((c) => c.url === folder && c.init.method !== "HEAD")).toBe(false);
  });

  it("refuses a non-folder, the caller's own WebID, and a URL outside the root", async () => {
    const { options } = setup();
    for (const [url, agent, code] of [
      [file, bobRef, "unsupported"],
      [folder, { type: "webid", id: owner }, "owner-lockout"],
      [folder, { type: "authenticated" }, "unsupported"],
      ["https://elsewhere.example/notes/", bobRef, "scope"],
    ] as const) {
      const error = await removeCopiedGrants(url, agent, options).catch((e: unknown) => e);
      expect(isRoleError(error) && error.code).toBe(code);
    }
  });

  it.each([
    ["a group", { type: "group", id: family }, `acl:agentGroup <${family}>`],
    ["the public", { type: "public" }, "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>"],
  ] as const)("takes off copies of the folder's access for %s, keeping direct grants", async (_, agent, who) => {
    const { mem, options } = setup(
      acl(
        `${ownerRule}<#them> a acl:Authorization; ${who}; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.`,
      ),
    );
    await shareWithCarol(options, file);
    // Given on this item directly, so it is not a copy.
    await shareWithCarol(options, nested);
    await setGrants(
      [nested],
      [
        ...(await readGrants(nested, options)).grants.filter((g) => g.agent.type === "webid"),
        { agent, role: "editor", inherited: false, source: "" },
      ],
      options,
    );
    const holds = async (url: string) =>
      (await readGrants(url, options)).grants.some((g) => g.agent.type === agent.type);
    expect(
      (await removeGrant([folder], agent, { ...options, kind: "folder" as const })).failed,
    ).toEqual([]);
    expect(await holds(file)).toBe(true);
    const first = await removeCopiedGrants(folder, agent, { ...options, maxResources: 1 });
    expect(first).toMatchObject({ removed: [file], status: "more" });
    expect(first.next?.agentType).toBe(agent.type);
    // The cursor belongs to this agent only.
    const other = await removeCopiedGrants(folder, bobRef, {
      ...options,
      resumeFrom: required(first.next),
    }).catch((e: unknown) => e);
    expect(isRoleError(other) && other.code).toBe("unsupported");
    const rest = await removeCopiedGrants(folder, agent, {
      ...options,
      resumeFrom: required(first.next),
    });
    expect(rest).toMatchObject({ removed: [], remaining: [nested], status: "done" });
    expect(await holds(file)).toBe(false);
    expect(await holds(nested)).toBe(true);
    expect(await agentsOn(mem, file)).toEqual([owner, carol].sort());
  });

  it("keeps a group's copy where the caller does not hold Control in their own name", async () => {
    const { mem, options } = setup(acl(ownerRule));
    const copy = (scope: string) =>
      acl(
        `<#g> a acl:Authorization; acl:agentGroup <${family}>; ${scope}; acl:mode acl:Read, acl:Write, acl:Control; <${MATERIALIZED_FROM}> <${folder}.acl>.`,
      );
    mem.attach(file, copy("acl:accessTo <./a.ttl>"));
    mem.attach(sub, copy("acl:accessTo <./>; acl:default <./>"));
    const result = await removeCopiedGrants(folder, { type: "group", id: family }, options);
    expect(result).toMatchObject({ removed: [], status: "partial" });
    expect(result.failed.map(({ url, error }) => [url, isRoleError(error) && error.code])).toEqual([
      [file, "owner-lockout"],
      [sub, "owner-lockout"],
    ]);
  });

  it("reports unreadable listings and places, and keeps walking", async () => {
    const { mem, options } = setup();
    await shareWithCarol(options, file);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    mem.intercept((url, init) => {
      if (url === sub && init.method === "HEAD") return new Response(null, { status: 500 });
      if (url === sub && init.method !== "HEAD") return new Response(null, { status: 403 });
      return undefined;
    });
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result.removed).toEqual([file]);
    expect(result.failed.map((f) => f.url)).toEqual([sub, sub]);
    expect(result.incomplete).toBe(true);
  });

  it("marks a listing with unusable members, or an empty body, as incomplete", async () => {
    const { mem, options } = setup();
    mem.put(folder, listing("a.ttl", "https://elsewhere.example/x"));
    expect((await removeCopiedGrants(folder, bobRef, options)).incomplete).toBe(true);
    mem.intercept((url, init) =>
      url === folder && init.method !== "HEAD"
        ? new Response(null, { status: 200, headers: { "content-type": "text/turtle" } })
        : undefined,
    );
    const controller = new AbortController();
    expect(
      await removeCopiedGrants(folder, bobRef, { ...options, signal: controller.signal }),
    ).toMatchObject({ incomplete: true, removed: [] });
  });

  it("loads each place once and skips listed members that are not direct children", async () => {
    const { mem, options } = setup();
    mem.put(folder, listing("a.ttl", "a.ttl", "sub/x.ttl", "sub/"));
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result.incomplete).toBe(true);
    const heads = mem.calls.filter((c) => c.url === nested && c.init.method === "HEAD");
    // Once as sub/'s member (its own read only), never as a deeper entry of the folder's listing.
    expect(heads).toHaveLength(1);
    expect(mem.calls.filter((c) => c.url === file && c.init.method === "HEAD")).toHaveLength(1);
  });

  it("keeps a copy of a copy while a nearer source still grants it", async () => {
    const { mem, options } = setup();
    await shareWithCarol(options, sub);
    await shareWithCarol(options, nested, dave);
    // Bob is then made an editor on sub/ directly, and the folder approval is revoked.
    const folderOptions = { ...options, kind: "folder" as const };
    await addGrant(
      [sub],
      { agent: bobRef, role: "editor", inherited: false, source: "" },
      folderOptions,
    );
    await removeGrant([folder], bobRef, folderOptions);
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result.removed).toEqual([]);
    expect(result.remaining).toEqual([sub, nested]);
    expect(await agentsOn(mem, nested)).toContain(bob);
  });

  it("narrows a copy to what its sources still give after the agent's role was lowered", async () => {
    const { mem, options } = setup(acl(ownerRule + rule("bob", [bob], "acl:Read, acl:Write")));
    await shareWithCarol(options, sub);
    await shareWithCarol(options, nested, dave);
    const folderOptions = { ...options, kind: "folder" as const };
    // Bob's role on sub/ is lowered to viewer, then the folder approval is revoked.
    await removeGrant([sub], bobRef, folderOptions);
    await addGrant(
      [sub],
      { agent: bobRef, role: "viewer", inherited: false, source: "" },
      folderOptions,
    );
    await removeGrant([folder], bobRef, folderOptions);
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ removed: [nested], remaining: [sub, nested], failed: [] });
    const nestedGrants = await readGrants(nested, options);
    expect(
      nestedGrants.grants.filter((g) => g.agent.type === "webid" && g.agent.id === bob),
    ).toEqual([expect.objectContaining({ role: "viewer", inherited: false })]);
    expect(await agentsOn(mem, nested)).toEqual([bob, owner, carol, dave].sort());
  });

  it.each([
    ["the leaf is shared after deeper/", false],
    ["the leaf is shared before deeper/", true],
  ])("judges a copy by what the place inherits now, when %s", async (_, leafFirst) => {
    const { mem, options } = setup(acl(ownerRule + rule("bob", [bob], "acl:Read, acl:Write")));
    const deeper = `${sub}deeper/`;
    const leaf = `${deeper}y.ttl`;
    mem.put(sub, listing("x.ttl", "deeper/"));
    mem.advertise(deeper);
    mem.put(deeper, listing("y.ttl"));
    mem.advertise(leaf);
    await shareWithCarol(options, sub);
    if (leafFirst) await shareWithCarol(options, leaf, "https://eve.example/#me");
    await shareWithCarol(options, deeper, dave);
    if (!leafFirst) await shareWithCarol(options, leaf, "https://eve.example/#me");
    const folderOptions = { ...options, kind: "folder" as const };
    for (const [url, role] of [
      [sub, "editor"],
      [deeper, "viewer"],
    ] as const) {
      await removeGrant([url], bobRef, folderOptions);
      await addGrant([url], { agent: bobRef, role, inherited: false, source: "" }, folderOptions);
    }
    await removeGrant([folder], bobRef, folderOptions);
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ failed: [], incomplete: false });
    expect(result.removed).toContain(leaf);
    const leafGrants = await readGrants(leaf, options);
    expect(leafGrants.grants.filter((g) => g.agent.type === "webid" && g.agent.id === bob)).toEqual(
      [expect.objectContaining({ role: "viewer" })],
    );
  });

  it("keeps a copy older than a nearer folder ACL that still grants the agent", async () => {
    const { mem, options } = setup(acl(ownerRule + rule("bob", [bob], "acl:Read, acl:Write")));
    mem.put(sub, listing("x.ttl"));
    await shareWithCarol(options, nested, dave);
    // sub/ gets its own ACL after x.ttl's copy was made, and gives Bob editor directly.
    const folderOptions = { ...options, kind: "folder" as const };
    await shareWithCarol(options, sub);
    await removeGrant([sub], bobRef, folderOptions);
    await addGrant(
      [sub],
      { agent: bobRef, role: "editor", inherited: false, source: "" },
      folderOptions,
    );
    await removeGrant([folder], bobRef, folderOptions);
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ removed: [], failed: [], incomplete: false });
    expect(result.remaining).toEqual([sub, nested]);
    const nestedGrants = await readGrants(nested, options);
    expect(
      nestedGrants.grants.filter((g) => g.agent.type === "webid" && g.agent.id === bob),
    ).toEqual([expect.objectContaining({ role: "editor" })]);
  });

  it("keeps copies made below a folder whose own access could not be read", async () => {
    const { mem, options } = setup(acl(ownerRule));
    const deeper = `${sub}deeper/`;
    const leaf = `${deeper}y.ttl`;
    mem.put(sub, listing("deeper/"));
    mem.advertise(deeper);
    mem.put(deeper, listing("y.ttl"));
    mem.advertise(leaf);
    mem.put(
      `${leaf}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "y.ttl")}` +
          `<#copy> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <y.ttl>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${deeper}.acl>.\n`,
      ),
    );
    mem.intercept((url, init) =>
      url === sub && init.method === "HEAD" ? new Response(null, { status: 500 }) : undefined,
    );
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result.removed).toEqual([]);
    expect(result.remaining).toEqual([leaf]);
    expect(result.failed.map((f) => f.url)).toEqual([sub]);
  });

  it("keeps a copy from the folder itself below a folder whose own access could not be read", async () => {
    const mem = memoryAccess("wac");
    mem.attach(folder, acl(ownerRule));
    mem.put(folder, listing("sub/"));
    mem.advertise(sub);
    mem.put(sub, listing("x.ttl"));
    mem.advertise(nested);
    mem.put(
      `${nested}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "x.ttl")}` +
          `<#copy> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <x.ttl>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${folder}.acl>.\n`,
      ),
    );
    // sub/ may have an ACL of its own that still grants Bob, so its places cannot be judged.
    mem.intercept((url, init) =>
      url === sub && init.method === "HEAD" ? new Response(null, { status: 500 }) : undefined,
    );
    const result = await removeCopiedGrants(folder, bobRef, { ...mem.options, webId: owner });
    expect(result.removed).toEqual([]);
    expect(result.remaining).toEqual([nested]);
    expect(result.failed.map((f) => f.url)).toEqual([sub]);
  });

  it("reads the folder's own members when the listing describes another container first", async () => {
    const { mem, options } = setup();
    await shareWithCarol(options, file);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    mem.put(
      folder,
      `<${root}other/> <http://www.w3.org/ns/ldp#contains> <${folder}b.ttl>.\n${listing("a.ttl")}`,
    );
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ removed: [file], incomplete: false });
  });

  it("treats copies from a folder ACL that is gone as stale once nothing reaches the agent", async () => {
    const { mem, options } = setup();
    await shareWithCarol(options, sub);
    await shareWithCarol(options, nested, dave);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    // sub/ is reset to inherit: its ACL (the copies' source) is deleted.
    mem.docs.delete(`${sub}.acl`);
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ removed: [nested], remaining: [], failed: [] });
    expect(await agentsOn(mem, nested)).toEqual([owner, carol, dave].sort());
  });

  it("keeps copies from a deleted folder ACL while the folder above still grants the agent", async () => {
    const { mem, options } = setup();
    await shareWithCarol(options, sub);
    await shareWithCarol(options, nested, dave);
    mem.docs.delete(`${sub}.acl`);
    const result = await removeCopiedGrants(folder, bobRef, { ...options, root: undefined });
    expect(result).toMatchObject({ removed: [], remaining: [folder, nested] });
  });

  it("is not confused by another person's conditional rule, including for copies of copies", async () => {
    const { mem, options } = setup(acl(ownerRule));
    const app = (target: string) =>
      `<#app> a acl:Authorization; acl:agent <${dave}>; acl:origin <https://app.example>; acl:accessTo <${target}>; acl:mode acl:Read.\n`;
    mem.put(
      `${sub}.acl`,
      acl(
        `${ownerRule}${app("./")}` +
          `<#copy> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${folder}.acl>.\n`,
      ),
    );
    mem.put(
      `${nested}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "x.ttl")}${app("x.ttl")}` +
          `<#copy> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <x.ttl>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${folder}.acl>, <${sub}.acl>.\n`,
      ),
    );
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ failed: [], remaining: [], removed: [sub, nested] });
    expect(await agentsOn(mem, nested)).toEqual([owner, dave].sort());
  });

  it("never clears a place where the agent's own rule is conditional", async () => {
    const { mem, options } = setup(acl(ownerRule));
    mem.put(
      `${sub}.acl`,
      acl(
        `${ownerRule}<#app> a acl:Authorization; acl:agent <${bob}>; acl:origin <https://app.example>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read.\n` +
          `<#copy> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${folder}.acl>.\n`,
      ),
    );
    mem.put(
      `${nested}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "x.ttl")}` +
          `<#copy> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <x.ttl>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${sub}.acl>.\n`,
      ),
    );
    const result = await removeCopiedGrants(folder, bobRef, options);
    // sst-2zug: the copy is saved, and the place is then reported once, as remaining (its
    // conditional rule may still let Bob in), never also as failed.
    expect(result.removed).toEqual([sub]);
    expect(result.failed).toEqual([]);
    // sub/'s answer is unknown, so the copy made from it is kept and reported too.
    expect(result.remaining).toEqual([sub, nested]);
    expect(result.status).toBe("done");
    expect(await agentsOn(mem, nested)).toContain(bob);
  });

  it("stops at the resource and depth limits", async () => {
    const { options } = setup();
    expect(
      (await removeCopiedGrants(folder, bobRef, { ...options, maxResources: 1 })).incomplete,
    ).toBe(true);
    const shallow = await removeCopiedGrants(folder, bobRef, { ...options, maxDepth: 0 });
    expect(shallow.incomplete).toBe(true);
  });

  it("stops when aborted", async () => {
    const { options } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(
      removeCopiedGrants(folder, bobRef, { ...options, signal: controller.signal }),
    ).rejects.toThrow();
  });

  it("refuses a change raced by another writer, a missing ETag, a failed save, and a mixed model", async () => {
    const { mem, options } = setup();
    await shareWithCarol(options, file);
    await shareWithCarol(options, sub);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    let reads = 0;
    mem.intercept((url, init) => {
      if (url === `${file}.acl` && init.method === undefined && ++reads === 2) {
        const doc = required(mem.docs.get(url));
        return new Response(doc.body, {
          headers: { "content-type": "text/turtle", etag: '"race"' },
        });
      }
      if (url === `${sub}.acl` && init.method === "PUT") return new Response(null, { status: 500 });
      return undefined;
    });
    const raced = await removeCopiedGrants(folder, bobRef, options);
    expect(raced.removed).toEqual([]);
    expect(raced.failed.map((f) => [f.url, isRoleError(f.error) && f.error.code])).toEqual([
      [file, "conflict"],
      [sub, "invalid-response"],
    ]);
    // The failed folder's copy source is unknown, so its children are not changed either.
    mem.intercept(() => undefined);
    required(mem.docs.get(`${file}.acl`)).etag = null;
    mem.put(
      `${sub}.acl`,
      `@prefix acp: <http://www.w3.org/ns/solid/acp#>. <> acp:resource <./>; acp:accessControl [ acp:apply [ acp:allow <http://www.w3.org/ns/auth/acl#Read>; acp:allOf [ acp:agent <${owner}> ] ] ].`,
    );
    const refused = await removeCopiedGrants(folder, bobRef, options);
    expect(refused.failed.map((f) => [f.url, isRoleError(f.error) && f.error.code])).toEqual([
      [file, "precondition-required"],
      [sub, "unsupported"],
      // Its place inherits from the ACP document below a WAC folder: mixed models, refused.
      [nested, "invalid-response"],
    ]);
  });
});

describe("removeCopiedGrants with separate folder and contents access", () => {
  /** Bob's WAC rules on `url` as [accessTo targets, default targets, modes], inert rules left out. */
  async function bobRules(mem: ReturnType<typeof setup>["mem"], url: string) {
    const dataset = await parseRdf(required(mem.docs.get(`${url}.acl`)).body, "text/turtle", {
      baseIRI: `${url}.acl`,
    });
    return [...new AclResource(dataset, DataFactory).authorizations]
      .filter((auth) => auth.agent.has(bob))
      .map((auth) => {
        const node = properties(auth, dataset);
        return [node.iris(`${ACL}accessTo`), node.iris(`${ACL}default`), [...auth.mode].sort()];
      })
      .filter(([accessTo, defaults]) => accessTo.length + defaults.length)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  /** Give Bob `folderRole` on the folder itself and `contentsRole` on its contents. */
  async function splitBob(
    options: ReturnType<typeof setup>["options"],
    folderRole: "viewer" | "editor" | null,
    contentsRole: "viewer" | "editor" | null,
  ) {
    const scopedOptions = { ...options, kind: "folder" as const };
    const expected = await readScopedGrants(folder, scopedOptions);
    const others = (grants: typeof expected.folder) =>
      grants.filter((g) => !(g.agent.type === "webid" && g.agent.id === bob));
    const bobAs = (role: "viewer" | "editor" | null) =>
      role ? [{ agent: bobRef, role, inherited: false, source: "" }] : [];
    const result = await setScopedGrants(
      folder,
      {
        folder: [...others(expected.folder), ...bobAs(folderRole)],
        contents: [...others(expected.contents), ...bobAs(contentsRole)],
      },
      { ...scopedOptions, expected },
    );
    expect(result.failed).toEqual([]);
  }
  const R = `${ACL}Read`;
  const W = `${ACL}Write`;

  it("removes copies once Bob keeps access to the folder itself only", async () => {
    const { mem, options } = setup(acl(ownerRule + rule("bob", [bob], "acl:Read, acl:Write")));
    for (const url of [file, sub]) await shareWithCarol(options, url);
    await splitBob(options, "editor", null);
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toEqual({
      model: "wac",
      removed: [file, sub],
      remaining: [folder],
      failed: [],
      incomplete: false,
      unchecked: [],
      status: "done",
    });
    for (const url of [file, sub]) expect(await bobRules(mem, url)).toEqual([]);
    // Nested inherits from sub/, which no longer names Bob.
    expect(
      (await readGrants(nested, options)).grants.some((g) => "id" in g.agent && g.agent.id === bob),
    ).toBe(false);
  });

  it("narrows copies to the contents access when it is lower than the folder's own", async () => {
    const { mem, options } = setup(acl(ownerRule + rule("bob", [bob], "acl:Read, acl:Write")));
    for (const url of [file, sub]) await shareWithCarol(options, url);
    await splitBob(options, "editor", "viewer");
    expect(await bobRules(mem, folder)).toEqual([
      [[folder], [], [`${ACL}Append`, R, W].sort()],
      [[], [folder], [R]],
    ]);
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({
      removed: [file, sub],
      remaining: [folder, file, sub],
      failed: [],
    });
    expect(await bobRules(mem, file)).toEqual([[[file], [], [R]]]);
    expect(await bobRules(mem, sub)).toEqual([[[sub], [sub], [R]]]);
  });

  it("keeps copies the contents access still covers when Bob has none on the folder itself", async () => {
    const { mem, options } = setup();
    for (const url of [file, sub]) await shareWithCarol(options, url);
    await splitBob(options, null, "viewer");
    expect(await bobRules(mem, folder)).toEqual([[[], [folder], [R]]]);
    const writes = mem.writes().length;
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ removed: [], remaining: [folder, file, sub], failed: [] });
    expect(mem.writes()).toHaveLength(writes);
  });

  it.each([
    ["grants Read on its contents", rule("bob", [bob], "acl:Read"), [R]],
    ["grants nothing", "", null],
  ] as const)("keeps a resource-only or default-only copy's scope when the folder %s", async (_, bobRule, kept) => {
    const { mem, options } = setup(acl(ownerRule + bobRule));
    const from = `<${MATERIALIZED_FROM}> <${folder}.acl>`;
    mem.put(
      `${sub}.acl`,
      acl(
        `${ownerRule}<#r> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <./>; acl:mode acl:Read, acl:Write; ${from}.\n` +
          `<#d> a acl:Authorization; acl:agent <${bob}>; acl:default <./>; acl:mode acl:Read, acl:Write; ${from}.\n`,
      ),
    );
    mem.put(
      `${nested}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "x.ttl")}` +
          `<#c> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <x.ttl>; acl:mode acl:Read, acl:Write; <${MATERIALIZED_FROM}> <${sub}.acl>.\n`,
      ),
    );
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ removed: [sub, nested], failed: [], incomplete: false });
    expect(await bobRules(mem, sub)).toEqual(
      kept
        ? [
            [[sub], [], kept],
            [[], [sub], kept],
          ]
        : [],
    );
    // The nested copy is judged by sub/'s contents access after its own copies were pruned.
    expect(await bobRules(mem, nested)).toEqual(kept ? [[[nested], [], kept]] : []);
  });

  it("judges a nested copy by sub/'s contents access, not its resource-only access", async () => {
    const { mem, options } = setup(acl(ownerRule));
    // sub/ gives Bob editor on itself only; the nested copy from sub/ is stale.
    mem.put(`${sub}.acl`, acl(ownerRule + rule("bob", [bob], "acl:Read, acl:Write", false)));
    mem.put(
      `${nested}.acl`,
      acl(
        `${rule("owner", [owner], "acl:Read, acl:Write, acl:Control", false, "x.ttl")}` +
          `<#c> a acl:Authorization; acl:agent <${bob}>; acl:accessTo <x.ttl>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${sub}.acl>.\n`,
      ),
    );
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ removed: [nested], remaining: [sub], failed: [] });
    expect(await bobRules(mem, nested)).toEqual([]);
    expect(await bobRules(mem, sub)).toEqual([[[sub], [], [R, W].sort()]]);
  });
  it("leaves copied rules that do not apply to the resource alone", async () => {
    const body = acl(
      `<#other> a acl:Authorization; acl:accessTo <${nested}>; acl:agent <${bob}>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${folder}.acl>.
<#unscoped> a acl:Authorization; acl:agent <${bob}>; acl:mode acl:Read; <${MATERIALIZED_FROM}> <${folder}.acl>.`,
    );
    const dataset = new Store([
      ...(await parseRdf(body, "text/turtle", { baseIRI: `${file}.acl` })),
    ]);
    const size = dataset.size;
    expect(pruneCopiedPrincipal(dataset, file, bobRef, new Set([`${folder}.acl`]), new Set())).toBe(
      false,
    );
    expect(dataset.size).toBe(size);
  });
});

// sst-2zug: a walk that stops on a limit can be resumed, and its final state says honestly
// whether everything was reached.
describe("removeCopiedGrants for named places", () => {
  async function leftBehind() {
    const { mem, options } = setup();
    for (const url of [file, sub]) await shareWithCarol(options, url);
    await shareWithCarol(options, nested, dave);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" as const });
    return { mem, options };
  }

  it("changes only the named place, without opening folders that are not on the way", async () => {
    const { mem, options } = await leftBehind();
    const asked: string[] = [];
    const result = await removeCopiedGrants(folder, bobRef, {
      ...options,
      fetch: (input, init) => {
        asked.push(String(input));
        return options.fetch(input, init);
      },
      places: [file],
    });
    expect(result).toMatchObject({ removed: [file], remaining: [], failed: [], status: "done" });
    expect(await agentsOn(mem, file)).toEqual([owner, carol].sort());
    expect(await agentsOn(mem, sub)).toContain(bob);
    expect(asked.some((url) => url.startsWith(sub))).toBe(false);
  });

  it("clears a named folder and what is named inside it in one call", async () => {
    const { mem, options } = await leftBehind();
    const result = await removeCopiedGrants(folder, bobRef, { ...options, places: [nested, sub] });
    expect(result.removed).toEqual([sub, nested]);
    expect(await agentsOn(mem, file)).toContain(bob);
  });

  it("leaves a folder on the way alone, and a copy that folder still covers", async () => {
    const { mem, options } = await leftBehind();
    const writes = mem.writes().length;
    const result = await removeCopiedGrants(folder, bobRef, { ...options, places: [nested] });
    expect(result).toMatchObject({ removed: [], remaining: [nested], status: "done" });
    expect(mem.writes()).toHaveLength(writes);
  });

  it("reports nothing about a folder that still gives the access itself", async () => {
    const { options } = setup();
    expect(
      await removeCopiedGrants(folder, bobRef, { ...options, places: [`${folder}gone.ttl`] }),
    ).toMatchObject({ removed: [], remaining: [], failed: [], status: "done" });
  });
});

describe("removeCopiedGrants resumable walk", () => {
  async function shared() {
    const { mem, options } = setup();
    for (const url of [file, sub]) await shareWithCarol(options, url);
    await shareWithCarol(options, nested, dave);
    expect((await removeGrant([folder], bobRef, { ...options, kind: "folder" })).failed).toEqual(
      [],
    );
    return { mem, options };
  }
  /** Run to the end, one call per limit, through a JSON round trip of each cursor. */
  async function walk(options: Parameters<typeof removeCopiedGrants>[2]) {
    const calls = [];
    let next: RemoveCopiedGrantsCursor | undefined;
    do {
      const result = await removeCopiedGrants(folder, bobRef, {
        ...options,
        ...(next ? { resumeFrom: JSON.parse(JSON.stringify(next)) } : {}),
      });
      calls.push(result);
      next = result.next;
      expect(result.status).toBe(next ? "more" : "done");
      expect(result.incomplete).toBe(next !== undefined);
    } while (next && calls.length < 10);
    return calls;
  }

  it("goes on after the resource limit until every place is reached", async () => {
    const { mem, options } = await shared();
    const calls = await walk({ ...options, maxResources: 1 });
    expect(calls.map((call) => call.removed)).toEqual([[file], [sub], [nested]]);
    expect(calls[0]?.next).toEqual({
      folder,
      agent: bob,
      pending: [{ url: folder, depth: 0, reaches: [], after: file }],
      sources: [`${folder}.acl`],
    });
    expect(calls.flatMap((call) => call.remaining)).toEqual([]);
    for (const url of [file, sub]) expect(await agentsOn(mem, url)).toEqual([owner, carol].sort());
    expect(await agentsOn(mem, nested)).toEqual([owner, carol, dave].sort());
  });

  it("goes on below the depth limit, counting depth from where each call starts", async () => {
    const { options } = await shared();
    const calls = await walk({ ...options, maxDepth: 0 });
    expect(calls.map((call) => call.removed)).toEqual([[file, sub], [nested]]);
    expect(calls[0]?.next?.pending).toEqual([{ url: sub, depth: 1, reaches: [] }]);
  });

  it("carries a folder whose access is unknown, keeping the copies below it", async () => {
    const { mem, options } = await shared();
    mem.intercept((url, init) =>
      url === sub && init.method === "HEAD" ? new Response(null, { status: 500 }) : undefined,
    );
    const first = await removeCopiedGrants(folder, bobRef, { ...options, maxResources: 2 });
    expect(first.next?.pending).toEqual([{ url: sub, depth: 1, reaches: null }]);
    expect(first.status).toBe("more");
    mem.intercept(() => undefined);
    const second = await removeCopiedGrants(folder, bobRef, {
      ...options,
      resumeFrom: first.next,
    });
    // The first call failed `sub`: the cursor carries that, so the walk ends partial (r4 M4).
    expect(first.next?.partial).toBe(true);
    expect(second).toMatchObject({ removed: [], remaining: [nested], status: "partial" });
  });

  it("reports folders it could not list in full as unchecked, and the walk as partial", async () => {
    const { mem, options } = setup();
    mem.put(folder, listing("a.ttl", "https://elsewhere.example/x"));
    expect(await removeCopiedGrants(folder, bobRef, options)).toMatchObject({
      unchecked: [folder],
      incomplete: true,
      status: "partial",
    });
    mem.put(folder, listing("a.ttl", "sub/"));
    mem.intercept((url, init) =>
      url === sub && init.method !== "HEAD" ? new Response(null, { status: 403 }) : undefined,
    );
    const result = await removeCopiedGrants(folder, bobRef, options);
    expect(result).toMatchObject({ unchecked: [sub], incomplete: true, status: "partial" });
    expect(result.failed.map((failure) => failure.url)).toEqual([sub]);
  });

  it("a failed place makes the finished walk partial", async () => {
    const { mem, options } = await shared();
    mem.intercept((url, init) =>
      url === `${file}.acl` && init.method === "PUT"
        ? new Response(null, { status: 500 })
        : undefined,
    );
    expect(await removeCopiedGrants(folder, bobRef, options)).toMatchObject({
      failed: [{ url: file }],
      unchecked: [],
      incomplete: false,
      status: "partial",
    });
  });

  it("refuses a cursor for another walk, or a malformed one, before any request", async () => {
    const { mem, options } = await shared();
    const first = await removeCopiedGrants(folder, bobRef, { ...options, maxResources: 1 });
    const next = first.next as RemoveCopiedGrantsCursor;
    const [entry] = next.pending;
    const bad: unknown[] = [
      { ...next, folder: sub },
      { ...next, agent: carol },
      { ...next, pending: [] },
      { ...next, pending: "x" },
      { ...next, pending: [{ ...entry, url: `${root}other/` }] },
      { ...next, pending: [{ ...entry, url: file }] },
      { ...next, pending: [{ ...entry, url: `${folder}../x/` }] },
      { ...next, pending: [{ ...entry, depth: -1 }] },
      { ...next, pending: [{ ...entry, depth: 0.5 }] },
      { ...next, pending: [{ ...entry, reaches: ["read", "delete"] }] },
      { ...next, pending: [{ ...entry, reaches: "read" }] },
      { ...next, pending: [{ ...entry, after: `${root}x` }] },
      { ...next, pending: [{ ...entry, after: 1 }] },
      { ...next, sources: [`https://elsewhere.example/.acl`] },
      { ...next, sources: "x" },
      { ...next, partial: false },
      { ...next, partial: "yes" },
      { ...next, pending: [null] },
    ];
    const before = mem.calls.length;
    for (const resumeFrom of bad) {
      const error = await removeCopiedGrants(folder, bobRef, {
        ...options,
        resumeFrom: resumeFrom as RemoveCopiedGrantsCursor,
      }).catch((e: unknown) => e);
      expect(isRoleError(error) && error.code).toBe("unsupported");
    }
    expect(mem.calls.length).toBe(before);
    // A cursor whose entries carry a known answer and no `after` is accepted.
    const accepted = await removeCopiedGrants(folder, bobRef, {
      ...options,
      resumeFrom: { ...next, pending: [{ url: sub, depth: 1, reaches: ["read"] }] },
    });
    expect(accepted.status).toBe("done");
  });

  // r4 review M4: earlier calls' failures stay in the final status.
  it("keeps a resumed walk partial when an earlier call failed", async () => {
    const { mem, options } = await shared();
    mem.intercept((url, init) =>
      url === `${file}.acl` && init.method === "PUT"
        ? new Response(null, { status: 500 })
        : undefined,
    );
    const first = await removeCopiedGrants(folder, bobRef, { ...options, maxResources: 1 });
    expect(first).toMatchObject({ status: "more", failed: [{ url: file }] });
    expect(first.next?.partial).toBe(true);
    mem.intercept(() => undefined);
    let result = first;
    const statuses = [];
    while (result.status === "more") {
      result = await removeCopiedGrants(folder, bobRef, {
        ...options,
        maxResources: 1,
        resumeFrom: JSON.parse(JSON.stringify(result.next)),
      });
      statuses.push(result.status);
      expect(result.failed).toEqual([]);
      if (result.next) expect(result.next.partial).toBe(true);
    }
    expect(statuses.at(-1)).toBe("partial");
  });

  // r4 review L1: limits that would spin or remove the bound are refused before any request.
  it.each([
    { maxResources: 0 },
    { maxResources: -1 },
    { maxResources: Number.NaN },
    { maxResources: 1.5 },
    { maxResources: Number.POSITIVE_INFINITY },
    { maxDepth: -1 },
    { maxDepth: Number.NaN },
    { maxDepth: 0.5 },
  ])("refuses the limits %o before any request", async (limits) => {
    const { mem, options } = setup();
    await expect(removeCopiedGrants(folder, bobRef, { ...options, ...limits })).rejects.toThrow(
      RangeError,
    );
    expect(mem.calls).toEqual([]);
  });

  // r4 review L2: a cursor's source documents must lie inside the folder.
  it("refuses a cursor naming a source document outside the folder, before any write", async () => {
    const { mem, options } = await shared();
    const first = await removeCopiedGrants(folder, bobRef, { ...options, maxResources: 1 });
    const next = first.next as RemoveCopiedGrantsCursor;
    const writes = mem.writes().length;
    const error = await removeCopiedGrants(folder, bobRef, {
      ...options,
      resumeFrom: { ...next, sources: [...next.sources, `${root}elsewhere/.acl`] },
    }).catch((e: unknown) => e);
    expect(isRoleError(error) && error.code).toBe("unsupported");
    expect(mem.writes().length).toBe(writes);
  });

  it("accepts a cursor naming the folder's own access document outside the folder", async () => {
    const { mem, options } = setup();
    const folderAcl = `${root}acls/notes.acl`;
    mem.advertise(folder, folderAcl);
    mem.put(folderAcl, required(mem.docs.get(`${folder}.acl`)).body);
    const first = await removeCopiedGrants(folder, bobRef, { ...options, maxDepth: 0 });
    expect(first.next?.sources).toContain(folderAcl);
    // Places below refuse an access document outside their own scope, so the walk is partial.
    const second = await removeCopiedGrants(folder, bobRef, {
      ...options,
      resumeFrom: JSON.parse(JSON.stringify(first.next)),
    });
    expect(second.status).toBe("partial");
  });
});

describe("access given on a place that already has a copy", () => {
  const give = (
    options: ReturnType<typeof setup>["options"],
    url: string,
    role: "viewer" | "editor" | "manager",
    extra: object = {},
  ) =>
    addGrant(
      [url],
      { agent: bobRef, role, inherited: false, source: "" },
      { ...options, kind: url.endsWith("/") ? "folder" : "resource", ownRule: true, ...extra },
    );
  const roleOn = async (options: ReturnType<typeof setup>["options"], url: string) =>
    (
      await readGrants(url, { ...options, kind: url.endsWith("/") ? "folder" : "resource" })
    ).grants.find(({ agent }) => "id" in agent && agent.id === bob)?.role;

  // The equal-role grant wrote nothing, so the access went with the folder's sharing.
  it("stays when the folder's sharing is removed, and is written once", async () => {
    const { mem, options } = setup();
    for (const url of [file, sub]) {
      await shareWithCarol(options, url);
      expect((await give(options, url, "viewer")).failed).toEqual([]);
      const saved = required(mem.docs.get(`${url}.acl`)).body;
      expect((await give(options, url, "viewer")).failed).toEqual([]);
      expect(required(mem.docs.get(`${url}.acl`)).body).toBe(saved);
    }
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    await removeCopiedGrants(folder, bobRef, options);
    expect(await roleOn(options, file)).toBe("viewer");
    // The folder's members keep it too.
    expect(await roleOn(options, sub)).toBe("viewer");
    expect(await roleOn(options, nested)).toBe("viewer");
  });

  it("is a copy like any other unless the owner gave it on purpose", async () => {
    const { mem, options } = setup();
    await shareWithCarol(options, file);
    const saved = required(mem.docs.get(`${file}.acl`)).body;
    expect((await give(options, file, "viewer", { ownRule: false })).failed).toEqual([]);
    expect(required(mem.docs.get(`${file}.acl`)).body).toBe(saved);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    await removeCopiedGrants(folder, bobRef, options);
    expect(await roleOn(options, file)).toBeUndefined();
  });

  it("stays when the owner approved a request for it", async () => {
    const { options } = setup();
    await shareWithCarol(options, file);
    await applyGrant(file, root, owner, bob, ["read"], options.fetch as typeof fetch);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    await removeCopiedGrants(folder, bobRef, options);
    expect(await roleOn(options, file)).toBe("viewer");
  });

  it("keeps only the role given there when the copy gave more", async () => {
    const { options } = setup(acl(ownerRule + rule("bob", [bob], "acl:Read, acl:Write")));
    await shareWithCarol(options, file);
    expect((await give(options, file, "viewer")).failed).toEqual([]);
    expect(await roleOn(options, file)).toBe("editor");
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    await removeCopiedGrants(folder, bobRef, options);
    expect(await roleOn(options, file)).toBe("viewer");
  });

  it("keeps a manager's access given there", async () => {
    const { options } = setup(
      acl(ownerRule + rule("bob", [bob], "acl:Read, acl:Write, acl:Control")),
    );
    await shareWithCarol(options, file);
    expect((await give(options, file, "manager")).failed).toEqual([]);
    await removeGrant([folder], bobRef, { ...options, kind: "folder" });
    await removeCopiedGrants(folder, bobRef, options);
    expect(await roleOn(options, file)).toBe("manager");
  });
});
