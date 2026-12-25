// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// Permissions on Community Solid Server with ACP: a document for each place, and folders that add
// to what is inside them.

import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentRow } from "../src/apps/home/lib/permissions";
import {
  AclConflictError,
  applyRevoke,
  LockoutError,
  loadPermissions,
  type PermissionsSnapshot,
  planRevoke,
  UnsupportedAccessError,
} from "../src/apps/home/lib/permissions";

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
  const load = () => loadPermissions({ fetch, storage: ROOT, webId: OWNER, records: "skip" });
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
  it("shows what a place gives itself apart from what its folder gives, and undoes a removal", async () => {
    const it = pod({
      [`${SITE}.acr`]: acr(SITE, [rule(EVERYONE)], [rule(EVERYONE)]),
      [`${PAGE}.acr`]: acr(PAGE, [rule(EVERYONE), rule(`<${BOB}>`, "acl:Read, acl:Write")]),
    });
    const before = await it.load();
    expect(before.failures).toEqual([]);
    expect(before.openToAll).toBeUndefined();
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
    expect((await pod({}, 404).load()).openToAll).toBe(true);
    const unknown = await pod({}, 500).load();
    expect(unknown.openToAll).toBeUndefined();
    expect(unknown.failures).toContainEqual({ url: ROOT, reason: "unreadable" });
  });
});
