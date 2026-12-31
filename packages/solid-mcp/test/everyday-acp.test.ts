// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** Where the everyday tools may save on a pod whose access is managed by ACP. */
import { ownerPolicy, writeAcp } from "@jeswr/pod-access";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SolidMcpConfig } from "../src/auth.js";
import { hasOwnAccess, ownerAudience, sameInheritedAccess } from "../src/context-access.js";
import { requireNoOwnAccess } from "../src/everyday/writer.js";
import { createFetchPodPortWithHead } from "../src/pod-port.js";
import { connect, everydayPod, OWNER, ROOT, url } from "./everyday-pod.js";

const FRIEND = "https://friend.example/card#me";
const NOTE = url("notes/a.ttl");

/** Rules for a folder and what is in it, as Community Solid Server writes them. */
const rules = (path: string, who: readonly string[]) => `
@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix acp: <http://www.w3.org/ns/solid/acp#>.
<${url(path)}.acr#root> a acp:AccessControlResource; acp:resource <${url(path)}>;
  acp:accessControl <${url(path)}.acr#a>; acp:memberAccessControl <${url(path)}.acr#a>.
<${url(path)}.acr#a> a acp:AccessControl; acp:apply [ a acp:Policy; acp:allow acl:Read, acl:Write, acl:Control;
  acp:anyOf [ a acp:Matcher; acp:agent ${who.map((agent) => `<${agent}>`).join(", ")} ] ].`;

/** The same as Inrupt's server has them: who may change the rules is a rule of its own. */
const essRules = (who: readonly string[]) => `
@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix acp: <http://www.w3.org/ns/solid/acp#>.
<> a acp:AccessControlResource; acp:resource <${url("")}>;
  acp:accessControl <#a>; acp:memberAccessControl <#a>; acp:access <#p>; acp:memberAccess <#p>.
<#a> a acp:AccessControl; acp:apply <#p>.
<#p> a acp:Policy; acp:allow acl:Read, acl:Write; acp:allOf <#m>.
<#m> a acp:Matcher; acp:agent ${who.map((agent) => `<${agent}>`).join(", ")}.`;

/** A server that keeps documents in memory and advertises their rules the way CSS does. */
class Server {
  documents = new Map<string, string>();
  /** Say nothing about the rules of what is not there, as some servers do. */
  silent = false;
  suffix = ".acr";
  wacAllow = "";
  written: string[] = [];
  requests = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const at = request.url;
    if (request.method === "PUT") {
      if (this.documents.has(at) && request.headers.has("if-none-match"))
        return new Response(null, { status: 412 });
      this.documents.set(at, await request.text());
      this.written.push(at);
      return new Response(null, { status: 201, headers: { etag: '"1"' } });
    }
    if (request.method === "DELETE") {
      this.documents.delete(at);
      return new Response(null, { status: 204 });
    }
    const body =
      this.documents.get(at) ??
      (at.endsWith("/") && [...this.documents.keys()].some((key) => key.startsWith(at))
        ? ""
        : null);
    const headers = new Headers({ "content-type": "text/turtle", etag: '"1"' });
    if (!at.endsWith(this.suffix) && !(this.silent && body === null))
      headers.append("link", `<${at}${this.suffix}>; rel="acl"`);
    if (this.wacAllow && !at.endsWith(this.suffix)) headers.set("wac-allow", this.wacAllow);
    if (at === ROOT) headers.append("link", '<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
    const response = new Response(request.method === "HEAD" ? null : body, {
      status: body === null ? 404 : 200,
      headers,
    });
    Object.defineProperty(response, "url", { value: at });
    return response;
  });
}

let server: Server;
/** The folders above the pod keep the public out, as a CSS root that was closed does. */
const closed = async () => new Response(null, { status: 401 });
const port = (config: Partial<SolidMcpConfig> = {}) =>
  createFetchPodPortWithHead({
    podRoot: ROOT,
    webId: OWNER,
    readOnly: false,
    fetch: server.requests as typeof fetch,
    publicFetch: closed,
    ...config,
  });

beforeEach(() => {
  server = new Server();
  server.documents.set(url(".acr"), rules("", [OWNER]));
  server.documents.set(url("profile/card"), "");
});

describe("who can see a new item", () => {
  it.each([
    ["GET", url(".acr"), "another resource"],
    ["GET", `${NOTE}.acr`, "another resource"],
    ["GET", `${NOTE}.acr`, "redirected"],
    ["HEAD", ROOT, "another resource"],
  ])("refuses %s evidence for %s from %s", async (method, target, problem) => {
    server.documents.set(url("notes/"), "");
    const original = server.requests.getMockImplementation() as typeof fetch;
    let answered = false;
    server.requests.mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      const response = await original(input, init);
      if (request.url !== target || request.method !== method) return response;
      answered = true;
      return Object.defineProperties(new Response(response.body, response), {
        url: { value: problem === "redirected" ? target : url("other") },
        redirected: { value: problem === "redirected" },
      });
    });
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("unverifiable");
    expect(answered).toBe(true);
    expect(server.written).toEqual([]);
  });

  it("refuses an anonymous denial for another address", async () => {
    const publicFetch = async () =>
      Object.defineProperty(new Response(null, { status: 403 }), "url", { value: url("other") });
    expect(await ownerAudience(port({ publicFetch }), NOTE, OWNER)).toBe("unverifiable");
  });

  it("never treats unknown existence as a missing member", async () => {
    const pod = port();
    const head = pod.head;
    pod.head = async (at) => (at === NOTE ? {} : head(at));
    expect(await pod.audience(NOTE, OWNER)).toBe("unverifiable");
    expect(server.requests).not.toHaveBeenCalled();
  });

  it("bounds discovery even for an arbitrarily deep absent path", async () => {
    expect(await port().audience(url(`${"a/".repeat(80)}note`), OWNER)).toBe("unverifiable");
    expect(server.requests.mock.calls.length).toBeLessThanOrEqual(64);
  });

  it("shares the folder HEAD within one check and revalidates the next one", async () => {
    const folder = url("notes/");
    server.documents.set(folder, "");
    const pod = port();
    const heads = () =>
      server.requests.mock.calls
        .map(([input, init]) => new Request(input, init))
        .filter(({ method, url }) => method === "HEAD" && url === folder);
    expect(await pod.audience(NOTE, OWNER)).toBe("private");
    expect(heads()).toHaveLength(1);
    expect(heads()[0]?.cache).toBe("no-cache");
    server.documents.set(
      `${folder}.acr`,
      await writeAcp(ownerPolicy(FRIEND, true), folder, `${folder}.acr`),
    );
    expect(await pod.audience(NOTE, OWNER)).toBe("shared");
    expect(heads()).toHaveLength(2);
  });

  it("keeps the port's current HEAD decorator in front of the ACP check", async () => {
    const pod = port();
    const head = pod.head;
    pod.head = async (at) => ({ ...(await head(at)), aclError: true });
    expect(await pod.audience(NOTE, OWNER)).toBe("unverifiable");
    expect(server.requests).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['<a.ttl.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"', "private"],
    ['<other.acr>; rel="acl"', "unverifiable"],
    ['<other>; rel="http://www.w3.org/ns/solid/acp#accessControl"', "unverifiable"],
    [
      '<a.ttl.acl>; rel="acl", <a.ttl.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"',
      "unverifiable",
    ],
    [
      '<one>; rel="http://www.w3.org/ns/solid/acp#accessControl", <two>; rel="http://www.w3.org/ns/solid/acp#accessControl"',
      "unverifiable",
    ],
  ])("checks only the missing file's advertised rules when it sends %s", async (link, expected) => {
    server.documents.set(url("notes/"), "");
    const original = server.requests.getMockImplementation() as typeof fetch;
    server.requests.mockImplementation(async (input, init) => {
      const response = await original(input, init);
      if (new Request(input, init).url === NOTE) response.headers.set("link", link);
      return response;
    });
    expect(await port().audience(NOTE, OWNER)).toBe(expected);
    expect(server.written).toEqual([]);
  });

  it.each(["folder", "missing parent", "denied", "other address", "different link"])(
    "requires evidence for preset access on the whole missing path (%s)",
    async (kind) => {
      const folder = url("notes/");
      const item = kind === "missing parent" ? NOTE : folder;
      const preset = `${item}.acr`;
      const original = server.requests.getMockImplementation() as typeof fetch;
      const inspected: Request[] = [];
      server.requests.mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        if (request.url === preset) {
          inspected.push(request);
          if (kind === "denied") return new Response(null, { status: 403 });
          if (kind === "other address")
            return Object.defineProperty(new Response(null, { status: 404 }), "url", { value: url("other") });
          return new Response(await writeAcp(ownerPolicy(FRIEND, item.endsWith("/")), item, preset), {
            headers: { "content-type": "text/turtle", etag: '"1"' },
          });
        }
        const response = await original(input, init);
        if (request.url === item && kind === "different link")
          response.headers.set("link", '<other.acr>; rel="acl"');
        return response;
      });
      expect(await port().audience(item, OWNER)).toBe("unverifiable");
      if (kind !== "different link")
        expect(inspected).toMatchObject([{ method: "GET", cache: "no-cache", redirect: "manual" }]);
      expect(server.written).toEqual([]);
    },
  );

  it("checks a missing file's preset rules before trusting its private folder", async () => {
    server.documents.set(url("notes/"), "");
    expect(await port().audience(NOTE, OWNER)).toBe("private");
    server.documents.set(
      `${NOTE}.acr`,
      await writeAcp(ownerPolicy(FRIEND, false), NOTE, `${NOTE}.acr`),
    );
    expect(await port().audience(NOTE, OWNER)).toBe("unverifiable");
    server.documents.set(`${NOTE}.acr`, "unreadable");
    expect(await port().audience(NOTE, OWNER)).toBe("unverifiable");
    server.documents.delete(`${NOTE}.acr`);
    expect(await port().audience(NOTE, OWNER)).toBe("private");
    expect(server.written).toEqual([]);
  });

  it.each([
    false,
    true,
  ])("is judged by the nearest folder there is (silent: %s)", async (silent) => {
    server.silent = silent;
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("private");
    server.documents.set(url("notes/b.ttl"), "");
    server.documents.set(url("notes/.acr"), rules("notes/", [OWNER, FRIEND]));
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("shared");
    server.documents.set(NOTE, "");
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("shared");
  });

  it("stays unknown while the folders above the pod can't be asked, and is shared when they are open", async () => {
    expect(await ownerAudience(port({ publicFetch: undefined }), NOTE, OWNER)).toBe("unverifiable");
    const open = async () => new Response(null, { status: 404 });
    expect(await ownerAudience(port({ publicFetch: open }), NOTE, OWNER)).toBe("shared");
  });

  it("stays unknown without an owner, without readable rules, and for a port that can't say", async () => {
    expect(await port().audience(NOTE, "")).toBe("unverifiable");
    expect(await ownerAudience({ ...port(), audience: undefined as never }, NOTE, OWNER)).toBe(
      "unverifiable",
    );
    server.documents.set(url(".acr"), "not turtle");
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("unverifiable");
    server.documents.delete(url(".acr"));
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("unverifiable");
  });

  it("never lets the ACP check answer for WAC", async () => {
    server.suffix = ".acl";
    server.documents.delete(url(".acr"));
    server.documents.set(
      url(".acl"),
      `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <${ROOT}.acl#o> a acl:Authorization; acl:agent <${OWNER}>;
       acl:accessTo <${ROOT}>; acl:default <${ROOT}>; acl:mode acl:Read, acl:Write, acl:Control.`,
    );
    expect(await port().audience(NOTE, OWNER)).toBe("unverifiable");
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("private");
    // What says nothing about its access stays unknown on WAC, as it was.
    server.silent = true;
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("unverifiable");
  });

  it("knows the rules that Inrupt's server advertises", async () => {
    server.suffix = "?ext=acr";
    server.documents.delete(url(".acr"));
    server.documents.set(url("?ext=acr"), essRules([OWNER]));
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("private");
    server.documents.set(url("?ext=acr"), essRules([FRIEND]));
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("shared");
  });

  it("believes a pod that says the public can reach the item", async () => {
    server.documents.set(NOTE, "");
    server.wacAllow = 'user="read write", public="append"';
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("shared");
    expect(await port().audience(NOTE, OWNER)).toBe("unverifiable");
    server.wacAllow = "public=";
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("unverifiable");
    expect(await port().audience(NOTE, OWNER)).toBe("unverifiable");
    server.wacAllow = 'user="read write", public=""';
    expect(await ownerAudience(port(), NOTE, OWNER)).toBe("private");
  });

  it("does not take the public's word for a pod that shows no rules", async () => {
    server.documents.set(NOTE, "");
    const head = async (target: string) => ({
      ...(await port().head(target)),
      acl: undefined as never,
      wacAllow: 'public="read"',
    });
    expect(await ownerAudience({ ...port(), head }, NOTE, OWNER)).toBe("unverifiable");
  });

  it("asks nothing outside the pod with the owner's sign-in", async () => {
    await expect(
      (async () => port().audience("https://else.example/a", OWNER))(),
    ).rejects.toThrow();
    await port().audience(NOTE, OWNER);
    for (const [input] of server.requests.mock.calls)
      expect(new Request(input as string).url.startsWith(ROOT)).toBe(true);
  });
});

it("never takes the ACP way round a WAC lookup that failed", async () => {
  const pod = await everydayPod();
  await pod.put("notes/a.ttl", "");
  let failed = false;
  const flaky = {
    ...pod.port,
    read: async (...args: Parameters<typeof pod.port.read>) => {
      if (args[0].endsWith(".acl") && !failed) {
        failed = true;
        throw Object.assign(new Error("HTTP 503"), { status: 503 });
      }
      return pod.port.read(...args);
    },
  };
  await expect(requireNoOwnAccess(flaky, NOTE, "Notes")).rejects.toThrow(/could not confirm/);
  expect(failed).toBe(true);
});

describe("the tools", () => {
  it("save a private note, and take one back that was shared meanwhile", async () => {
    const { call, refuse } = await connect(port());
    await call("notes_add", { title: "Mine" });
    const before = server.written.length;
    const real = server.requests.getMockImplementation() as typeof fetch;
    server.requests.mockImplementation(async (input, init) => {
      const response = await real(input, init);
      if (new Request(input, init).method === "PUT")
        server.documents.set(url("notes/.acr"), rules("notes/", [OWNER, FRIEND]));
      return response;
    });
    expect(await refuse("notes_add", { title: "Secret" })).toMatch(/removed again/);
    const [saved] = server.written.slice(before).filter((at) => at.includes("secret"));
    expect(saved).toBeDefined();
    expect(server.documents.has(saved as string)).toBe(false);
    server.requests.mockImplementation(real as never);
    expect(await refuse("notes_add", { title: "Another" })).toMatch(/Other people can see/);
    await call("notes_add", { title: "For both of us", allowShared: true });
  });

  it("let an item move when only the owner can see it, and leave a shared one alone", async () => {
    server.documents.set(NOTE, "");
    expect(await hasOwnAccess(port(), NOTE)).toBe("acp");
    expect(await sameInheritedAccess(port(), NOTE, url("notes/b.ttl"))).toBe(false);
    await requireNoOwnAccess(port(), NOTE, "Notes");
    server.documents.set(`${NOTE}.acr`, rules("notes/a.ttl", [OWNER, FRIEND]));
    await expect(requireNoOwnAccess(port(), NOTE, "Notes")).rejects.toThrow(
      /Other people can see this/,
    );
    await expect(
      requireNoOwnAccess(port({ publicFetch: undefined }), NOTE, "Notes"),
    ).rejects.toThrow(/Other people can see this/);
    server.documents.delete(`${NOTE}.acr`);
    await expect(
      requireNoOwnAccess(port({ publicFetch: undefined }), NOTE, "Notes"),
    ).rejects.toThrow(/could not confirm who can see this/);
  });
});
