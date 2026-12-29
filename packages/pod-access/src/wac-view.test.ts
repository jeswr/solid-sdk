// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Mode } from "./index.js";
import { createWacView, readAcp, readWac, wacViewRefusal } from "./index.js";

const ROOT = "https://pod.example/alice/";
const OWNER = "https://pod.example/alice/profile/card#me";
const BOB = "https://bob.example/#me";
const FILE = `${ROOT}drive/note.txt`;
const FOLDER = `${ROOT}drive/`;
const PREFIXES = `@prefix acp: <http://www.w3.org/ns/solid/acp#>.
@prefix acl: <http://www.w3.org/ns/auth/acl#>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
`;
const ALL: Mode[] = ["read", "append", "write", "control"];

const control = (who: string, modes = "acl:Read, acl:Write, acl:Control", extra = "") =>
  `[ acp:apply [ acp:allow ${modes}; acp:anyOf [ acp:agent ${who} ] ${extra} ] ]`;
const acr = (resource: string, own: string[], members: string[] = []) =>
  `${PREFIXES}<#acr> a acp:AccessControlResource; acp:resource <${resource}>` +
  (own.length ? `; acp:accessControl ${own.join(", ")}` : "") +
  (members.length ? `; acp:memberAccessControl ${members.join(", ")}` : "") +
  ".";
const owner = control(`<${OWNER}>`);
const bobReads = control(`<${BOB}>`, "acl:Read");
const wac = (resource: string, ...rules: [who: string, modes: string, scope?: string][]) =>
  PREFIXES +
  rules
    .map(
      ([who, modes, scope = resource.endsWith("/") ? "both" : "own"], index) =>
        `<#r${index}> a acl:Authorization; ${who}; acl:mode ${modes}` +
        (scope === "members" ? "" : `; acl:accessTo <${resource}>`) +
        (scope === "own" ? "" : `; acl:default <${resource}>`) +
        ".",
    )
    .join("\n");
const ownerRule: [string, string] = [`acl:agent <${OWNER}>`, "acl:Read, acl:Write, acl:Control"];

/** Files with rules, as a CSS with ACP answers for them. */
let rules: Map<string, string>;
let missing: Set<string>;
let requests: string[];
let stranger: number;
/** What the public gets for a missing name beside the pod, when not the same as inside it. */
let beside: number | undefined;
let link: (url: string) => string | undefined;
const server = vi.fn<typeof fetch>(async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  requests.push(`${method} ${url}`);
  const document = url.endsWith(".acr");
  const text = document ? rules.get(url) : missing.has(url) ? undefined : "content";
  const headers = new Headers({ "content-type": document ? "text/turtle" : "text/plain" });
  const target = link(url);
  if (target) headers.set("link", target);
  if (method === "PUT" && document) {
    rules.set(url, String(init?.body));
    return new Response(null, { status: 205, headers });
  }
  if (method === "DELETE") {
    rules.delete(url);
    return new Response(null, { status: 205, headers });
  }
  if (text === undefined) return new Response(null, { status: 404, headers });
  headers.set("etag", `"${text.length}"`);
  const response = new Response(method === "HEAD" ? null : text, { headers });
  return Object.defineProperty(response, "url", { value: url });
});
const publicFetch = vi.fn<typeof fetch>(async (input) => {
  const inside = String(input).startsWith(ROOT);
  return new Response(null, { status: inside ? stranger : (beside ?? stranger) });
});
/** Moves the clock past the time for which a reading may use the folders' rules again. */
let clock = 1_000_000;
let running = 0;
const later = () => {
  clock += 2_000;
  running += 2_000;
};
const view = (root = ROOT) => createWacView({ fetch: server, root, publicFetch });

beforeEach(() => {
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.spyOn(performance, "now").mockImplementation(() => running);
  rules = new Map([
    [`${ROOT}.acr`, acr(ROOT, [owner, control("acp:PublicAgent", "acl:Read")], [owner])],
  ]);
  missing = new Set();
  requests = [];
  stranger = 401;
  beside = undefined;
  link = (url) =>
    url.endsWith(".acr")
      ? `<${url}.meta>; rel="describedby"`
      : `<http://www.w3.org/ns/ldp#Resource>; rel="type", <${url}.acr>; rel="acl"`;
  server.mockClear();
  publicFetch.mockClear();
});

/** What a WAC document says, per principal: modes on the resource, then on what is inside. */
async function said(response: Response, resource: string) {
  const address = `${resource}.acl`;
  const dataset = await parseRdf(await response.text(), "text/turtle", { baseIRI: address });
  return summary(readWac(dataset, resource, address, "css", true).grants);
}
function summary(grants: ReturnType<typeof readWac>["grants"]) {
  const result: Record<string, { own: string[]; members: string[] }> = {};
  for (const { modes, who, appliesTo } of grants)
    for (const [subject] of who) {
      const key = subject?.kind === "agent" ? subject.webId : String(subject?.kind);
      result[key] ??= { own: [], members: [] };
      if (appliesTo !== "members") result[key].own.push(...modes);
      if (appliesTo !== "resource") result[key].members.push(...modes);
    }
  return result;
}
/** What the pod now holds for a resource. */
async function stored(resource: string) {
  const address = `${resource}.acr`;
  const dataset = await parseRdf(rules.get(address) as string, "text/turtle", { baseIRI: address });
  return summary(readAcp(dataset, resource, address, "css", true).grants);
}
async function refusal(work: Promise<unknown>) {
  return wacViewRefusal(
    await work.then(
      () => undefined,
      (error: unknown) => error,
    ),
  );
}
async function change(http: typeof fetch, resource: string, body: string) {
  const current = await http(`${resource}.acl`);
  const etag = current.headers.get("etag");
  return http(`${resource}.acl`, {
    method: "PUT",
    headers: {
      "content-type": "text/turtle",
      ...(etag ? { "if-match": etag } : { "if-none-match": "*" }),
    },
    body,
  });
}

describe("what the view shows", () => {
  test("a resource's access document is announced as WAC, and the rest of the answer is kept", async () => {
    const response = await view()(FILE);
    expect(response.headers.get("link")).toBe(
      `<http://www.w3.org/ns/ldp#Resource>; rel="type", <${FILE}.acl>; rel="acl"`,
    );
    expect(response.url).toBe(FILE);
    expect(await response.text()).toBe("content");
  });

  test("ACP's own link relation is announced as WAC too", async () => {
    link = (url) => `<${url}.acr>; rel=http://www.w3.org/ns/solid/acp#accessControl`;
    const response = await view()(FILE, { method: "HEAD" });
    expect(response.headers.get("link")).toBe(`<${FILE}.acl>; rel="acl"`);
  });

  test("a resource without rules of its own has no document, as in WAC", async () => {
    const response = await view()(`${FILE}.acl`);
    expect(response.status).toBe(404);
    expect(response.url).toBe(`${FILE}.acl`);
  });

  test("a document holds the resource's own access and what the folders above add", async () => {
    rules.set(
      `${FOLDER}.acr`,
      acr(FOLDER, [bobReads], [bobReads, control("acp:AuthenticatedAgent", "acl:Append")]),
    );
    rules.set(`${FILE}.acr`, acr(FILE, [control("acp:PublicAgent", "acl:Read")]));
    const http = view();
    expect(await said(await http(`${FILE}.acl`), FILE)).toEqual({
      public: { own: ["read"], members: [] },
      [BOB]: { own: ["read"], members: [] },
      authenticated: { own: ["append"], members: [] },
      [OWNER]: { own: expect.arrayContaining(ALL), members: [] },
    });
    const folder = await http(`${FOLDER}.acl`);
    expect(folder.headers.get("etag")).toMatch(
      new RegExp(`^"${rules.get(`${FOLDER}.acr`)?.length}\\.[0-9a-f]{24}"$`),
    );
    expect(folder.headers.get("link")).toBeNull();
    expect(await said(folder, FOLDER)).toEqual({
      [BOB]: { own: ["read"], members: ["read"] },
      authenticated: { own: [], members: ["append"] },
      [OWNER]: { own: expect.arrayContaining(ALL), members: expect.arrayContaining(ALL) },
    });
  });

  test("a folder that does not exist yet passes nothing down", async () => {
    missing.add(FOLDER);
    link = (url) => (url === FOLDER ? undefined : `<${url}.acr>; rel="acl"`);
    rules.set(`${FILE}.acr`, acr(FILE, [bobReads]));
    expect(Object.keys(await said(await view()(`${FILE}.acl`), FILE))).toEqual([BOB, OWNER]);
  });

  test("nothing is shown, or saved, where everyone gets into the pod from above", async () => {
    stranger = 404;
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    expect(await refusal(view()(`${FILE}.acl`))).toBe("open");
    rules.delete(`${FILE}.acr`);
    const body = wac(FILE, ownerRule);
    const headers = { "if-none-match": "*" };
    expect(await refusal(view()(`${FILE}.acl`, { method: "PUT", headers, body }))).toBe("open");
    expect(rules.has(`${FILE}.acr`)).toBe(false);
  });

  // The pod's own public root looks the same from inside the pod as an open server does.
  test("a pod whose own root lets everyone read is shown, kept and closed as it is", async () => {
    stranger = 404;
    beside = 401;
    const everyone = control("acp:PublicAgent", "acl:Read");
    rules.set(`${ROOT}.acr`, acr(ROOT, [owner, everyone], [owner, everyone]));
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    const http = view();
    expect((await said(await http(`${FILE}.acl`), FILE)).public).toEqual({
      own: ["read"],
      members: [],
    });
    const publicRule: [string, string] = ["acl:agentClass foaf:Agent", "acl:Read"];
    await change(http, FILE, wac(FILE, ownerRule, publicRule, [`acl:agent <${BOB}>`, "acl:Read"]));
    expect(Object.keys(await stored(FILE)).sort()).toEqual([BOB, OWNER].sort());
    expect((await change(http, ROOT, wac(ROOT, ownerRule))).status).toBe(205);
    expect(Object.keys(await stored(ROOT))).toEqual([OWNER]);
    beside = 500;
    expect(await refusal(http(`${FILE}.acl`))).toBe("unavailable");
  });

  test("a pod at its server's root has nothing above it to ask about", async () => {
    const root = "https://alice.example/";
    rules.set(`${root}.acr`, acr(root, [owner], [owner]));
    expect(await said(await view(root)(`${root}.acl`), root)).toHaveProperty([OWNER]);
    expect(publicFetch).not.toHaveBeenCalled();
  });

  test("rules have no names, so a document reads back as it was written", async () => {
    const http = view();
    await change(http, FILE, wac(FILE, ownerRule));
    const text = await (await http(`${FILE}.acl`)).text();
    const rows = [...(await parseRdf(text, "text/turtle"))];
    expect(rows.every(({ subject }) => subject.termType === "BlankNode")).toBe(true);
    expect(rows).toHaveLength(6);
  });

  test("HEAD of a document reports the validator that GET does", async () => {
    const http = view();
    const head = await http(`${ROOT}.acl`, { method: "HEAD" });
    expect(head.headers.get("etag")).toBe((await http(`${ROOT}.acl`)).headers.get("etag"));
    expect(head.url).toBe(`${ROOT}.acl`);
    expect(await head.text()).toBe("");
    const none = await http(`${FILE}.acl`, { method: "HEAD" });
    expect([none.status, await none.text()]).toEqual([404, ""]);
  });

  test("the validator changes when a folder above passes something else down", async () => {
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    const http = view();
    const etag = (await http(`${FILE}.acl`)).headers.get("etag") as string;
    const get = async (headers: HeadersInit) => (await http(`${FILE}.acl`, { headers })).status;
    expect(await get({ "if-match": etag })).toBe(200);
    expect(await get({ "if-match": "*" })).toBe(200);
    expect(await get({ "if-none-match": etag })).toBe(304);
    rules.set(`${FOLDER}.acr`, acr(FOLDER, [], [control("acp:PublicAgent", "acl:Read")]));
    later();
    expect(await get({ "if-match": etag })).toBe(412);
    expect(await get({ "if-none-match": etag })).toBe(200);
  });

  test("a weak validator stays weak", async () => {
    const http = createWacView({
      fetch: async (input, init) => {
        const response = await server(input, init);
        const headers = new Headers(response.headers);
        headers.set("etag", 'W/"1"');
        return new Response(response.body, { status: response.status, headers });
      },
      root: ROOT,
      publicFetch,
    });
    expect((await http(`${ROOT}.acl`)).headers.get("etag")).toMatch(/^W\/"1\.[0-9a-f]{24}"$/);
  });

  test("its own requests stay at the address asked, and a followed redirect stays visible", async () => {
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    await view()(`${FILE}.acl`);
    expect(server.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true);
    const moved = new Response("content", { headers: { link: `<${FILE}.acr>; rel="acl"` } });
    Object.defineProperty(moved, "redirected", { value: true });
    server.mockResolvedValueOnce(moved);
    Object.defineProperty(moved, "url", { value: FILE });
    const http = view();
    expect((await http(FOLDER.slice(0, -1))).redirected).toBe(true);
    // The links were the file's, so nothing was learnt about the address asked first.
    expect((await http(`${FILE}.acl`)).status).toBe(200);
  });

  test("a Request object is read like an address", async () => {
    const response = await view()(
      new Request(`${ROOT}.acl`, { headers: { accept: "text/turtle" } }),
    );
    expect(await said(response, ROOT)).toHaveProperty([OWNER]);
  });

  test("a document without a validator can be read but not replaced", async () => {
    const http = createWacView({
      fetch: async (input, init) => {
        const response = await server(input, init);
        const headers = new Headers(response.headers);
        headers.delete("etag");
        return new Response(response.body, { status: response.status, headers });
      },
      root: ROOT,
      publicFetch,
    });
    expect((await http(`${ROOT}.acl`)).status).toBe(200);
    expect(
      await refusal(
        http(`${ROOT}.acl`, { method: "PUT", headers: { "if-match": '"1"' }, body: "" }),
      ),
    ).toBe("stale");
  });
});

describe("other servers and other pods", () => {
  test("a WAC server's requests and answers pass through untouched", async () => {
    link = (url) => `<${url}.acl>; rel="acl"`;
    const http = view();
    const response = await http(FILE);
    expect(response).toBe(await server.mock.results[0]?.value);
    expect(server.mock.calls[0]).toEqual([FILE]);
    requests = [];
    await http(`${FILE}.acl`);
    await http(FOLDER);
    expect(requests).toEqual([`GET ${FILE}.acl`, `GET ${FOLDER}`]);
  });

  test("an access document asked for first still tells which server it is", async () => {
    link = (url) => `<${url}.acl>; rel="acl"`;
    await view()(`${FILE}.acl`);
    expect(requests).toEqual([`HEAD ${FILE}`, `GET ${FILE}.acl`]);
  });

  test("a WAC server that refuses, or says nothing about, the resource is still known", async () => {
    for (const status of [403, 404]) {
      const http = createWacView({
        fetch: async (input, init) => {
          const url = String(input);
          requests.push(`${init?.method ?? "GET"} ${url}`);
          if (url === FILE) return new Response(null, { status });
          return new Response(null, { headers: { link: `<${url}.acl>; rel="acl"` } });
        },
        root: ROOT,
        publicFetch,
      });
      requests = [];
      await http(`${FILE}.acl`, { method: "PUT", body: "" });
      expect(requests).toEqual([`HEAD ${FILE}`, `HEAD ${ROOT}`, `PUT ${FILE}.acl`]);
    }
    link = (url) => `<${url}.acl>; rel="acl"`;
    server.mockResolvedValueOnce(
      new Response(null, { status: 401, headers: { link: `<${FILE}.acl>; rel="acl"` } }),
    );
    requests = [];
    await view()(`${FILE}.acl`);
    expect(requests).toEqual([`GET ${FILE}.acl`]);
  });

  test("a pod's address without its final slash is refused", () => {
    expect(() => view(ROOT.slice(0, -1))).toThrow(TypeError);
  });

  test("links that name no access document of this pod are left alone", async () => {
    const http = view();
    const elsewhere = "https://pod.example/bob/file";
    for (const value of [
      `<${FILE}.acr>; rel="acl"; anchor="#x"`,
      `<${FILE}.acr>`,
      "nonsense",
      `<${FILE}?ext=acr>; rel="acl"`,
      `<${elsewhere}.acr>; rel="acl"`,
    ]) {
      link = () => value;
      expect((await http(FILE)).headers.get("link")).toBe(value);
    }
    link = () => undefined;
    expect((await http(FILE)).headers.get("link")).toBeNull();
    await http(`${elsewhere}.acl`);
    expect(requests.at(-1)).toBe(`GET ${elsewhere}.acl`);
  });

  test("without a public transport the page's own is used", async () => {
    const stub = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", stub);
    try {
      await createWacView({ fetch: server, root: ROOT })(`${ROOT}.acl`);
      expect(stub).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("changing access", () => {
  test("a first document gives the resource its own rules", async () => {
    const response = await change(
      view(),
      FOLDER,
      wac(FOLDER, ownerRule, [`acl:agent <${BOB}>`, "acl:Read"]),
    );
    expect(response.status).toBe(205);
    expect(response.url).toBe(`${FOLDER}.acl`);
    expect(await stored(FOLDER)).toEqual({
      [OWNER]: { own: expect.arrayContaining(ALL), members: expect.arrayContaining(ALL) },
      [BOB]: { own: ["read"], members: ["read"] },
    });
  });

  test("a folder's own access and that of its contents stay apart", async () => {
    const http = view();
    await change(
      http,
      FOLDER,
      wac(
        FOLDER,
        ownerRule,
        ["acl:agentClass foaf:Agent", "acl:Read", "own"],
        ["acl:agentClass acl:AuthenticatedAgent", "acl:Read", "members"],
      ),
    );
    expect(await said(await http(`${FOLDER}.acl`), FOLDER)).toMatchObject({
      public: { own: ["read"], members: [] },
      authenticated: { own: [], members: ["read"] },
    });
  });

  test("access a folder gives anyway is not copied onto the item", async () => {
    rules.set(`${FOLDER}.acr`, acr(FOLDER, [bobReads], [bobReads]));
    const http = view();
    const bob = `acl:agent <${BOB}>`;
    await change(http, FILE, wac(FILE, ownerRule, [bob, "acl:Read"]));
    expect(Object.keys(await stored(FILE))).toEqual([OWNER]);
    await change(http, FILE, wac(FILE, ownerRule, [bob, "acl:Read, acl:Write"]));
    expect((await stored(FILE))[BOB]?.own).toEqual(expect.arrayContaining(["read", "write"]));
  });

  test("access a folder gives cannot be taken away on the item", async () => {
    rules.set(`${FOLDER}.acr`, acr(FOLDER, [bobReads], [bobReads]));
    const http = view();
    expect(await refusal(change(http, FILE, wac(FILE, ownerRule)))).toBe("inherited");
    const inner = `${FOLDER}inner/`;
    expect(
      await refusal(
        change(http, inner, wac(inner, ownerRule, [`acl:agent <${BOB}>`, "acl:Read", "own"])),
      ),
    ).toBe("inherited");
    expect(rules.has(`${FILE}.acr`)).toBe(false);
  });

  test("access taken away on a folder is not given back by a document read before", async () => {
    rules.set(`${FOLDER}.acr`, acr(FOLDER, [bobReads], [bobReads]));
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    const http = view();
    const etag = (await http(`${FILE}.acl`)).headers.get("etag") as string;
    rules.delete(`${FOLDER}.acr`);
    const headers = { "if-match": etag };
    const body = wac(FILE, ownerRule, [`acl:agent <${BOB}>`, "acl:Read"]);
    const put = await http(`${FILE}.acl`, { method: "PUT", headers, body });
    expect(put.status).toBe(412);
    expect((await http(`${FILE}.acl`, { method: "DELETE", headers })).status).toBe(412);
    expect(Object.keys(await stored(FILE))).toEqual([OWNER]);
  });

  test("a first document is refused when a folder changed since the rules were looked for", async () => {
    rules.set(`${FOLDER}.acr`, acr(FOLDER, [bobReads], [bobReads]));
    const http = view();
    expect((await http(`${FILE}.acl`)).status).toBe(404);
    rules.delete(`${FOLDER}.acr`);
    const headers = { "if-none-match": "*" };
    const body = wac(FILE, ownerRule, [`acl:agent <${BOB}>`, "acl:Read"]);
    const put = () => http(`${FILE}.acl`, { method: "PUT", headers, body });
    expect((await put()).status).toBe(412);
    expect(rules.has(`${FILE}.acr`)).toBe(false);
    await http(`${FILE}.acl`);
    expect((await put()).status).toBe(205);
    // Not looked for first: the condition alone says there are none.
    rules.delete(`${FILE}.acr`);
    const unread = view()(`${FILE}.acl`, { method: "PUT", headers, body: wac(FILE, ownerRule) });
    expect((await unread).status).toBe(205);
  });

  test("a validator the server answers a change with can be used for the next one", async () => {
    const http = createWacView({
      fetch: async (input, init) => {
        const response = await server(input, init);
        if (init?.method !== "PUT") return response;
        const etag = `"${String(init.body).length}"`;
        return new Response(null, { status: 204, headers: { etag } });
      },
      root: ROOT,
      publicFetch,
    });
    const body = wac(ROOT, ownerRule);
    const etag = (await change(http, ROOT, body)).headers.get("etag") as string;
    expect((await http(`${ROOT}.acl`)).headers.get("etag")).toBe(etag);
    const headers = { "if-match": etag };
    expect((await http(`${ROOT}.acl`, { method: "PUT", headers, body })).status).toBe(204);
  });

  test("a redirected access document is refused", async () => {
    let redirecting = "";
    const http = createWacView({
      fetch: async (input, init) => {
        if (init?.method !== redirecting) return server(input, init);
        expect(init.redirect).toBe("manual");
        return Object.defineProperty(new Response(null), "type", { value: "opaqueredirect" });
      },
      root: ROOT,
      publicFetch,
    });
    const etag = (await http(`${ROOT}.acl`)).headers.get("etag") as string;
    const headers = { "if-match": etag };
    for (const method of ["GET", "PUT", "DELETE"]) {
      redirecting = method;
      const body = method === "PUT" ? wac(ROOT, ownerRule) : null;
      expect(await refusal(http(`${ROOT}.acl`, { method, headers, body }))).toBe("unavailable");
    }
  });

  test("rules for a resource that does not exist yet are refused when nothing says where they go", async () => {
    missing.add(FILE);
    link = (url) => (url === FILE ? undefined : `<${url}.acr>; rel="acl"`);
    const http = view();
    const headers = { "if-none-match": "*" };
    const put = http(`${FILE}.acl`, { method: "PUT", headers, body: wac(FILE, ownerRule) });
    expect(await refusal(put)).toBe("unavailable");
    expect(requests.some((request) => request.startsWith("PUT"))).toBe(false);
  });

  test("only the version that was read can be replaced or removed", async () => {
    const http = view();
    const put = (headers: HeadersInit) =>
      http(`${ROOT}.acl`, { method: "PUT", headers, body: wac(ROOT, ownerRule) });
    expect(await refusal(put({ "if-match": '"1"' }))).toBe("stale");
    expect(await refusal(put({}))).toBe("stale");
    expect(await refusal(http(`${ROOT}.acl`, { method: "DELETE" }))).toBe("stale");
    const etag = (await http(`${ROOT}.acl`)).headers.get("etag") as string;
    const removed = await http(`${ROOT}.acl`, { method: "DELETE", headers: { "if-match": etag } });
    expect(removed.status).toBe(205);
    expect(rules.size).toBe(0);
  });

  test("anything but text, and any other method, is refused", async () => {
    const http = view();
    const body = new Blob([""]);
    expect(await refusal(http(`${ROOT}.acl`, { method: "PUT", body }))).toBe("unsupported");
    expect(await refusal(http(`${ROOT}.acl`, { method: "PATCH", body: "" }))).toBe("unsupported");
  });
});

describe("rules that WAC or ACP cannot state exactly are refused", () => {
  test.each([
    [
      "an application",
      control(`<${BOB}>`, "acl:Read", "; acp:allOf [ acp:client <https://app.example/> ]"),
    ],
    [
      "an issuer alone",
      "[ acp:apply [ acp:allow acl:Read; acp:anyOf [ acp:issuer <https://id.example/> ] ] ]",
    ],
    ["an exclusion", control("acp:PublicAgent", "acl:Read", `; acp:noneOf [ acp:agent <${BOB}> ]`)],
    ["a denial", `[ acp:apply [ acp:deny acl:Read; acp:anyOf [ acp:agent <${BOB}> ] ] ]`],
    ["another server's modes", control(`<${BOB}>`, "acp:Read")],
  ])("reading %s", async (_, rule) => {
    rules.set(`${FILE}.acr`, acr(FILE, [owner, rule]));
    expect(await refusal(view()(`${FILE}.acl`))).toBe("unsupported");
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    rules.set(`${FOLDER}.acr`, acr(FOLDER, [owner], [rule]));
    expect(await refusal(view()(`${FILE}.acl`))).toBe("unsupported");
  });

  test.each([
    ["a group", `acl:agentGroup <${ROOT}friends#us>`],
    ["an application's origin", `acl:agent <${BOB}>; acl:origin <https://app.example>`],
    ["an origin alone", "acl:origin <https://app.example>"],
  ])("writing %s", async (_, who) => {
    expect(await refusal(change(view(), FILE, wac(FILE, ownerRule, [who, "acl:Read"])))).toBe(
      "unsupported",
    );
    expect(rules.has(`${FILE}.acr`)).toBe(false);
  });

  test("writing something that is not RDF", async () => {
    expect(await refusal(change(view(), FILE, "<"))).toBe("unsupported");
  });
});

describe("rules that cannot be read are never taken for none", () => {
  test("a folder above that does not answer", async () => {
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    for (const failing of [`HEAD ${FOLDER}`, `GET ${FOLDER}.acr`]) {
      const http = createWacView({
        fetch: async (input, init) =>
          `${init?.method ?? "GET"} ${String(input)}` === failing
            ? new Response(null, { status: 403 })
            : server(input, init),
        root: ROOT,
        publicFetch,
      });
      expect(await refusal(http(`${FILE}.acl`))).toBe("unavailable");
    }
  });

  test("a resource that may not be looked at, with the server known or not", async () => {
    const http = view();
    for (const _ of ["not known yet", "known"]) {
      server.mockResolvedValueOnce(new Response(null, { status: 403 }));
      expect(await refusal(http(`${FILE}.acl`))).toBe("unavailable");
    }
  });

  test("a folder above that names no access document", async () => {
    link = (url) => (url === FOLDER ? undefined : `<${url}.acr>; rel="acl"`);
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    expect(await refusal(view()(`${FILE}.acl`))).toBe("unavailable");
  });

  test("no clear answer about the folders above the pod", async () => {
    stranger = 500;
    expect(await refusal(view()(`${ROOT}.acl`))).toBe("unavailable");
    publicFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await refusal(view()(`${ROOT}.acl`))).toBe("unavailable");
  });
});

test("only the view's own refusals are named", () => {
  expect(wacViewRefusal(new Error("other"))).toBeUndefined();
  expect(wacViewRefusal(null)).toBeUndefined();
});

describe("what the folders above give is asked once for readings close together", () => {
  const Sibling = `${FOLDER}other.txt`;
  /** Requests about the pod's own rules, and questions to the folders above it. */
  const asked = () => [
    requests.filter((request) => request === `GET ${ROOT}.acr`).length,
    publicFetch.mock.calls.length,
  ];
  const open = () => rules.set(`${ROOT}.acr`, acr(ROOT, [owner], [owner, bobReads]));
  const readers = async (http: typeof fetch, url = `${FILE}.acl`) =>
    (await (await http(url)).text()).includes(BOB);

  beforeEach(() => {
    rules.set(`${FILE}.acr`, acr(FILE, [owner]));
    rules.set(`${Sibling}.acr`, acr(Sibling, [owner]));
  });

  test("one after the other or at the same time", async () => {
    const http = view();
    await Promise.all([http(`${FILE}.acl`), http(`${Sibling}.acl`)]);
    await http(`${FILE}.acl`);
    expect(asked()).toEqual([1, 1]);
    // The resource's own rules are read every time.
    expect(requests.filter((request) => request === `GET ${FILE}.acr`)).toHaveLength(2);
    later();
    await http(`${FILE}.acl`);
    expect(asked()).toEqual([2, 2]);
  });

  test("another device's change is seen after two seconds, and by a write at once", async () => {
    const http = view();
    const etag = (await http(`${FILE}.acl`)).headers.get("etag") as string;
    open();
    expect(await readers(http)).toBe(false);
    const change = { "content-type": "text/turtle", "if-match": etag };
    const body = wac(FILE, ownerRule);
    for (const init of [{ method: "PUT", body }, { method: "DELETE" }])
      expect((await http(`${FILE}.acl`, { ...init, headers: change })).status).toBe(412);
    expect(rules.get(`${FILE}.acr`)).toBe(acr(FILE, [owner]));
    later();
    expect(await readers(http)).toBe(true);
  });

  test("a change through the view is seen at once", async () => {
    const http = view();
    expect(await readers(http)).toBe(false);
    const etag = (await http(`${ROOT}.acl`)).headers.get("etag") as string;
    const put = await http(`${ROOT}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": etag },
      body: wac(ROOT, ownerRule, [`acl:agent <${BOB}>`, "acl:Read"]),
    });
    expect(put.ok).toBe(true);
    expect(await readers(http)).toBe(true);
  });

  test.each([
    ["an access document written as it is", `${FOLDER}.acr`, "PUT"],
    ["a deleted folder", FOLDER, "DELETE"],
  ])("%s ends it too, also when the change fails", async (_, url, method) => {
    const http = view();
    await http(`${FILE}.acl`);
    await http(url, { method, body: method === "PUT" ? acr(FOLDER, [owner]) : null });
    await http(`${FILE}.acl`);
    expect(asked()).toEqual([2, 2]);
    server.mockRejectedValueOnce(new TypeError("offline"));
    await expect(http(url, { method })).rejects.toThrow("offline");
    await http(`${FILE}.acl`);
    expect(asked()).toEqual([3, 3]);
  });

  test("the first check after a save sees a folder shared meanwhile", async () => {
    const http = view();
    expect(await readers(http)).toBe(false);
    open();
    await http(FILE, { method: "PUT", body: "content" });
    expect(await readers(http)).toBe(true);
  });

  test("a write that went another way ends it, once the view is told", async () => {
    let writes = 0;
    const http = createWacView({ fetch: server, root: ROOT, publicFetch, changes: () => writes });
    expect(await readers(http)).toBe(false);
    open();
    expect(await readers(http)).toBe(false);
    writes++;
    expect(await readers(http)).toBe(true);
  });

  test("a clock set back does not make an old answer last", async () => {
    const http = view();
    expect(await readers(http)).toBe(false);
    open();
    clock -= 60_000;
    expect(await readers(http)).toBe(true);
    rules.set(`${ROOT}.acr`, acr(ROOT, [owner], [owner]));
    // An hour passed, but the clock says one second.
    clock += 1_000;
    running += 3_600_000;
    expect(await readers(http)).toBe(false);
  });

  test("nor does a device that slept", async () => {
    const http = view();
    expect(await readers(http)).toBe(false);
    open();
    clock += 3_600_000;
    expect(await readers(http)).toBe(true);
  });

  test("a check after a save never uses what was read while it was sent", async () => {
    const http = view();
    let save = () => {};
    server.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          save = () => resolve(new Response(null, { status: 205 }));
        }),
    );
    const saving = http(FILE, { method: "PUT", body: "content" });
    expect(await readers(http)).toBe(false);
    open();
    save();
    await saving;
    expect(await readers(http)).toBe(true);
  });

  test("a reading that was under way when the rules changed is not used again", async () => {
    const http = view();
    await http(`${FOLDER}.acl`);
    later();
    let answer = () => {};
    const waiting = new Promise<void>((resolve) => {
      answer = resolve;
    });
    publicFetch.mockImplementationOnce(async () => {
      await waiting;
      return new Response(null, { status: 401 });
    });
    const before = http(`${FILE}.acl`);
    await vi.waitFor(() => expect(publicFetch).toHaveBeenCalledTimes(2));
    await http(FOLDER, { method: "DELETE" });
    open();
    expect(await readers(http)).toBe(true);
    answer();
    await before;
    expect(await readers(http)).toBe(true);
  });

  test("a failure is not kept, and does not remove a newer answer", async () => {
    const http = view();
    publicFetch.mockRejectedValueOnce(new TypeError("offline"));
    await expect(http(`${FILE}.acl`)).rejects.toThrow("could not be read");
    expect((await http(`${FILE}.acl`)).status).toBe(200);
    later();
    let fail = (_: Error) => {};
    publicFetch.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    const old = expect(http(`${FILE}.acl`)).rejects.toThrow("could not be read");
    await vi.waitFor(() => expect(publicFetch).toHaveBeenCalledTimes(3));
    later();
    await http(`${FILE}.acl`);
    fail(new TypeError("offline"));
    await old;
    await http(`${FILE}.acl`);
    expect(publicFetch).toHaveBeenCalledTimes(4);
  });

  test("a caller that gives up stops waiting, and leaves the others their answer", async () => {
    const http = view();
    await http(FILE);
    let answer = () => {};
    publicFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(new Response(null, { status: 401 }));
        }),
    );
    const controller = new AbortController();
    const first = http(`${FILE}.acl`, { signal: controller.signal });
    const second = http(`${Sibling}.acl`);
    await vi.waitFor(() => expect(publicFetch).toHaveBeenCalled());
    controller.abort(new Error("gave up"));
    await expect(first).rejects.toThrow("gave up");
    answer();
    expect((await second).status).toBe(200);
    expect(asked()).toEqual([1, 1]);
    // Nothing is asked for a caller that had given up already.
    later();
    await expect(http(`${FILE}.acl`, { signal: controller.signal })).rejects.toThrow("gave up");
    expect(asked()).toEqual([1, 1]);
  });
});
