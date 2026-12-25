// AUTHORED-BY Claude Sonnet 5.5
import { parseRdf } from "@jeswr/fetch-rdf";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  fixture,
  manager,
  memoryAccess,
  resource,
  owner as roleOwner,
} from "../../test/roles-helpers.js";
import { checkOwnerOnly } from "../owner-only.js";
import { readWac } from "../systems/wac.js";
import { setGrants } from "./client.js";
import { dropInertAcp, retainWacPrincipals } from "./rdf.js";
import { isSealed } from "./seal.js";

const root = "https://pod.example/";
const folder = `${root}journal/`;
const acl = `${folder}.acl`;
const owner = "https://alice.example/profile#me";
const bob = "https://bob.example/#me";
const carol = "https://carol.example/#me";
const bobRef = { type: "webid", id: bob } as const;
const PIM = "http://www.w3.org/ns/pim/space#Storage";
const PREFIX =
  "@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.\n";

function pod(aclBody: string, model: "wac" | "acp" = "wac", rootAcr?: string) {
  const suffix = model === "wac" ? ".acl" : ".acr";
  const aclUrl = folder + suffix;
  let body = PREFIX + aclBody;
  let etag = 1;
  const writes: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    if (url === root || url === folder) {
      const link = [
        `<${url}${suffix}>; rel="acl"`,
        '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      ];
      if (url === root) link.push(`<${PIM}>; rel="type"`);
      return new Response(method === "HEAD" ? null : "", {
        headers: {
          link: link.join(", "),
          etag: '"c"',
          "content-type": "text/turtle",
          // A WAC server (CSS) always reports the requester's permissions.
          ...(model === "wac" ? { "wac-allow": 'user="read write append control"' } : {}),
        },
      });
    }
    if (url === `${root}${suffix}`) {
      const rootAcl =
        model === "wac"
          ? `${PREFIX}[] a acl:Authorization; acl:accessTo <${root}>; acl:default <${root}>; acl:agent <${owner}>; acl:mode acl:Read, acl:Write, acl:Control.`
          : (rootAcr ?? acr(root, []));
      return new Response(method === "HEAD" ? null : rootAcl, {
        headers: { "content-type": "text/turtle", etag: '"r"' },
      });
    }
    if (url !== aclUrl) return new Response(null, { status: 404 });
    if (method === "PUT") {
      if (new Headers(init.headers).get("if-match") !== `"${etag}"`)
        return new Response(null, { status: 412 });
      body = String(init.body);
      etag++;
      writes.push(body);
      return new Response(null, { status: 204 });
    }
    return new Response(method === "HEAD" ? null : body, {
      headers: { "content-type": "text/turtle", etag: `"${etag}"` },
    });
  }) as unknown as typeof globalThis.fetch;
  const storage = createSolidBackend({
    fetch,
    root,
    features: {
      ...createMemoryStorage({ root }).features,
      accessControl: { state: "available", detail: { model }, evidence: "fixture" },
    },
  });
  return { fetch, storage, writes, body: () => body };
}
const ACP_POLICIES: Record<string, string> = {
  bob: `<#p-bob> acp:allow acl:Read; acp:allOf <#m-bob>. <#m-bob> acp:agent <${bob}>.`,
  publicRead: `<#p-pub> acp:allow acl:Read; acp:allOf <#m-pub>. <#m-pub> acp:agent acp:PublicAgent.`,
  publicAppend: `<#p-app> acp:allow acl:Append; acp:allOf <#m-app>. <#m-app> acp:agent acp:PublicAgent.`,
  authenticated: `<#p-auth> acp:allow acl:Read; acp:allOf <#m-auth>. <#m-auth> acp:agent acp:AuthenticatedAgent.`,
  anyOf: `<#p-any> acp:allow acl:Read; acp:anyOf <#m-a1>, <#m-a2>. <#m-a1> acp:agent <${bob}>. <#m-a2> acp:agent <${carol}>.`,
  allOf: `<#p-all> acp:allow acl:Read; acp:allOf <#m-b1>, <#m-b2>. <#m-b1> acp:agent <${bob}>. <#m-b2> acp:agent <${carol}>.`,
  twoAgents: `<#p-two> acp:allow acl:Read; acp:allOf <#m-two>. <#m-two> acp:agent <${bob}>, <${carol}>.`,
  noMatcher: "<#p-inert> acp:allow acl:Read.",
  emptyMatcher: "<#p-empty> acp:allow acl:Read; acp:allOf <#m-empty>. <#m-empty> a acp:Matcher.",
  anyOfEmpty: `<#p-anyempty> acp:allow acl:Read; acp:anyOf <#m-e1>, <#m-e2>. <#m-e1> acp:agent <${bob}>. <#m-e2> a acp:Matcher.`,
  typed: `<#p-typed> a acp:Policy; acp:allow acl:Read; acp:anyOf <#m-t1>, <#m-t2>. <#m-t1> a acp:Matcher; acp:agent <${bob}>. <#m-t2> a acp:Matcher; acp:agent <${bob}>, <${owner}>.`,
};
const acr = (
  target: string,
  extra: string[],
) => `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
<> a acp:AccessControlResource; acp:resource <${target}>; acp:accessControl <#own>; acp:memberAccessControl <#own>.
<#own> acp:apply <#ownerPolicy>${extra.map((name) => `, <#p-${ACP_POLICY_IDS[name]}>`).join("")}.
<#ownerPolicy> acp:allow acl:Read, acl:Write, acl:Control; acp:allOf <#owner>.
<#owner> acp:agent <${owner}>.
${extra.map((name) => ACP_POLICIES[name]).join(" ")}
`;
const ACP_POLICY_IDS: Record<string, string> = {
  bob: "bob",
  publicRead: "pub",
  publicAppend: "app",
  authenticated: "auth",
  anyOf: "any",
  allOf: "all",
  twoAgents: "two",
  noMatcher: "inert",
  emptyMatcher: "empty",
  anyOfEmpty: "anyempty",
  typed: "typed",
};
const rule = (principal: string, modes: string, extra = "") =>
  `[] a acl:Authorization; acl:accessTo <${folder}>; acl:default <${folder}>; ${principal}; acl:mode ${modes}${extra}.\n`;
const ALL = "acl:Read, acl:Write, acl:Control";
const ownerRule = rule(`acl:agent <${owner}>`, ALL);

async function seal(aclBody: string, kind: "folder" | "resource" = "folder") {
  const p = pod(aclBody);
  const result = await setGrants(
    [folder],
    [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: "" }],
    { fetch: p.fetch, root, kind, webId: owner, ownOnly: true },
  );
  const verdict = await checkOwnerOnly({ storage: p.storage, url: folder, ownerWebId: owner });
  return { ...p, result, verdict };
}
const inert = `[] a acl:Authorization; acl:accessTo <${folder}>; acl:default <${folder}>; acl:mode acl:Read.\n`;
const noScope = `[] a acl:Authorization; acl:agent <${bob}>; acl:mode acl:Read.\n`;
const untyped = `[] acl:accessTo <${folder}>; acl:default <${folder}>; acl:agent <${bob}>; acl:mode acl:Read.\n`;
const pieces: Record<string, string> = {
  "multi-agent rule": rule(`acl:agent <${owner}>, <${bob}>`, ALL),
  "separate per-agent rules": rule(`acl:agent <${bob}>`, "acl:Read, acl:Write"),
  "public Read": rule("acl:agentClass foaf:Agent", "acl:Read"),
  "public Append": rule("acl:agentClass foaf:Agent", "acl:Append"),
  "authenticated agents": rule("acl:agentClass acl:AuthenticatedAgent", "acl:Read"),
  "authenticated Append": rule("acl:agentClass acl:AuthenticatedAgent", "acl:Append"),
  group: rule("acl:agentGroup <https://g.example/g#g>", "acl:Read"),
  "mixed principals in one rule": rule(
    `acl:agent <${carol}>; acl:agentClass foaf:Agent`,
    "acl:Read",
  ),
  "principal-less rule": inert,
  "scope-less rule": noScope,
  "untyped rule": untyped,
  "untyped rule naming the owner": `[] acl:accessTo <${folder}>; acl:default <${folder}>; acl:agent <${owner}>, <${bob}>; acl:mode acl:Read.\n`,
  "untyped rule naming only the owner": `[] acl:accessTo <${folder}>; acl:default <${folder}>; acl:agent <${owner}>; acl:mode acl:Append.\n`,
  "other agent Control": rule(`acl:agent <${carol}>`, "acl:Control"),
};
const owners = {
  "one owner rule": ownerRule,
  "owner rule per mode":
    rule(`acl:agent <${owner}>`, "acl:Read") +
    rule(`acl:agent <${owner}>`, "acl:Write, acl:Control"),
};

describe("ownOnly on WAC produces an owner-only document", () => {
  it.each(Object.entries(pieces))("removes %s (folder and resource)", async (name, extra) => {
    const body = (name === "multi-agent rule" ? "" : ownerRule) + extra;
    for (const kind of ["folder", "resource"] as const) {
      const r = await seal(body, kind);
      expect(r.result.failed, `${name} ${kind}`).toEqual([]);
      expect(r.verdict, `${name} ${kind}`).toEqual({ private: true });
      const text = r.body();
      for (const other of [bob, carol, "foaf/0.1/Agent", "AuthenticatedAgent", "g.example"])
        expect(text).not.toContain(other);
      expect(text).toContain(owner);
      expect(text).toContain("Control");
    }
  });
  it.each(Object.entries(owners))("keeps the owner's own rules: %s", async (_name, ownerBody) => {
    const r = await seal(ownerBody + pieces["public Read"] + pieces["public Append"]);
    expect(r.verdict).toEqual({ private: true });
    const policy = readWac((await r.storage.readRdf(acl)).dataset, folder, acl, "css", true);
    expect(policy.grants.every((g) => g.who.every((c) => c.every((w) => w.kind === "agent")))).toBe(
      true,
    );
    const modes = new Set(policy.grants.flatMap((g) => [...g.modes]));
    expect(modes).toEqual(new Set(["read", "write", "control", "append"]));
  });
  it("seals every combination of shapes to a verified owner-only document", async () => {
    const names = Object.keys(pieces);
    let sealed = 0;
    for (let mask = 0; mask < 2 ** names.length; mask += 17) {
      const chosen = names.filter((_, i) => mask & (1 << i));
      const body = ownerRule + chosen.map((n) => pieces[n]).join("");
      const r = await seal(body);
      expect(r.result.failed, chosen.join(", ")).toEqual([]);
      expect(r.verdict, chosen.join(", ")).toEqual({ private: true });
      sealed++;
    }
    expect(sealed).toBeGreaterThan(200);
  }, 120_000);
  it("writes nothing when the document is already owner-only", async () => {
    const r = await seal(ownerRule);
    expect(r.writes).toEqual([]);
    expect(r.verdict).toEqual({ private: true });
  });
  it("rewrites an owner-only looking document that holds an inert rule", async () => {
    const r = await seal(ownerRule + inert);
    expect(r.writes).toHaveLength(1);
    expect(r.verdict).toEqual({ private: true });
  });
  it("removes a default-only member rule on a resource-kind container", async () => {
    const r = await seal(
      `${ownerRule}[] a acl:Authorization; acl:default <${folder}>; acl:agent <${bob}>; acl:mode acl:Read.\n`,
      "resource",
    );
    expect(r.verdict).toEqual({ private: true });
  });
  it("refuses, unchanged, a folder whose members differ from the folder", async () => {
    const body = `${ownerRule}[] a acl:Authorization; acl:default <${folder}>; acl:agent <${bob}>; acl:mode acl:Read.\n`;
    const p = pod(body);
    const result = await setGrants(
      [folder],
      [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: "" }],
      { fetch: p.fetch, root, kind: "folder", webId: owner, ownOnly: true },
    );
    expect(result.failed[0]?.error).toMatchObject({ code: "partial-scope" });
    expect(p.writes).toEqual([]);
  });
  it("refuses, unchanged, an origin-restricted rule it cannot model", async () => {
    const body = `${ownerRule}${rule(`acl:agent <${bob}>`, "acl:Read", "; acl:origin <https://app.example>")}`;
    const p = pod(body);
    const result = await setGrants(
      [folder],
      [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: "" }],
      { fetch: p.fetch, root, kind: "folder", webId: owner, ownOnly: true },
    );
    expect(result.failed[0]?.error).toMatchObject({ code: "unsupported" });
    expect(p.writes).toEqual([]);
    expect(
      await checkOwnerOnly({ storage: p.storage, url: folder, ownerWebId: owner }),
    ).toMatchObject({ private: false });
  });
  it("does not turn an untyped owner rule into a grant", async () => {
    const r = await seal(ownerRule + pieces["untyped rule naming only the owner"]);
    expect(r.writes).toHaveLength(1);
    expect(r.body()).not.toContain("Append");
  });
  it("removes untyped subjects, wrongly typed rules and non-IRI principals", async () => {
    const dataset = new Store([
      ...(await parseRdf(
        `${PREFIX}<#keep> a acl:Authorization; acl:accessTo <${folder}>; acl:agent <${owner}>, "${owner}"; acl:mode acl:Read.
<#literal> a acl:Authorization; acl:accessTo <${folder}>; acl:agent "${owner}"; acl:mode acl:Read.
<#origin> acl:origin <https://app.example>.
<#mistyped> a "http://www.w3.org/ns/auth/acl#Authorization", foaf:Document; acl:accessTo <${folder}>; acl:agent <${owner}>; acl:mode acl:Read.`,
        "text/turtle",
        { baseIRI: acl },
      )),
    ]);
    expect(retainWacPrincipals(dataset, [{ type: "webid", id: owner }])).toBe(true);
    expect(new Set([...dataset].map((q) => q.subject.value))).toEqual(new Set([`${acl}#keep`]));
    expect([...dataset].every((q) => q.object.termType === "NamedNode")).toBe(true);
    expect(retainWacPrincipals(dataset, [{ type: "webid", id: owner }])).toBe(false);
  });
  it("leaves the comments container's other principals alone", async () => {
    const mem = memoryAccess();
    const comments = `${root}comments/`;
    const before =
      (await fixture("wac", comments, [manager])) +
      `\n[] a <http://www.w3.org/ns/auth/acl#Authorization>; <http://www.w3.org/ns/auth/acl#default> <${comments}>; <http://www.w3.org/ns/auth/acl#agent> <${bob}>; <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>.\n`;
    mem.attach(
      resource,
      await fixture("wac", resource, [
        manager,
        { ...manager, agent: { type: "public" }, role: "viewer" },
      ]),
    );
    mem.attach(comments, before);
    const result = await setGrants([resource], [manager], {
      ...mem.options,
      webId: roleOwner,
      kind: "document",
      commentsContainer: comments,
      ownOnly: true,
    });
    expect(result.failed).toEqual([]);
    expect(mem.writes().map((call) => call.url)).toEqual([`${resource}.acl`]);
    expect(mem.docs.get(`${comments}.acl`)?.body).toBe(before);
  });
  it("removes a dropped commenter's Append from the comments container, leaving no inert rule", async () => {
    const A = "http://www.w3.org/ns/auth/acl#";
    const mem = memoryAccess();
    const comments = `${root}comments/`;
    const append = (who: string, scopes: string) =>
      `\n[] a <${A}Authorization>; ${scopes}; <${A}agent> ${who}; <${A}mode> <${A}Append>.\n`;
    const both = `<${A}accessTo> <${comments}>; <${A}default> <${comments}>`;
    for (const [extra, kept] of [
      // bob alone: his rule keeps only its member scope, and no principal-less copy appears.
      [append(`<${bob}>`, both), [bob, carol]],
      // bob alone, container scope only: the whole rule goes.
      [append(`<${bob}>`, `<${A}accessTo> <${comments}>`), [carol]],
      // bob shares a rule with dave, whom the call does not mention: dave keeps his Append.
      [append(`<${bob}>, <https://dave.example/#me>`, `<${A}accessTo> <${comments}>`), [carol]],
    ] as const) {
      mem.attach(
        resource,
        await fixture("wac", resource, [manager, { ...manager, agent: bobRef, role: "viewer" }]),
      );
      mem.attach(
        comments,
        (await fixture("wac", comments, [manager])) +
          extra +
          append(`<${carol}>`, `<${A}accessTo> <${comments}>`),
      );
      const before = mem.writes().length;
      const result = await setGrants([resource], [manager], {
        ...mem.options,
        webId: roleOwner,
        kind: "document",
        commentsContainer: comments,
        ownOnly: true,
      });
      expect(result.failed).toEqual([]);
      expect(
        mem
          .writes()
          .slice(before)
          .map((call) => call.url)
          .sort(),
      ).toEqual([`${comments}.acl`, `${resource}.acl`].sort());
      const dataset = new Store([
        ...(await parseRdf(mem.docs.get(`${comments}.acl`)?.body as string, "text/turtle", {
          baseIRI: `${comments}.acl`,
        })),
      ]);
      const policy = readWac(dataset, comments, `${comments}.acl`, "css", true);
      const direct = policy.grants.filter((g) => g.appliesTo !== "members");
      const who = (grants: typeof policy.grants) =>
        grants.flatMap((g) => g.who.flat().map((w) => (w.kind === "agent" ? w.webId : w.kind)));
      expect(who(direct)).not.toContain(bob);
      expect(who(direct)).toContain(carol);
      expect(who(direct).includes("https://dave.example/#me")).toBe(extra.includes("dave"));
      for (const name of kept) expect(mem.docs.get(`${comments}.acl`)?.body).toContain(name);
      // Every rule left names a principal and a target.
      for (const subject of dataset.getSubjects(null, null, null)) {
        const has = (name: string) => dataset.countQuads(subject, `${A}${name}`, null, null) > 0;
        expect(has("agent") || has("agentGroup") || has("agentClass")).toBe(true);
        expect(has("accessTo") || has("default")).toBe(true);
      }
    }
  });
  it("never widens: the sealed document grants nothing the original did not", async () => {
    const r = await seal(ownerRule + pieces["public Read"] + pieces["separate per-agent rules"]);
    const policy = readWac((await r.storage.readRdf(acl)).dataset, folder, acl, "css", true);
    for (const grant of policy.grants)
      expect(grant.who).toEqual([[{ kind: "agent", webId: owner }]]);
  });
  it("keeps the owner's seal when a removed rule lives on the access document itself (sst-1385)", async () => {
    const r = await seal(
      `${ownerRule}<> a acl:Authorization; acl:accessTo <${folder}>; acl:default <${folder}>; acl:agent <${bob}>; acl:mode acl:Read; <https://jeswr.org/ns/pod-access#sealedBy> <${owner}>.\n`,
    );
    expect(r.result.failed).toEqual([]);
    expect(r.verdict).toEqual({ private: true });
    expect(r.body()).not.toContain(bob);
    expect(await isSealed(folder, { fetch: r.fetch, root, webId: owner })).toBe(true);
  });
});

describe("ownOnly on ACP produces an owner-only document", () => {
  const cases = Object.keys(ACP_POLICIES).filter((name) => name !== "allOf");
  const seal = async (extra: string[]) => {
    const p = pod(acr(folder, extra), "acp");
    const result = await setGrants(
      [folder],
      [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: "" }],
      { fetch: p.fetch, root, kind: "folder", webId: owner, ownOnly: true, implementation: "css" },
    );
    const verdict = await checkOwnerOnly({
      storage: p.storage,
      url: folder,
      ownerWebId: owner,
      acpDialect: "css",
    });
    return { ...p, result, verdict };
  };
  it.each(cases)("removes the %s policy without leaving an inert one", async (name) => {
    const r = await seal([name]);
    expect(r.result.failed).toEqual([]);
    expect(r.verdict).toEqual({ private: true });
    for (const other of [bob, carol, "PublicAgent", "AuthenticatedAgent"])
      expect(r.body()).not.toContain(other);
  });
  it("seals every combination of policies", async () => {
    for (let mask = 1; mask < 2 ** cases.length; mask++) {
      const chosen = cases.filter((_, i) => mask & (1 << i));
      const r = await seal(chosen);
      expect(r.result.failed, chosen.join()).toEqual([]);
      expect(r.verdict, chosen.join()).toEqual({ private: true });
    }
  }, 120_000);
  it("leaves no orphan blank node behind", async () => {
    for (const extra of [["typed"], ["bob", "anyOfEmpty", "typed", "twoAgents"]]) {
      const r = await seal(extra);
      expect(r.verdict).toEqual({ private: true });
      const dataset = await parseRdf(r.body(), "text/turtle", { baseIRI: `${folder}.acr` });
      for (const quad of dataset)
        if (quad.subject.termType === "BlankNode")
          expect(dataset.match(null, null, quad.subject).size, extra.join()).toBeGreaterThan(0);
    }
  });
  it.each([
    "folder",
    "resource",
  ] as const)("rewrites an owner-only looking %s that holds inert policies and controls", async (kind) => {
    const body = `${acr(folder, ["noMatcher", "emptyMatcher"])}
<> acp:accessControl <#hollow>; acp:memberAccessControl <#hollow>.
<#hollow> acp:apply <#p-hollow>. <#p-hollow> acp:allow acl:Write.`;
    const p = pod(body, "acp");
    const result = await setGrants(
      [folder],
      [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: "" }],
      { fetch: p.fetch, root, kind, webId: owner, ownOnly: true, implementation: "css" },
    );
    expect(result.failed).toEqual([]);
    expect(p.writes).toHaveLength(1);
    if (kind === "folder")
      expect(
        await checkOwnerOnly({
          storage: p.storage,
          url: folder,
          ownerWebId: owner,
          acpDialect: "css",
        }),
      ).toEqual({ private: true });
  });
  it("drops inert ESS management policies", async () => {
    const ess = `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
<> a acp:AccessControlResource; acp:resource <${folder}>; acp:accessControl <#c>; acp:memberAccessControl <#c>;
  acp:access <#own-mgmt>, <#inert-mgmt>; acp:memberAccess <#inert-mgmt>.
<#c> acp:apply <#p>. <#p> acp:allow acl:Read, acl:Write; acp:allOf <#m>. <#m> acp:agent <${owner}>.
<#own-mgmt> acp:allow acl:Read, acl:Write; acp:allOf <#m>.
<#inert-mgmt> acp:allow acl:Read, acl:Write.`;
    const essRoot = `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
<> a acp:AccessControlResource; acp:resource <${root}>; acp:accessControl <#c>; acp:memberAccessControl <#c>;
  acp:access <#m-mgmt>.
<#c> acp:apply <#p>. <#p> acp:allow acl:Read, acl:Write; acp:allOf <#m>. <#m> acp:agent <${owner}>.
<#m-mgmt> acp:allow acl:Read, acl:Write; acp:allOf <#m>.`;
    const p = pod(ess, "acp", essRoot);
    const result = await setGrants(
      [folder],
      [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: "" }],
      { fetch: p.fetch, root, kind: "folder", webId: owner, ownOnly: true, implementation: "ess" },
    );
    expect(result.failed).toEqual([]);
    expect(p.writes).toHaveLength(1);
    const dataset = await parseRdf(p.body(), "text/turtle", { baseIRI: `${folder}.acr` });
    expect([...dataset].some((q) => q.object.value.endsWith("#inert-mgmt"))).toBe(false);
  });
  it("drops inert policies only from this resource's own controls", async () => {
    const url = `${folder}.acr`;
    const dataset = new Store([
      ...(await parseRdf(
        `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
<> a acp:AccessControlResource; acp:accessControl <#c>.
<#c> acp:apply <#inert>. <#inert> acp:allow acl:Read.
<#other> a acp:AccessControlResource; acp:resource <${root}elsewhere>; acp:accessControl <#oc>.
<#oc> acp:apply <#other-inert>. <#other-inert> acp:allow acl:Read.`,
        "text/turtle",
        { baseIRI: url },
      )),
    ]);
    expect(dropInertAcp(dataset, folder, url, "ess")).toBe(true);
    const objects = new Set([...dataset].map((q) => q.object.value));
    expect(objects.has(`${url}#c`)).toBe(false);
    expect(objects.has(`${url}#other-inert`)).toBe(true);
    expect(dropInertAcp(dataset, folder, url, "ess")).toBe(false);
  });
  it("drops an ESS management policy of a removed agent", async () => {
    const ess = `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
<> a acp:AccessControlResource; acp:resource <${folder}>; acp:accessControl <#c>; acp:memberAccessControl <#c>;
  acp:access <#own-mgmt>, <#bob-mgmt>.
<#c> acp:apply <#p>. <#p> acp:allow acl:Read, acl:Write; acp:allOf <#m>. <#m> acp:agent <${owner}>.
<#own-mgmt> acp:allow acl:Read, acl:Write; acp:allOf <#m>.
<#bob-mgmt> acp:allow acl:Read, acl:Write; acp:allOf <#mb>. <#mb> acp:agent <${bob}>.`;
    const essRoot = `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
<> a acp:AccessControlResource; acp:resource <${root}>; acp:accessControl <#c>; acp:memberAccessControl <#c>;
  acp:access <#m-mgmt>.
<#c> acp:apply <#p>. <#p> acp:allow acl:Read, acl:Write; acp:allOf <#m>. <#m> acp:agent <${owner}>.
<#m-mgmt> acp:allow acl:Read, acl:Write; acp:allOf <#m>.`;
    const p = pod(ess, "acp", essRoot);
    const result = await setGrants(
      [folder],
      [{ agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: "" }],
      { fetch: p.fetch, root, kind: "folder", webId: owner, ownOnly: true, implementation: "ess" },
    );
    expect(result.failed).toEqual([]);
    expect(p.body()).not.toContain(bob);
    expect(
      await checkOwnerOnly({
        storage: p.storage,
        url: folder,
        ownerWebId: owner,
        acpDialect: "ess",
      }),
    ).toEqual({ private: true });
  });
  it("refuses, unchanged, a conjunction of agents it cannot model", async () => {
    const r = await seal(["allOf"]);
    expect(r.result.failed[0]?.error).toMatchObject({ message: expect.stringContaining("richer") });
    expect(r.writes).toEqual([]);
  });
  it("writes nothing for an already owner-only document", async () => {
    const r = await seal([]);
    expect(r.writes).toEqual([]);
    expect(r.verdict).toEqual({ private: true });
  });
});
