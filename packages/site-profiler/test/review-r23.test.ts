// AUTHORED-BY Claude Opus 5.6
// The profiler's browser boundary and its evidence rules, against two fictional local servers.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type Operation, SCHEMA } from "@jeswr/site-model";
import type { Browser, BrowserContext } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { crawl } from "../src/crawl.js";
import { performLogin, probeCandidates } from "../src/login.js";
import { addNavigationInputs } from "../src/navigation-inputs.js";
import { launchChromium } from "../src/profile.js";
import { Recorder } from "../src/recorder.js";
import { candidateFromScriptCall, clusterRequests } from "../src/templates.js";
import type { RecordedRequest } from "../src/types.js";
import { findProbeUrl, playwrightReplayer, type ReplayResponse, readable } from "../src/verify.js";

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
  return { context, recorder, page: await context.newPage() };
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

  it("checks every redirect within the site like a first request", async () => {
    pages.set("/", html('<a id="popup" target="_blank" rel="noopener" href="/end?popup">Open</a>'));
    pages.set("/end", (req, res) => to(`/logout?${req.url?.split("?")[1]}`)(req, res, ""));
    pages.set("/logout", html("<h1>Bye</h1>"));
    pages.set("/account/delete", html("<h1>Gone</h1>"));
    pages.set("/r", to("/account/delete"));
    const { page, recorder, context } = await recording();
    await page.goto(`${origin}/`);
    await page.click("#popup");
    await page.evaluate(() => fetch("/end?fetch").catch(() => {}));
    await settled(recorder);
    await expect(page.goto(`${origin}/r`)).rejects.toThrow();
    await recorder.flush();
    expect(hits.map((hit) => hit.url.split("?")[0])).toEqual(["/", "/end", "/end", "/r"]);
    expect([...recorder.refusedRedirects].sort()).toEqual([
      `GET ${origin}/account/delete`,
      `GET ${origin}/logout?fetch`,
      `GET ${origin}/logout?popup`,
    ]);
    // A demonstration does what the person asked for.
    recorder.phase = "demonstration";
    const next = await context.newPage();
    await next.goto(`${origin}/r`);
    expect(next.url()).toBe(`${origin}/account/delete`);
  });

  it("lets a popup's first navigation follow redirects within the site", async () => {
    pages.set("/", html('<a id="popup" target="_blank" href="/a">Open</a>'));
    pages.set("/a", to("/b?x=1&y=</script>"));
    pages.set("/b", to("/c"));
    pages.set("/c", html("<h1>Here</h1>"));
    const { page, recorder, context } = await recording();
    await page.goto(`${origin}/`);
    const popup = context.waitForEvent("page");
    await page.click("#popup");
    await (await popup).waitForURL(`${origin}/c`);
    await settled(recorder);
    const entries = recorder.trace.filter((r) => r.resourceType === "document").slice(1);
    expect(entries.map((r) => [new URL(r.url).pathname, r.status])).toEqual([
      ["/a", 302],
      ["/b", 302],
      ["/c", 200],
    ]);
    expect(entries[1]?.redirectedFrom).toBe(entries[0]?.seq);
    expect(entries[2]?.redirectedFrom).toBe(entries[1]?.seq);
    expect(entries[2]?.bodySample).toContain("Here");
  });

  it("keeps a stopped answer with the request that it belongs to", async () => {
    pages.set("/", html("<h1>Shop</h1>"));
    let first = true;
    pages.set("/x", (_req, res) => {
      if (first)
        first = false; // Never answered.
      else res.writeHead(302, { location: `${elsewhere}/x`, "set-cookie": "sid=1" }).end();
    });
    const { page, recorder, context } = await recording();
    const slow = await context.newPage();
    await Promise.all([page.goto(`${origin}/`), slow.goto(`${origin}/`)]);
    const send = () => void fetch("/x").catch(() => {});
    await slow.evaluate(send);
    await expect.poll(() => hits.filter((hit) => hit.url === "/x").length).toBe(1);
    await page.evaluate(send);
    await slow.goto(`${origin}/`);
    await settled(recorder);
    const [lost, stopped] = recorder.trace.filter((r) => r.url === `${origin}/x`);
    expect(lost).toMatchObject({ failed: true });
    expect(lost?.redirectedTo).toBeUndefined();
    expect(lost?.setCookieNames).toBeUndefined();
    expect(stopped).toMatchObject({ status: 302, redirectedTo: `${elsewhere}/x` });
  });

  it("moves on from a page whose response stays open", async () => {
    pages.set(
      "/",
      html('<a href="/open">Open</a><a href="/away">Away</a><a href="/next">Next</a>'),
    );
    pages.set("/open", (_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.write("<h1>Loading</h1>");
    });
    pages.set(
      "/away",
      to(() => `${elsewhere}/page`),
    );
    pages.set("/next", html("<h1>Next</h1>"));
    const context = await browser.newContext({ serviceWorkers: "block" });
    contexts.push(context);
    const recorder = new Recorder(origin);
    recorder.flushTimeoutMs = 60_000;
    await recorder.attach(context);
    const result = await crawl(context, recorder, {
      startUrl: `${origin}/`,
      maxPages: 10,
      navigationTimeoutMs: 700,
      networkIdleTimeoutMs: 100,
    });
    expect(result.pages.map((p) => new URL(p.finalUrl).pathname)).toEqual(["/", "/next"]);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0]).toContain("could not load");
    expect(result.warnings[1]).toContain(`left the site (${elsewhere})`);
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

  it.each([307, 308])("is not repeated by a redirect (%i)", async (status) => {
    pages.set("/", signIn(""));
    pages.set("/dispatch", to("/second", status));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(hits.filter((hit) => hit.method === "POST").map((hit) => hit.url)).toEqual([
      "/dispatch",
    ]);
    expect(login.success).toBe(false);
    expect(login.error).toContain("redirected");
  });

  it("is not used up by another request with the same credentials", async () => {
    const other = 'action: "remember", user: "alex", pw: "fixture-password"';
    pages.set(
      "/",
      signIn(
        `const form = document.querySelector("form");
         form.addEventListener("submit", (event) => {
           if (form.dataset.sent) return;
           event.preventDefault();
           form.dataset.sent = "yes";
           Promise.allSettled([
             fetch("/dispatch", { method: "POST", body: new URLSearchParams({ ${other} }) }),
             fetch("/dispatch", { method: "POST", headers: { "content-type": "application/json" },
               body: JSON.stringify({ ${other} }) }),
             fetch("/dispatch", { method: "POST", headers: { "content-type": "application/json" },
               body: JSON.stringify({ log: ["alex", "fixture-password"] }) }),
             frames[0].fetch("/dispatch", { method: "POST", body: new URLSearchParams(new FormData(form)) }),
           ]).then(() => form.requestSubmit());
         });`,
        '<iframe src="/frame"></iframe>',
      ),
    );
    pages.set("/frame", html("<p>Frame</p>"));
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login.error).toBeUndefined();
    expect(hits.filter((hit) => hit.method === "POST").map((hit) => hit.body)).toEqual([
      "action=login&user=alex&pw=fixture-password",
    ]);
  });

  it("says when the submission was not sent", async () => {
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.target.pw.value = "changed-by-the-page";
         });`,
      ),
    );
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login.error).toContain("was not sent");
    expect(hits.some((hit) => hit.method === "POST")).toBe(false);
  });

  it("settles a request whose body is nested deeply", async () => {
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.preventDefault();
           const deep = "[".repeat(50000) + "]".repeat(50000);
           fetch("/dispatch", { method: "POST", headers: { "content-type": "application/json" },
             body: '{"user":"alex","pin":"fixture-pin-1234","deep":' + deep + "}" })
             .catch(() => {}).finally(() => { location.href = "/done"; });
         });`,
      ),
    );
    pages.set("/done", html("<h1>Done</h1>"));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login.landedOn).toBe(`${origin}/done`);
    expect(hits.some((hit) => hit.method === "POST")).toBe(false);
    expect(recorder.trace.map((r) => r.postData).join()).not.toContain("fixture-pin-1234");
  });
});

it("does not take a broken response for an answer", async () => {
  pages.set("/", html("<h1>Shop</h1>"));
  pages.set("/save", (_req, res) => {
    res.writeHead(200, { "content-type": "application/json", "content-length": "100" });
    res.write('{"id":');
    setTimeout(() => res.destroy(), 50);
  });
  const { page, recorder } = await recording("demonstration");
  await page.goto(`${origin}/`);
  await page.evaluate(() =>
    fetch("/save", { method: "POST" })
      .then((r) => r.text())
      .catch(() => {}),
  );
  await settled(recorder);
  const save = recorder.trace.find((r) => r.url.endsWith("/save"));
  expect(save).toMatchObject({ failed: true });
  expect(save?.status).toBeUndefined();
  expect(save?.completedAt).toBeDefined();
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

  it("remembers and does not learn them from links that nobody visited", async () => {
    const page = {
      url: `${origin}/list`,
      html: `<a rel="next" href="/list?page=2&amp;sid=${key}">Next</a>
        <script>const api = "/api/items?api_key=${key}-script"; const token = token || 1;</script>`,
    };
    const { recorder } = await recording();
    recorder.responseBody(page.html, {
      ...page,
      contentType: "text/html",
      resourceType: "document",
    });
    expect(recorder.finalSecrets([]).has(key)).toBe(true);
    expect(recorder.finalSecrets([]).has(`${key}-script`)).toBe(true);
    const list: RecordedRequest = {
      seq: 0,
      phase: "crawl",
      method: "GET",
      url: page.url,
      resourceType: "document",
      requestHeaders: {},
      cookieNames: [],
      status: 200,
    };
    const [candidate] = clusterRequests([list], origin, new Set(), new Map());
    if (!candidate) throw new Error("no candidate");
    expect(addNavigationInputs(candidate, [page]).params.map((p) => p.name)).toEqual(["page"]);
    const script = candidateFromScriptCall({
      scriptUrl: `${origin}/app.js`,
      method: "GET",
      urlPattern: `${origin}/api/items?api_key=${key}&q={q}`,
      headers: {},
      csrf: [],
      bodyKeys: [],
    });
    expect(script?.urlTemplate).toBe(`${origin}/api/items{?q}`);
  });

  it("remembers the address of a replay that fails", async () => {
    const { context, recorder } = await recording();
    const replayer = playwrightReplayer(context, recorder, "probe");
    const unreachable = replayer.get(`${origin}/api?api_key=${key}`, {
      signedIn: true,
      authorize: async () => {
        throw new Error("fixture failure");
      },
    });
    await expect(unreachable).rejects.toThrow("fixture failure");
    expect(recorder.finalSecrets([]).has(key)).toBe(true);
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
    answer({ message: "Your session has expired. Please start again." }),
    answer({ error: { message: "You have been logged out" }, items: [{ id: "1" }] }),
    answer("<main><h1>Your session has ended</h1><p>Goodbye.</p></main>", "text/html"),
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
      ["html", answer("<main><h1>How a session ended</h1></main>", "text/html")],
      ["json", answer({ message: "Welcome", name: "Session ended early" })],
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
