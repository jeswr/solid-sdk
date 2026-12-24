// AUTHORED-BY Claude Opus 5.6
// Moving from Inrupt PodSpaces to a pod on Community Solid Server, with the rules Inrupt's own
// client writes and the answers the two servers give.

import { describe, expect, it } from "vitest";
import {
  executeMigration,
  finalizePlan,
  type MigrationPlan,
  planMigration,
} from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { isMovableName, targetUrlFor } from "../../src/engine/target-url.js";
import { COLLEAGUE, essDocuments, FRIEND, OWNER, ROOT, typed } from "./ess-documents.js";
import { FakePod, type Identity, type Stored } from "./fake-pod.js";
import { acl, resolve } from "./helpers.js";

/** Bodies without a length, weak or missing validators, and headers a HEAD leaves out. */
class PodSpaces extends FakePod {
  constructor() {
    super(ROOT, "acp", OWNER, "ess");
  }
  override async request(url: string, init?: RequestInit, identity?: Identity): Promise<Response> {
    const response = await super.request(url, init, identity);
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    const etag = headers.get("etag");
    if (url.endsWith("?ext=acr")) headers.delete("etag");
    else if (etag) headers.set("etag", `W/${etag}`);
    if (init?.method === "HEAD") headers.delete("content-type");
    else if (response.ok) headers.set("transfer-encoding", "chunked");
    return new Response(response.body, { status: response.status, headers });
  }
}
/** Names have one spelling, a file and a folder can't share one, and there is only so much room. */
class CommunityPod extends FakePod {
  room = Number.POSITIVE_INFINITY;
  constructor() {
    super("https://owner.solidcommunity.net/", "wac");
    this.writeEtags = false;
  }
  private used(): number {
    return [...this.data.values(), ...this.access.values()].reduce(
      (sum, { bytes }) => sum + bytes.length,
      0,
    );
  }
  override side() {
    return { ...super.side(), implementation: undefined };
  }
  override async request(
    url: string,
    init: RequestInit = {},
    identity?: Identity,
  ): Promise<Response> {
    const path = new URL(url).pathname;
    if (
      path !==
      path
        .split("/")
        .map((name) => encodeURIComponent(decodeURIComponent(name)))
        .join("/")
    )
      return new Response(null, { status: 401 });
    if (init.method === "PUT") {
      if (this.data.has(url.endsWith("/") ? url.slice(0, -1) : `${url}/`))
        return new Response(null, { status: 409 });
      const size = (await new Response(init.body).arrayBuffer()).byteLength;
      const replaced = (this.data.get(url) ?? this.access.get(url))?.bytes.length ?? 0;
      if (this.used() - replaced + size > this.room) {
        this.requests.push({ url, method: "PUT", headers: new Headers(init.headers), init });
        return new Response(null, { status: 413 });
      }
    }
    const response = await super.request(url, init, identity);
    if (init.method === "DELETE") this.access.delete(this.acl(url));
    return response;
  }
}
async function journey(rules: Record<string, string> = {}, files: Record<string, string> = {}) {
  const source = await new PodSpaces().initialize(essDocuments.pod);
  for (const [path, body] of Object.entries(files)) {
    for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1))
      if (!source.data.has(ROOT + path.slice(0, at + 1)))
        source.store(ROOT + path.slice(0, at + 1), "", "text/turtle");
    if (!path.endsWith("/")) source.store(ROOT + path, body);
  }
  // The server states what an ACR is for on every resource, shared or not.
  for (const url of source.data.keys()) if (url !== ROOT) source.setAcl(url, "");
  for (const [path, document] of Object.entries(rules)) source.setAcl(ROOT + path, document);
  const target = new CommunityPod();
  await target.initialize(await acl(target, target.root));
  const sides = { source: source.side(), target: target.side() };
  const plan = await planMigration(sides);
  const run = (kinds: Record<string, string> = {}) =>
    executeMigration(finalizePlan(plan, resolve(plan, kinds)), sides);
  return { source, target, plan, run, sides };
}
const kinds = (plan: MigrationPlan) =>
  plan.report
    .filter((item) => !["protected-target", "source-owner-kept"].includes(item.kind))
    .map((item) => item.kind);
const may = async (pod: FakePod, path: string, agent?: string) =>
  [...(await pod.permissions(pod.root + path, agent ? { agent } : {}))].sort();

describe("PodSpaces to Community Solid Server", () => {
  it("carries every share that Inrupt's client wrote, and no more, without a question", async () => {
    const { source, target, plan, run } = await journey(
      {
        "": essDocuments.pod + typed(ROOT),
        "friend.txt": essDocuments.friendReads,
        "two.txt": essDocuments.twoPeople,
        "removed.txt": essDocuments.friendRemoved,
        "public.txt": essDocuments.publicReads,
        "app.txt": essDocuments.accessGrant,
        "also-app.txt": essDocuments.accessGrant,
        "manage.txt": essDocuments.friendManages,
      },
      Object.fromEntries(
        ["private", "friend", "two", "removed", "public", "app", "also-app", "manage"].map(
          (name) => [`${name}.txt`, `The ${name} file`],
        ),
      ),
    );
    // Two approvals through requests are one thing to tell, and nothing to decide.
    expect(kinds(plan)).toEqual(["access-grants-dropped"]);
    expect(plan.report.find((item) => item.kind === "access-grants-dropped")).toMatchObject({
      severity: "info",
      resourceUrl: ROOT,
      affected: [`${ROOT}app.txt`, `${ROOT}also-app.txt`],
    });
    const result = await run();
    expect(result).toMatchObject({ failed: [], verified: true });
    expect(result.copied).toHaveLength(8);
    for (const path of ["private.txt", "removed.txt", "app.txt", "also-app.txt"])
      for (const agent of [FRIEND, COLLEAGUE, undefined])
        expect(await may(target, path, agent)).toEqual([]);
    for (const path of ["friend.txt", "two.txt", "public.txt", "manage.txt"])
      for (const agent of [FRIEND, COLLEAGUE, undefined])
        expect(await may(target, path, agent)).toEqual(await may(source, path, agent));
    expect(await may(target, "two.txt", FRIEND)).toEqual(["append", "read", "write"]);
  });

  it("carries a folder's sharing to what is in it", async () => {
    const shared = `${essDocuments.friendReads} <> acp:memberAccessControl <#defaultAccessControl>.`;
    const { target, plan, run } = await journey(
      {
        "team/": shared,
        "team/own.txt": essDocuments.friendReads.replaceAll(FRIEND, COLLEAGUE),
        "team/open.txt": essDocuments.publicReads,
      },
      { "team/plan.txt": "plan", "team/own.txt": "own", "team/open.txt": "open" },
    );
    // A file with rules of its own may never have had the folder's, so that is told, once. A file
    // that everyone may read loses nothing.
    expect(kinds(plan)).toEqual(["inherited-access-dropped"]);
    expect(plan.report.find((item) => item.kind === "inherited-access-dropped")).toMatchObject({
      severity: "info",
      resourceUrl: ROOT,
      affected: [`${ROOT}team/own.txt`],
    });
    expect(await run()).toMatchObject({ verified: true });
    expect(await may(target, "team/plan.txt", FRIEND)).toEqual(["read"]);
    expect(await may(target, "team/", FRIEND)).toEqual(["read"]);
    expect(await may(target, "team/own.txt", COLLEAGUE)).toEqual(["read"]);
    expect(await may(target, "team/own.txt", FRIEND)).toEqual([]);
  });

  it("asks once about each rule Web Access Control can't state", async () => {
    const { plan } = await journey(
      { "one.txt": essDocuments.allButOne, "far.txt": essDocuments.elsewhere },
      { "one.txt": "1", "far.txt": "2" },
    );
    expect(kinds(plan).sort()).toEqual(["acl-unreadable", "exclusion-unsupported"]);
  });

  it.each([
    401, 403,
  ])("an ACR that answers %s is a question about that file only", async (status) => {
    const { source, sides, target } = await journey({}, { "a.txt": "a", "b.txt": "b" });
    source.denied.set(`GET ${ROOT}a.txt?ext=acr`, status);
    const plan = await planMigration(sides);
    expect(kinds(plan)).toEqual(["acl-unreadable"]);
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
    expect(result).toMatchObject({ verified: true });
    expect(result.copied).toHaveLength(2);
    expect(await may(target, "a.txt")).toEqual([]);
  });

  it("an ACR that isn't there leaves what the folders above say", async () => {
    const { source, sides } = await journey({}, { "a.txt": "a" });
    source.access.delete(`${ROOT}a.txt?ext=acr`);
    const plan = await planMigration(sides);
    expect(kinds(plan)).toEqual([]);
  });

  it("refuses a folder that lists its contents in pages, rather than copying the first one", async () => {
    const { source, sides } = await journey({}, { "a.txt": "a" });
    const listing = await source.request(ROOT);
    const body = await listing.text();
    source.responses.set(
      `GET ${ROOT}`,
      () =>
        new Response(body, {
          headers: { "content-type": "text/turtle", link: '<?page=2>; rel="next"' },
        }),
    );
    expect((await planMigration(sides)).report).toMatchObject([
      {
        kind: "resource-unreadable",
        resourceUrl: ROOT,
        explanation: expect.stringMatching("pages"),
      },
    ]);
  });
});

describe("names the two servers treat differently", () => {
  it("copies them under the one spelling Community Solid Server accepts", async () => {
    const names = ["a:b.txt", "you@home.txt", "50%25 off.txt".replace(" ", "%20"), "it's(1).txt"];
    const { target, plan, run } = await journey(
      { "2024:notes/x.txt": essDocuments.friendReads },
      Object.fromEntries([...names, "2024:notes/x.txt"].map((name) => [name, name])),
    );
    expect(kinds(plan)).toEqual([]);
    expect(await run()).toMatchObject({ failed: [], verified: true });
    expect([...target.data.keys()].sort()).toEqual(
      [
        "",
        "2024%3Anotes/",
        "2024%3Anotes/x.txt",
        "50%25%20off.txt",
        "a%3Ab.txt",
        "it's(1).txt",
        "you%40home.txt",
      ].map((path) => target.root + path),
    );
    expect(await may(target, "2024%3Anotes/x.txt", FRIEND)).toEqual(["read"]);
  });

  it("asks about a file beside a folder of the same name, and copies the rest", async () => {
    const { target, plan, run } = await journey(
      {},
      { x: "file", "x/inside.txt": "in", "y.txt": "y" },
    );
    expect(kinds(plan)).toEqual(["name-conflict"]);
    expect(plan.report.find((item) => item.kind === "name-conflict")?.resourceUrl).toBe(`${ROOT}x`);
    const result = await run();
    expect(result).toMatchObject({ failed: [], verified: true });
    expect(result.skipped).toContainEqual({
      url: `${ROOT}x`,
      reason: reasons.notChosen,
    });
    expect(target.data.has(`${target.root}x/inside.txt`)).toBe(true);
    expect(target.data.has(`${target.root}y.txt`)).toBe(true);
  });

  it("asks once about a folder whose name is taken, not about each thing in it", async () => {
    const {
      target,
      sides,
      plan: first,
    } = await journey({}, { "a:b/1.txt": "1", "a%3Ab/1.txt": "2", "c/2.txt": "c", d: "d" });
    expect(kinds(first)).toEqual(["name-conflict"]);
    // The new pod already has the other form of two more.
    target.store(`${target.root}c`, "a file");
    target.store(`${target.root}d/`, "", "text/turtle");
    const plan = await planMigration(sides);
    const asked = plan.report.filter((item) => item.kind === "name-conflict");
    expect(asked.map((item) => item.resourceUrl).sort()).toEqual(
      ["a%3Ab/", "c/", "d"].map((path) => ROOT + path),
    );
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
    expect(result).toMatchObject({ failed: [], verified: true });
    expect(result.copied).toEqual([`${target.root}a%3Ab/1.txt`]);
    expect(new TextDecoder().decode(target.data.get(`${target.root}a%3Ab/1.txt`)?.bytes)).toBe("1");
    expect(result.skipped.map(({ url }) => url)).toEqual(
      expect.arrayContaining([`${ROOT}a%3Ab/1.txt`, `${ROOT}c/2.txt`, `${ROOT}d`]),
    );
  });

  it("asks about names nothing can address, and says they stayed behind", async () => {
    const { target, plan, run } = await journey(
      {},
      { "a%2Fb": "slash", "bad%zz": "broken", "x%252e": "twice", "note$.txt": "dollar", ok: "ok" },
    );
    expect(kinds(plan)).toEqual(Array(4).fill("name-conflict"));
    const result = await run();
    expect(result).toMatchObject({ failed: [], verified: true, copied: [`${target.root}ok`] });
    for (const name of ["a%2Fb", "bad%zz", "x%252e", "note$.txt"])
      expect(result.skipped).toContainEqual({
        url: ROOT + name,
        reason: "The new pod can't hold this name",
      });
  });
});

it("access rules are never content, even where a server lists them", () => {
  expect(isMovableName(ROOT, `${ROOT}a.txt`, true)).toBe(true);
  expect(isMovableName(ROOT, `${ROOT}a.txt?ext=acr`, true)).toBe(false);
  expect(isMovableName(ROOT, `${ROOT}a$.txt`, false)).toBe(true);
});

it("a link to a name that can't be read keeps it, with its query and fragment", () => {
  const to = "https://owner.solidcommunity.net/old/";
  expect(targetUrlFor(`${ROOT}a:b/bad%zz?x=1#it`, ROOT, to)).toBe(`${to}a%3Ab/bad%zz?x=1#it`);
  expect(targetUrlFor(ROOT, ROOT, to)).toBe(to);
});

describe("a pod that runs out of room", () => {
  const files = Object.fromEntries(
    ["1", "2", "3", "4", "5"].map((name) => [`${name}.txt`, name.repeat(20_000)]),
  );
  const room = async (target: CommunityPod, extra: number) => {
    let used = 0;
    for (const { bytes } of [...target.data.values(), ...target.access.values()])
      used += bytes.length;
    target.room = used + extra;
  };

  it("stops at the first file that doesn't fit, and finishes what arrived", async () => {
    const { target, run } = await journey({ "1.txt": essDocuments.friendReads }, files);
    await room(target, 75_000);
    const result = await run();
    expect(result.stopped).toBe("quota");
    expect(result.verified).toBe(false);
    expect(result.sharingLeft).toBeUndefined();
    const copied = result.copied.length;
    expect(copied).toBeGreaterThan(0);
    expect(copied).toBeLessThan(5);
    expect(result.failed).toEqual([
      { url: `${target.root}${copied + 1}.txt`, error: "The new pod is full" },
    ]);
    expect(result.skipped.filter(({ reason }) => reason === "The new pod is full")).toHaveLength(
      4 - copied,
    );
    // What arrived is shared as planned, and the empty file that was to be filled is gone.
    expect(await may(target, "1.txt", FRIEND)).toEqual(["read"]);
    expect([...target.data.keys()]).toEqual(
      ["", ...result.copied.map((u) => u.slice(target.root.length))].map(
        (path) => target.root + path,
      ),
    );
    const refused = target.requests.findIndex(({ url, method }) => method === "DELETE" && url);
    expect(
      target.requests
        .slice(refused)
        .filter(({ method, url }) => method === "PUT" && !url.endsWith(".acl")),
    ).toEqual([]);
  });

  it("says which copies stay private when their sharing doesn't fit either", async () => {
    const { target, run } = await journey(
      { "1.txt": essDocuments.twoPeople, "2.txt": essDocuments.twoPeople },
      files,
    );
    target.afterWrite = async (url) => {
      // The last file is in: from here not another byte fits.
      if (url === `${target.root}5.txt` && target.data.get(url)?.bytes.length)
        await room(target, 0);
    };
    const result = await run();
    expect(result).toMatchObject({ stopped: "quota", verified: false });
    expect(result.copied).toHaveLength(5);
    expect(result.failed).toHaveLength(1);
    expect(result.sharingLeft).toContain(`${target.root}1.txt`);
    expect(await may(target, "1.txt", FRIEND)).toEqual([]);
  });

  it("tells the file that didn't fit once, also when sharing fails after it", async () => {
    const { target, run } = await journey(
      { "1.txt": essDocuments.twoPeople, "2.txt": essDocuments.twoPeople },
      files,
    );
    target.afterWrite = async (url) => {
      if (url === `${target.root}3.txt`) await room(target, 0);
    };
    const result = await run();
    expect(result.copied).toEqual([`${target.root}1.txt`, `${target.root}2.txt`]);
    expect(result.failed).toEqual([{ url: `${target.root}3.txt`, error: "The new pod is full" }]);
    expect(result.sharingLeft?.length).toBeGreaterThan(0);
  });

  it("stops at a folder, and at rules, that don't fit", async () => {
    const folder = await journey({}, { "deep/a.txt": "a" });
    folder.target.room = 0;
    const none = await folder.run();
    expect(none).toMatchObject({
      stopped: "quota",
      copied: [],
      failed: [{ url: `${folder.target.root}deep/`, error: "The new pod is full" }],
    });

    const rules = await journey({}, { "deep/a.txt": "a" });
    await room(rules.target, 10);
    expect(await rules.run()).toMatchObject({ stopped: "quota", copied: [] });
    // The folder itself did fit; without its rules it is taken away again.
    expect([...rules.target.data.keys()]).toEqual([rules.target.root]);
  });

  it.each(["content", "refusal"])("leaves an item it can't safely take back (%s)", async (why) => {
    const { target, run } = await journey({}, { "a.txt": "a".repeat(500) });
    const url = `${target.root}a.txt`;
    target.afterWrite = async (written) => {
      if (written !== `${url}.acl`) return;
      await room(target, 0);
      if (why === "content")
        target.data.set(url, { ...(target.data.get(url) as Stored), bytes: new Uint8Array([1]) });
      else target.denied.set(`DELETE ${url}`, 403);
    };
    const result = await run();
    expect(result.stopped).toBe("quota");
    expect(target.data.has(url)).toBe(true);
    expect(result.log.some(({ message }) => message.startsWith("An empty item stays"))).toBe(
      why === "refusal",
    );
  });
});
