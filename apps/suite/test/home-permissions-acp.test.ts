// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Permissions on Community Solid Server with ACP: a document for each place, and folders that add
// to what is inside them.

import { parseRdf } from "@jeswr/fetch-rdf";
import { readAcp } from "@jeswr/pod-access";
import { NS } from "@jeswr/suite-vocab";
import { SetFrom, TermAs, TermFrom } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serializeTurtle, subjectOf } from "../src/apps/home/lib/model/rdf";
import type { AgentRow } from "../src/apps/home/lib/permissions";
import {
  AclConflictError,
  applyRevoke,
  LockoutError,
  loadPermissions,
  type PermissionsSnapshot,
  ProfileNotKeptError,
  planRevoke,
  removalUnsupported,
  UnsupportedAccessError,
} from "../src/apps/home/lib/permissions";
import { leftOverPlaces } from "../src/apps/home/lib/permissions/left-over";
import { RestoreConflictError } from "../src/apps/home/lib/permissions/revoke";
import { ACL, ACP, AccessNode } from "../src/apps/home/lib/permissions/vocab";

const ROOT = "https://pod.test/alice/";
const OWNER = `${ROOT}profile/card#me`;
const BOB = "https://bob.test/profile#me";
const SITE = `${ROOT}site/`;
const PAGE = `${SITE}page.ttl`;
const PREFIX =
  "@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix ldp: <http://www.w3.org/ns/ldp#>.";
const rule = (who: string, modes = "acl:Read", more = "") =>
  `[ acp:apply [ acp:allow ${modes}; acp:allOf [ acp:agent ${who} ${more} ] ] ]`;
const EVERYONE = "acp:PublicAgent";
const acr = (url: string, own: string[], members: string[] = []) =>
  `${PREFIX} <${url}.acr> a acp:AccessControlResource; acp:resource <${url}>${own
    .map((r) => `; acp:accessControl ${r}`)
    .join("")}${members.map((r) => `; acp:memberAccessControl ${r}`).join("")}.`;
const listing = (url: string, members: string[]) =>
  `${PREFIX} <${url}> a ldp:BasicContainer. ${members.map((m) => `<${url}> ldp:contains <${m}>.`).join(" ")}`;
const all = rule(`<${OWNER}>`, "acl:Read, acl:Write, acl:Control");

async function withExtraPolicy(body: string, condition: string) {
  const endpoint = `${PAGE}.acr`;
  const dataset = new Store([...(await parseRdf(body, "text/turtle", { baseIRI: endpoint }))]);
  const node = (name: string) =>
    new AccessNode(DataFactory.namedNode(endpoint + name), dataset, DataFactory);
  const control = node("#extra");
  const policy = node("#policy");
  const matcher = node("#who");
  if (condition === "another resource") node("#other").values(`${ACP}resource`).add(SITE);
  if (condition === "unrelated type")
    node("#other").values(`${NS.RDF}type`).add(`${NS.FOAF}Person`);
  if (condition === "unrelated metadata") node("#other").values(`${NS.FOAF}knows`).add(BOB);
  node("").values(`${ACP}accessControl`).add(control.value);
  control.values(`${ACP}apply`).add(policy.value);
  const modes = policy.values(ACP + (condition === "unknown allow" ? "allow" : "deny"));
  modes.add(`${ACL}Read`);
  if (condition.startsWith("unknown")) modes.add("https://example.test/other");
  policy.values(ACP + (condition === "negative only" ? "noneOf" : "allOf")).add(matcher.value);
  if (condition === "blank agent")
    SetFrom.subjectPredicate(matcher, `${ACP}agent`, TermAs.term, TermFrom.itself).add(
      DataFactory.blankNode(),
    );
  else if (condition !== "missing matcher") matcher.values(`${ACP}agent`).add(BOB);
  return serializeTurtle(dataset);
}

function pod(rules: Record<string, string>, above = 401) {
  const docs = new Map<string, string>([
    [ROOT, listing(ROOT, [SITE])],
    [SITE, listing(SITE, [PAGE])],
    [PAGE, "<#it> <https://schema.org/name> 'Page'."],
    [`${ROOT}.acr`, acr(ROOT, [all], [all])],
    ...Object.entries(rules),
  ]);
  const versions = new Map<string, number>();
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input);
    const etag = `"${versions.get(url) ?? 1}"`;
    if (init?.method === "PUT") {
      if (new Headers(init.headers).get("if-match") !== etag)
        return new Response(null, { status: 412 });
      docs.set(url, String(init.body));
      versions.set(url, (versions.get(url) ?? 1) + 1);
      return new Response(null, { status: 205 });
    }
    const body = docs.get(url);
    return new Response(init?.method === "HEAD" ? null : (body ?? ""), {
      status: body === undefined ? 404 : 200,
      headers: { "content-type": "text/turtle", etag, link: `<${url}.acr>; rel="acl"` },
    });
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: above })),
  );
  const load = (signal?: AbortSignal) =>
    loadPermissions({
      fetch,
      storage: ROOT,
      webId: OWNER,
      records: "skip",
      ...(signal && { signal }),
    });
  const apply = (plan: Parameters<typeof applyRevoke>[0]) =>
    applyRevoke(plan, { fetch, storage: ROOT, webId: OWNER });
  return { docs, versions, fetch, load, apply };
}
const row = (snapshot: PermissionsSnapshot, kind: string) =>
  snapshot.rows.find((r) => r.kind === kind);
const places = (snapshot: PermissionsSnapshot, kind: string) =>
  (row(snapshot, kind)?.lines ?? [])
    .flatMap((l) => l.resources.map((r) => `${r.inheritedFrom ?? r.url} ${r.scope} ${r.modes}`))
    .sort();
afterEach(() => vi.unstubAllGlobals());

describe("Permissions on an ACP pod", () => {
  it.each([
    "revoke",
    "undo",
  ])("only confirms an ACP %s after reading the changed document", async (operation) => {
    const current = pod({ [`${PAGE}.acr`]: acr(PAGE, [all, rule(EVERYONE)]) });
    const plan = planRevoke(await current.load(), "make-private", ROOT, OWNER);
    const attempt = operation === "undo" ? (await current.apply(plan)).undo : plan;
    await expect(
      applyRevoke(attempt, {
        storage: ROOT,
        webId: OWNER,
        fetch: async (input, init) =>
          init?.method === "PUT" ? new Response(null, { status: 205 }) : current.fetch(input, init),
      }),
    ).rejects.toBeInstanceOf(AclConflictError);
  });

  it("does not edit a different document just because its name ends in .acr", async () => {
    const other = `${SITE}policy.acr`;
    const current = pod({
      [other]: acr(PAGE, [all, rule(EVERYONE)]).replace(`${PAGE}.acr`, other),
    });
    const snapshot = await loadPermissions({
      storage: ROOT,
      webId: OWNER,
      records: "skip",
      fetch: async (input, init) => {
        const response = await current.fetch(input, init);
        if (String(input) === PAGE) response.headers.set("link", `<${other}>; rel=acl`);
        return response;
      },
    });
    expect(places(snapshot, "public")).toContain(`${PAGE} resource read`);
    const access = row(snapshot, "public")?.lines.flatMap((line) => line.resources);
    expect(access?.map(removalUnsupported)).toEqual([true]);
    const plan = planRevoke(snapshot, "make-private", ROOT, OWNER);
    await expect(current.apply(plan)).rejects.toBeInstanceOf(UnsupportedAccessError);
    await expect(
      current.apply({
        changes: [],
        restore: [{ source: other, resource: PAGE, add: [], remove: [] }],
      }),
    ).rejects.toBeInstanceOf(UnsupportedAccessError);
    expect(current.versions.size).toBe(0);
  });

  it.each([
    "negative only",
    "unknown denial",
    "unknown allow",
    "blank agent",
    "missing matcher",
    "another resource",
    "unrelated type",
    "unrelated metadata",
  ])("refuses to drop an unrepresented ACP policy during an edit (%#)", async (extra) => {
    const endpoint = `${PAGE}.acr`;
    const basic = [all, rule(EVERYONE)];
    const current = pod({ [endpoint]: acr(PAGE, basic) });
    const plan = planRevoke(await current.load(), "make-private", ROOT, OWNER);
    current.docs.set(endpoint, await withExtraPolicy(acr(PAGE, basic), extra));
    await expect(current.apply(plan)).rejects.toBeInstanceOf(UnsupportedAccessError);
    expect(current.versions.size).toBe(0);
  });

  it("retains a denial when revoking and restoring a different ACP rule", async () => {
    const endpoint = `${PAGE}.acr`;
    const current = pod({
      [endpoint]: await withExtraPolicy(acr(PAGE, [all, rule(EVERYONE)]), "deny"),
    });
    const plan = planRevoke(await current.load(), "make-private", ROOT, OWNER);
    const denied = async () => {
      const dataset = await parseRdf(current.docs.get(endpoint) as string, "text/turtle", {
        baseIRI: endpoint,
      });
      return readAcp(dataset, PAGE, endpoint, "css", true).denials;
    };
    const done = await current.apply(plan);
    expect(await denied()).toMatchObject([
      { who: [[{ kind: "agent", webId: BOB }]], modes: new Set(["read"]) },
    ]);
    await current.apply(done.undo);
    expect(await denied()).toMatchObject([
      { who: [[{ kind: "agent", webId: BOB }]], modes: new Set(["read"]) },
    ]);
  });

  it("shows what a place gives itself apart from what its folder gives, and undoes a removal", async () => {
    const it = pod({
      [`${SITE}.acr`]: acr(SITE, [rule(EVERYONE)], [rule(EVERYONE)]),
      [`${PAGE}.acr`]: acr(PAGE, [rule(EVERYONE), rule(`<${BOB}>`, "acl:Read, acl:Write")]),
    });
    const before = await it.load();
    expect(before.failures).toEqual([]);
    expect(leftOverPlaces(before.rows.flatMap((row) => row.lines)).size).toBe(0);
    // Neither a direct nor an inherited ACP grant is a WAC copy. Even a stale
    // request to undo such a clean-up must leave these permissions alone.
    const source = `${PAGE}.acr`;
    await expect(
      it.apply({
        changes: [],
        restore: [
          {
            source,
            add: [],
            remove: [],
            copy: { resource: PAGE, etag: '"1"', body: it.docs.get(source) as string },
          },
        ],
      }),
    ).rejects.toBeInstanceOf(RestoreConflictError);
    expect(it.versions.size).toBe(0);
    expect(before.openToAll).toBeUndefined();
    expect(
      row(before, "public")
        ?.lines.flatMap((line) => line.resources)
        .every((r) => !removalUnsupported(r)),
    ).toBe(true);
    expect(new Set(places(before, "public"))).toEqual(
      new Set([`${SITE} resource read`, `${SITE} members read`, `${PAGE} resource read`]),
    );
    const done = await it.apply(planRevoke(before, "make-private", ROOT, OWNER));
    const after = await it.load();
    expect(row(after, "public")).toBeUndefined();
    expect(places(after, "person")).toEqual(places(before, "person"));
    const back = await it.apply(done.undo);
    expect(places(await it.load(), "public")).toEqual(places(before, "public"));
    // And that can be undone as well.
    await it.apply(back.undo);
    expect(row(await it.load(), "public")).toBeUndefined();
    // Put back twice is put back once.
    await it.apply(done.undo);
    await it.apply(done.undo);
    expect(places(await it.load(), "public")).toEqual(places(before, "public"));
  });

  it("takes away one person's access and leaves an app's condition alone", async () => {
    const it = pod({
      [`${PAGE}.acr`]: acr(PAGE, [
        rule(`<${BOB}>`),
        `[ acp:apply [ acp:allow acl:Read; acp:allOf [ acp:client <https://app.test/id> ] ] ]`,
      ]),
    });
    const before = await it.load();
    await it.apply(
      planRevoke(before.rows.find((r) => r.id === BOB) as AgentRow, "all", ROOT, OWNER),
    );
    const after = await it.load();
    expect(after.rows.some((r) => r.id === BOB)).toBe(false);
    // Such a rule may let everyone in, so it is shown as public and can be taken away too.
    expect(row(after, "public")).toBeDefined();
    await it.apply(planRevoke(after, "make-private", ROOT, OWNER));
    expect(row(await it.load(), "public")).toBeUndefined();
  });

  it.each([
    true,
    false,
  ])("keeps sign-in working before making the top folder private (write allowed %s)", async (allowed) => {
    const card = `${ROOT}profile/card`;
    const it = pod({
      [ROOT]: listing(ROOT, [card]),
      [`${ROOT}.acr`]: acr(ROOT, [all, rule(EVERYONE)], [all]),
      [card]: "",
      [`${card}.acr`]: acr(card, [all, rule(EVERYONE)]),
    });
    const plan = planRevoke(await it.load(), "make-private", ROOT, OWNER);
    const result = applyRevoke(plan, {
      webId: OWNER,
      storage: ROOT,
      protectSignIn: true,
      fetch: async (input, init) => {
        if (!allowed && String(input) === card && init?.method === "PUT")
          return new Response(null, { status: 403 });
        const response = await it.fetch(input, init);
        if (String(input) === ROOT)
          response.headers.append("link", `<${NS.PIM}Storage>; rel="type"`);
        return response;
      },
    });
    if (!allowed) {
      await expect(result).rejects.toBeInstanceOf(ProfileNotKeptError);
      expect(it.versions.size).toBe(0);
      return;
    }
    await result;
    const current = await parseRdf(it.docs.get(card) as string, "text/turtle", { baseIRI: card });
    expect(subjectOf(current, OWNER).iris(`${NS.PIM}storage`)).toEqual([ROOT]);
    expect(places(await it.load(), "public")).toEqual([`${card} resource read`]);
  });

  it.each([
    "*",
    '"other", "older"',
  ])("never writes an ACP rule against an ambiguous version %s", async (tag) => {
    const it = pod({ [`${PAGE}.acr`]: acr(PAGE, [rule(EVERYONE)]) });
    const plan = planRevoke(await it.load(), "make-private", ROOT, OWNER);
    const writes: string[] = [];
    await expect(
      applyRevoke(plan, {
        webId: OWNER,
        storage: ROOT,
        fetch: async (input, init) => {
          if (init?.method === "PUT") writes.push(String(input));
          const response = await it.fetch(input, init);
          response.headers.set("etag", tag);
          return response;
        },
      }),
    ).rejects.toBeInstanceOf(AclConflictError);
    expect(writes).toEqual([]);
  });
  it("leaves reading when everyone could do more with the profile", async () => {
    const card = `${ROOT}profile/card`;
    const it = pod({
      [ROOT]: listing(ROOT, [card]),
      [card]: "<#me> <https://schema.org/name> 'Alice'.",
      [`${card}.acr`]: acr(card, [all, rule(EVERYONE, "acl:Read, acl:Write")]),
    });
    expect(row(await it.load(), "public")?.lines[0]?.dataType?.label).toBe("Identity");
    await it.apply(planRevoke(await it.load(), "make-private", ROOT, OWNER));
    expect(places(await it.load(), "public")).toEqual([`${card} resource read`]);
  });

  it("changes nothing when the rules changed meanwhile, lock the owner out or can't be written", async () => {
    const it = pod({ [`${PAGE}.acr`]: acr(PAGE, [rule(EVERYONE, "acl:Read, acl:Control")]) });
    const plan = planRevoke(await it.load(), "make-private", ROOT, OWNER);
    await expect(it.apply(plan)).rejects.toBeInstanceOf(LockoutError);
    it.docs.set(`${PAGE}.acr`, acr(PAGE, [all]));
    await expect(it.apply(plan)).rejects.toBeInstanceOf(AclConflictError);
    it.docs.set(`${PAGE}.acr`, acr(PAGE, [rule(EVERYONE, "acl:Read", "; acp:note 'x'")]));
    await expect(it.apply(plan)).rejects.toBeInstanceOf(UnsupportedAccessError);
    await expect(
      it.apply({ changes: [], restore: [{ source: `${PAGE}.acr`, add: [], remove: [] }] }),
    ).rejects.toBeInstanceOf(UnsupportedAccessError);
    expect(it.versions.size).toBe(0);
  });

  it("says when the server lets everyone in, or when that can't be told", async () => {
    expect((await pod({}, 404).load(new AbortController().signal)).openToAll).toBe(true);
    const unknown = await pod({}, 500).load();
    expect(unknown.openToAll).toBeUndefined();
    expect(unknown.failures).toContainEqual({ url: ROOT, reason: "unreadable" });
  });

  it("handles a single principal even when the change doesn't repeat its clause", async () => {
    const it = pod({ [`${PAGE}.acr`]: acr(PAGE, [rule(`<${BOB}>`)]) });
    const plan = planRevoke(await it.load(), "all", ROOT, OWNER);
    expect(plan.changes).toHaveLength(1);
    for (const change of plan.changes) delete change.clause;
    const { undo } = await it.apply(plan);
    expect(row(await it.load(), "person")).toBeUndefined();
    await it.apply(undo);
    expect(places(await it.load(), "person")).toEqual([`${PAGE} resource read`]);
  });

  it("does not let a suffix override a different known server", async () => {
    const it = pod({ [`${ROOT}.acr`]: acr(ROOT, [all, rule(EVERYONE)], [all]) });
    const state = await loadPermissions({
      fetch: it.fetch,
      storage: ROOT,
      webId: OWNER,
      implementation: "nss",
      records: "skip",
    });
    expect(places(state, "public")).toContain(`${ROOT} resource read`);
    await expect(it.apply(planRevoke(state, "make-private", ROOT, OWNER))).rejects.toBeInstanceOf(
      UnsupportedAccessError,
    );
    expect(it.versions.size).toBe(0);
  });
});
