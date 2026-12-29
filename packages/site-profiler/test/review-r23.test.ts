// AUTHORED-BY Claude Opus 5.6
// The profiler's browser boundary and its evidence rules, against two fictional local servers.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type Operation, SCHEMA } from "@jeswr/site-model";
import type { Browser, BrowserContext } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { performLogin, probeCandidates } from "../src/login.js";
import { launchChromium } from "../src/profile.js";
import { Recorder } from "../src/recorder.js";
import { clusterRequests } from "../src/templates.js";
import type { RecordedRequest } from "../src/types.js";
import { findProbeUrl, type ReplayResponse, readable } from "../src/verify.js";

type Page = (req: IncomingMessage, res: ServerResponse, body: string) => void;
let browser: Browser;
let site: Server;
let other: Server;
let origin: string;
let elsewhere: string;
const pages = new Map<string, Page>();
let hits: { method: string; url: string; body: string }[] = [];
let outside: string[] = [];
const contexts: BrowserContext[] = [];

const listen = (server: Server) =>
  new Promise<string>((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    );
  });
const html =
  (body: string): Page =>
  (_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(body);
  };
const to =
  (location: string | (() => string), status = 302): Page =>
  (_req, res) => {
    res.writeHead(status, { location: typeof location === "string" ? location : location() });
    res.end();
  };

beforeAll(async () => {
  site = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      hits.push({ method: req.method ?? "", url: req.url ?? "", body });
      const page = pages.get(new URL(req.url ?? "/", "http://site.test").pathname);
      if (page) page(req, res, body);
      else res.writeHead(404).end();
    });
  });
  other = createServer((req, res) => {
    outside.push(`${req.method} ${req.url}`);
    res.setHeader("access-control-allow-origin", "*");
    res.end("elsewhere");
  });
  [origin, elsewhere] = await Promise.all([listen(site), listen(other)]);
  browser = await launchChromium();
});
afterEach(async () => {
  await Promise.all(contexts.splice(0).map((context) => context.close()));
  pages.clear();
  hits = [];
  outside = [];
});
afterAll(async () => {
  await browser?.close();
  site?.close();
  other?.close();
});
async function recording(phase: Recorder["phase"] = "crawl") {
  const context = await browser.newContext({ serviceWorkers: "block" });
  contexts.push(context);
  const recorder = new Recorder(origin);
  recorder.phase = phase;
  await recorder.attach(context);
  return { context, recorder, page: await recorder.newPage(context) };
}
const settled = async (recorder: Recorder) => {
  await new Promise((resolve) => setTimeout(resolve, 400));
  await recorder.flush();
};

describe("the site's origin", () => {
  it("sends no page, resource or redirect to another origin", async () => {
    pages.set(
      "/",
      html(`<img src="${elsewhere}/image"><iframe src="${elsewhere}/frame"></iframe>
        <img src="/away?image"><iframe src="/away?frame"></iframe>
        <a id="popup" target="_blank" rel="noopener" href="/away?popup">Open</a>
        <a id="hops" target="_blank" rel="noopener" href="/twice?popup">Open</a>
        <script>
          fetch("${elsewhere}/fetch").catch(() => {});
          fetch("/away?fetch").catch(() => {});
          fetch("/twice?fetch").catch(() => {});
          new Worker("/worker.js");
          new WebSocket("${elsewhere.replace("http", "ws")}/socket");
        </script>`),
    );
    pages.set("/worker.js", (_req, res) => {
      res.setHeader("content-type", "text/javascript");
      res.end('fetch("/away?worker").catch(() => {})');
    });
    pages.set("/twice", (req, res) => to(`/away?${req.url?.split("?")[1]}`)(req, res, ""));
    pages.set("/away", (req, res) => to(`${elsewhere}${req.url}`)(req, res, ""));
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    await page.click("#popup");
    await page.click("#hops");
    await settled(recorder);
    await expect(page.goto(`${origin}/away?page`)).rejects.toThrow();
    await expect(page.goto(`${elsewhere}/page`)).rejects.toThrow();
    await settled(recorder);
    expect(outside).toEqual([]);
    expect(hits.map((hit) => hit.url)).toEqual(
      expect.arrayContaining(["/away?worker", "/away?fetch", "/away?popup", "/away?page"]),
    );
    expect([...recorder.otherOrigins]).toEqual([elsewhere]);
    // What the site answered is still evidence.
    expect(recorder.trace.find((r) => r.url === `${origin}/away?page`)).toMatchObject({
      status: 302,
      redirectedTo: `${elsewhere}/away?page`,
    });
    expect(recorder.trace.some((r) => r.url.startsWith(elsewhere))).toBe(false);
  });

  it("follows redirects within the site", async () => {
    pages.set("/a", to("/b"));
    pages.set("/b", to("/c"));
    pages.set("/c", html("<h1>Here</h1>"));
    const { page, recorder } = await recording();
    await page.goto(`${origin}/a`);
    await recorder.flush();
    expect(page.url()).toBe(`${origin}/c`);
    expect(recorder.trace.map((r) => [new URL(r.url).pathname, r.status])).toEqual([
      ["/a", 302],
      ["/b", 302],
      ["/c", 200],
    ]);
  });

  it("does not fill a password in when the sign-in page leaves the site", async () => {
    pages.set(
      "/",
      to(() => `${elsewhere}/form`),
    );
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, {
      username: "alex",
      password: "fixture-password",
    });
    expect(login.success).toBe(false);
    expect(login.error).toBeTruthy();
    expect(outside).toEqual([]);
    expect(hits.every((hit) => hit.method === "GET")).toBe(true);
  });
});

describe("the sign-in submission", () => {
  const signIn = (script: string, extra = "") =>
    html(`<form method="post" action="/dispatch"><input type="hidden" name="action" value="login">
      <input name="user"><input type="password" name="pw"><button>Sign in</button></form>${extra}
      <script>${script}</script>`);
  const credentials = { username: "alex", password: "fixture-password" };
  const dispatch: Page = (_req, res, body) => {
    if (body.includes("action=login"))
      res.writeHead(303, { location: "/home", "set-cookie": "sid=fixture-session; Path=/" });
    res.end();
  };

  it("lets only the credentials' own form submission out", async () => {
    pages.set(
      "/",
      signIn(
        `const save = (body) => fetch("/dispatch", { method: "POST", body: new URLSearchParams(body) }).catch(() => {});
         save({ action: "preferences", theme: "dark" });
         document.querySelector("form").addEventListener("submit", () => {
           save({ action: "preferences", user: "alex" });
           fetch("/account/delete").catch(() => {});
         });`,
      ),
    );
    pages.set("/dispatch", dispatch);
    pages.set(
      "/home",
      html(`<h1>Welcome</h1><script>
        fetch("/dispatch", { method: "POST", body: new URLSearchParams({ action: "seen", user: "alex" }) }).catch(() => {});
      </script>`),
    );
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login).toMatchObject({ success: true, sessionCookies: ["sid"] });
    expect(hits.filter((hit) => hit.method === "POST").map((hit) => hit.body)).toEqual([
      "action=login&user=alex&pw=fixture-password",
    ]);
    expect(hits.some((hit) => hit.url === "/account/delete")).toBe(false);
  });

  it("sends the submission once", async () => {
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.preventDefault();
           const body = new URLSearchParams(new FormData(event.target));
           const send = () => fetch("/dispatch", { method: "POST", body });
           send().then(send).catch(() => {}).finally(() => { location.href = "/home"; });
         });`,
      ),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
    expect(hits.filter((hit) => hit.method === "POST")).toHaveLength(1);
  });

  it("accepts a JSON submission of the same credentials", async () => {
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.preventDefault();
           const form = event.target;
           fetch("/dispatch", { method: "POST", headers: { "content-type": "application/json" },
             body: JSON.stringify({ login: { name: form.user.value, secret: form.pw.value } }) })
             .finally(() => { location.href = "/home"; });
         });`,
      ),
    );
    pages.set("/dispatch", (_req, res) => {
      res.setHeader("set-cookie", "sid=fixture-session; Path=/");
      res.end("{}");
    });
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
  });
});

it("stamps completion when the response body ended", async () => {
  let finish = () => {};
  pages.set("/", html("<h1>Shop</h1>"));
  pages.set("/save", (_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.write("saving");
    finish = () => res.end("saved");
  });
  pages.set("/read", (_req, res) => res.end("old"));
  const { page, recorder } = await recording("demonstration");
  await page.goto(`${origin}/`);
  await page.evaluate(async () => {
    const save = fetch("/save", { method: "POST" });
    await save;
    await (await fetch("/read")).text();
  });
  const save = recorder.trace.find((r) => r.url.endsWith("/save"));
  const read = recorder.trace.find((r) => r.url.endsWith("/read"));
  expect(save?.completedAt).toBeUndefined();
  finish();
  await settled(recorder);
  expect(save?.completedAt).toBeGreaterThan(read?.seq ?? Number.POSITIVE_INFINITY);
});

describe("credentials in addresses", () => {
  const key = "fixture-url-credential-1234";
  it("remembers and does not learn them", async () => {
    pages.set("/start", to(`/home?access_token=${key}&view=list#id_token=${key}-fragment`));
    pages.set("/home", (_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end('{"items":[{"id":"1"}]}');
    });
    const { page, recorder } = await recording();
    await page.goto(`${origin}/start`);
    await recorder.flush();
    expect(recorder.secrets.has(key)).toBe(true);
    expect(recorder.secrets.has(`${key}-fragment`)).toBe(true);
    expect(recorder.finalSecrets([]).has(key)).toBe(true);
    const candidate = clusterRequests(recorder.trace, origin, new Set(), new Map()).find((c) =>
      c.urlTemplate.includes("/home"),
    );
    expect(candidate?.params.map((p) => p.name)).toEqual(["view"]);
    expect(candidate?.urlTemplate).toBe(`${origin}/home{?view}`);
  });

  it("keeps ordinary parameters whose names only look similar", () => {
    const sample = (query: string): RecordedRequest => ({
      seq: 0,
      phase: "crawl",
      method: "GET",
      url: `${origin}/items?${query}`,
      resourceType: "xhr",
      requestHeaders: {},
      cookieNames: [],
      status: 200,
    });
    const names = (query: string) =>
      clusterRequests([sample(query)], origin, new Set(), new Map())[0]?.params.map((p) => p.name);
    expect(names("author=5&pageToken=abc&next_page_token=x&code=A1&passenger=2")).toHaveLength(5);
    for (const name of ["api_key", "apiKey", "token", "sessionId", "auth", "X-Amz-Signature"])
      expect(names(`${name}=${key}`), name).toEqual([]);
  });

  it("never proposes them as a session probe", () => {
    const landedOn = `${origin}/home?access_token=${key}`;
    const observation = { success: true, loginPageUrl: `${origin}/login`, sessionCookies: [] };
    expect(probeCandidates({ ...observation, landedOn }, [])).toEqual([]);
    expect(probeCandidates({ ...observation, landedOn: `${origin}/home` }, [])).toHaveLength(1);
  });
});

describe("a signed-in read", () => {
  const answer = (body: unknown, contentType = "application/json"): ReplayResponse => ({
    status: 200,
    contentType,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const refused: ReplayResponse = { status: 302, body: "", location: "/login" };
  const expired = [
    answer({ sessionExpired: true, loginUrl: "/login" }),
    answer({ sessionExpired: true, loginUrl: "/login" }, "text/html"),
    answer({ authenticated: false }),
    answer({ redirect: "/login" }),
    answer(
      '<main><form action="/login"><input type="password" name="pw"></form></main>',
      "text/html",
    ),
  ];
  const operation = (format?: "html" | "json"): Operation => ({
    id: "urn:read",
    label: "Account",
    actionType: `${SCHEMA}ViewAction`,
    effect: "read",
    session: "signed-in",
    provenance: { method: "crawl", learnedAt: "2026-12-29", confidence: 1, derivedFrom: [] },
    inputs: [],
    request: { method: "GET", urlTemplate: "https://shop.test/account" },
    ...(format ? { extraction: { format, itemType: `${SCHEMA}Person`, fields: [] } } : {}),
  });

  it.each(expired)("is not proved by an answer that says the session ended (%j)", async (body) => {
    const probe = await findProbeUrl(["https://shop.test/account"], {
      get: async (_url, { signedIn }) => (signedIn ? body : refused),
    });
    expect(probe).toBeUndefined();
    for (const format of ["html", "json", undefined] as const)
      expect(readable(operation(format), body), format).toBe(false);
  });

  it("is proved by an ordinary answer", async () => {
    for (const [format, body] of [
      ["html", answer("<main><h1>Your account</h1></main>", "text/html")],
      ["json", answer({ sessionExpired: false, items: [] })],
      [undefined, answer({ name: "Alex" })],
    ] as const) {
      expect(readable(operation(format), body), format).toBe(true);
      const probe = await findProbeUrl(["https://shop.test/account"], {
        get: async (_url, { signedIn }) => (signedIn ? body : refused),
      });
      expect(probe).toBe("https://shop.test/account");
    }
  });
});
