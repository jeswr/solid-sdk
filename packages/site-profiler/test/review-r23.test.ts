// AUTHORED-BY Claude Opus 5.6
// The profiler's browser boundary and its evidence rules, against two fictional local servers.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { type Operation, SCHEMA } from "@jeswr/site-model";
import type { Browser, BrowserContext, Request } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { crawl } from "../src/crawl.js";
import { addFilterInputs } from "../src/filters.js";
import { parseForms, signInSignature } from "../src/forms.js";
import { performLogin, probeCandidates } from "../src/login.js";
import { addNavigationInputs } from "../src/navigation-inputs.js";
import { launchChromium, profileSite } from "../src/profile.js";
import { Recorder } from "../src/recorder.js";
import { analyseScripts } from "../src/scripts.js";
import { discoverCredentialSources, discoverSessionTokens } from "../src/session-tokens.js";
import { SiteGuard } from "../src/site-guard.js";
import { candidateFromForm, candidateFromScriptCall, clusterRequests } from "../src/templates.js";
import type { FormInfo, RecordedRequest } from "../src/types.js";
import { isCredentialParam, linkedCredentials, urlCredentials } from "../src/url-credentials.js";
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
      expect.arrayContaining(["/away?worker", "/away?fetch", "/away?image", "/away?page"]),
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
    pages.set("/", html("<h1>Shop</h1>"));
    pages.set("/end", (req, res) => to(`/logout?${req.url?.split("?")[1]}`)(req, res, ""));
    pages.set("/logout", html("<h1>Bye</h1>"));
    pages.set("/account/delete", html("<h1>Gone</h1>"));
    pages.set("/r", to("/account/delete"));
    const { page, recorder, context } = await recording();
    await page.goto(`${origin}/`);
    await page.evaluate(() => {
      new Image().src = "/end?image";
      new Image().src = "/logout?direct";
      return fetch("/end?fetch").catch(() => {});
    });
    await settled(recorder);
    await expect(page.goto(`${origin}/r`)).rejects.toThrow();
    await recorder.flush();
    expect(hits.map((hit) => hit.url.split("?")[0])).toEqual(["/", "/end", "/end", "/r"]);
    expect([...recorder.refusedRedirects].sort()).toEqual([
      `GET ${origin}/account/delete`,
      `GET ${origin}/logout?fetch`,
      `GET ${origin}/logout?image`,
    ]);
    // A demonstration does what the person asked for.
    recorder.phase = "demonstration";
    const next = await context.newPage();
    await next.goto(`${origin}/r`);
    expect(next.url()).toBe(`${origin}/account/delete`);
  });

  it.each([
    "crawl",
    "demonstration",
  ] as const)("closes the pages that the site opens (%s)", async (phase) => {
    pages.set(
      "/",
      html(`<a id="link" target="_blank" href="/a?link">Open</a>
        <form method="post" action="/a?form" target="_blank"><button>Send</button></form>`),
    );
    pages.set("/a", html("<h1>Here</h1>"));
    const { page, recorder, context } = await recording(phase);
    await page.goto(`${origin}/`);
    await page.click("#link");
    await page.click("button");
    await page.evaluate(() => {
      window.open("/a?script");
      const blank = window.open("");
      blank?.document.write('<img src="/a?written">');
    });
    await settled(recorder);
    expect(hits.map((hit) => hit.url)).toEqual(["/"]);
    expect(recorder.popups).toBe(4);
    expect(context.pages()).toEqual([page]);
    // The page that opened them is still recorded.
    await page.goto(`${origin}/a`);
    expect(page.url()).toBe(`${origin}/a`);
  });

  it("covers sandboxed frames, workers and requests that need no page", async () => {
    pages.set(
      "/",
      html(`<iframe sandbox="allow-scripts" src="/away?sandbox"></iframe>
        <iframe sandbox="allow-scripts" src="/frame"></iframe>
        <iframe src="/plain"></iframe>
        <a id="ping" href="#here" ping="/away?ping">Here</a>
        <script>
          navigator.sendBeacon("/save?beacon", "x");
          try { new SharedWorker("/worker.js"); } catch {}
        </script>`),
    );
    const requests = (from: string) =>
      `fetch("/away?${from}", { mode: "no-cors" }).catch(() => {});
       fetch("/save?${from}", { method: "POST", mode: "no-cors" }).catch(() => {});
       fetch("${elsewhere}/${from}", { mode: "no-cors" }).catch(() => {});`;
    pages.set("/frame", html(`<script>${requests("frame")}</script>`));
    pages.set("/plain", html(`<script>${requests("plain")}</script>`));
    pages.set("/worker.js", (_req, res) => {
      res.setHeader("content-type", "text/javascript");
      res.end(requests("shared"));
    });
    pages.set("/away", (req, res) => to(`${elsewhere}${req.url}`)(req, res, ""));
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    await page.click("#ping");
    await settled(recorder);
    expect(outside).toEqual([]);
    expect(hits.filter((hit) => hit.method !== "GET")).toEqual([]);
    expect(hits.map((hit) => hit.url)).toEqual(expect.arrayContaining(["/frame", "/away?plain"]));
  });

  it("connects no WebSocket, from any frame", async () => {
    const sockets: string[] = [];
    site.on("upgrade", (req, socket) => {
      sockets.push(req.url ?? "");
      socket.destroy();
    });
    const open = (from: string) =>
      `new WebSocket("${origin.replace("http", "ws")}/socket?${from}")`;
    pages.set(
      "/",
      html(`<script>${open("page")}</script>
        <iframe sandbox="allow-scripts" srcdoc='<script>${open("frame")}</script>'></iframe>`),
    );
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    await settled(recorder);
    site.removeAllListeners("upgrade");
    expect(sockets).toEqual([]);
    expect(outside).toEqual([]);
  });

  it("connects no WebSocket from an ordinary page's workers, and lets the worker use the site", async () => {
    const sockets: string[] = [];
    site.on("upgrade", (req, socket) => {
      sockets.push(req.url ?? "");
      socket.destroy();
    });
    const work = (from: string) =>
      `try { new WebSocket("${origin.replace("http", "ws")}/socket?${from}"); } catch {}
       fetch("${origin}/data?${from}", { mode: "no-cors" }).catch(() => {});`;
    const script =
      (text: string): Page =>
      (_req, res) => {
        res.setHeader("content-type", "text/javascript");
        res.end(text);
      };
    pages.set("/worker.js", script(`${work("file")} try { new Worker("/inner.js"); } catch {}`));
    pages.set("/inner.js", script(work("inner")));
    pages.set("/data", html("ok"));
    const start = `
      new Worker("/worker.js");
      new Worker(URL.createObjectURL(new Blob([${JSON.stringify(work("blob"))}])));
      new Worker("data:text/javascript," + encodeURIComponent(${JSON.stringify(work("data"))}));`;
    pages.set("/", html(`<script>${start}</script><iframe src="/frame"></iframe>`));
    pages.set("/frame", html(`<script>${start}</script>`));
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    await settled(recorder);
    site.removeAllListeners("upgrade");
    expect(sockets).toEqual([]);
    expect(hits.map((hit) => hit.url)).toEqual(
      expect.arrayContaining(["/data?file", "/data?blob", "/data?data"]),
    );
    expect(recorder.workers).toBeGreaterThanOrEqual(6);
    // The site's page is the one that the site made.
    expect(await page.locator("meta[http-equiv]").count()).toBe(0);
  });

  it("runs a worker whose answer has an unusual status", async () => {
    pages.set("/worker.js", (_req, res) => {
      res.writeHead(299, "", { "content-type": "text/javascript" });
      res.end('fetch("/data?odd").catch(() => {})');
    });
    pages.set("/data", html("ok"));
    pages.set("/", html('<script>new Worker("/worker.js")</script>'));
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    await settled(recorder);
    expect(hits.map((hit) => hit.url)).toContain("/data?odd");
    expect(recorder.incomplete).toBeFalsy();
  });

  it("gives no document WebRTC or WebTransport", async () => {
    pages.set(
      "/",
      html(`<script>
        const kinds = (scope) => [scope.RTCPeerConnection, scope.webkitRTCPeerConnection, scope.WebTransport].map((k) => typeof k);
        const frame = document.createElement("iframe");
        document.documentElement.append(frame);
        window.found = [...kinds(window), ...kinds(frame.contentWindow)];
      </script>`),
    );
    const { page } = await recording();
    await page.goto(`${origin}/`);
    const found = await page.evaluate(() => (globalThis as unknown as { found: string[] }).found);
    expect(found).toEqual(Array(6).fill("undefined"));
  });

  it("loads only the document of a sandbox, and all of a frame with the site's origin", async () => {
    const child = (name: string) => html(`<img src="/image?${name}"><h1>${name}</h1>`);
    pages.set(
      "/",
      html(`<iframe sandbox="allow-scripts" srcdoc='<img src="/image?srcdoc">'></iframe>
        <iframe sandbox src="/opaque"></iframe>
        <iframe sandbox="allow-scripts allow-same-origin" src="/same"></iframe>`),
    );
    pages.set("/opaque", child("opaque"));
    pages.set("/same", child("same"));
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    await settled(recorder);
    const urls = hits.map((hit) => hit.url);
    expect(urls).toEqual(expect.arrayContaining(["/opaque", "/same", "/image?same"]));
    expect(urls).not.toContain("/image?opaque");
    expect(urls).not.toContain("/image?srcdoc");
  });

  it("remembers a sandbox when an earlier check of the frame ends later", async () => {
    const guard = new SiteGuard({} as BrowserContext, origin, {
      refuses: () => false,
      redirected: () => {},
    });
    const answers: ((sandboxed: boolean) => void)[] = [];
    Object.assign(guard, {
      fromPopup: () => false,
      runsApart: async () => false,
      inSandbox: () => new Promise<boolean>((resolve) => answers.push(resolve)),
    });
    const frame = { parentFrame: () => ({}), url: () => `${origin}/frame` };
    const request = (navigation: boolean) =>
      ({ frame: () => frame, isNavigationRequest: () => navigation }) as unknown as Request;
    const checks = [guard.covers(request(true)), guard.covers(request(true))];
    answers[1]?.(true);
    await checks[1];
    answers[0]?.(false);
    await checks[0];
    expect(await guard.covers(request(false))).toBe(false);
  });

  it("checks the whole address of its own requests", async () => {
    const { recorder } = await recording();
    const url = `${origin}/orders/cancel.xml`;
    expect(recorder.refuses({ method: "GET", url })).toBe(false);
    expect(recorder.refusesOwn(url)).toBe(true);
    recorder.phase = "demonstration";
    expect(recorder.refusesOwn(url)).toBe(true);
    expect(recorder.refusesOwn(`${origin}/orders/42.xml`)).toBe(false);
  });

  it("loads nothing for a frame whose document has no address", async () => {
    const image = (name: string) => `<img src="/image?${name}">`;
    pages.set(
      "/",
      html(`<iframe id="late" sandbox="allow-scripts allow-same-origin" srcdoc="<p>Hello</p>"></iframe>
        <iframe srcdoc='${image("srcdoc")}'></iframe><iframe id="blank"></iframe>
        <iframe id="moved" sandbox="allow-scripts" src="/moved"></iframe>
        <script>onload = () => {
          blank.contentDocument.body.innerHTML = '${image("blank")}';
          late.removeAttribute("sandbox");
          late.contentDocument.body.innerHTML = '${image("late")}';
          moved.removeAttribute("sandbox");
          moved.contentWindow.postMessage("go", "*");
        }</script>`),
    );
    pages.set(
      "/moved",
      html(`<script>onmessage = () => { new Image().src = "/image?moved"; }</script>`),
    );
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    await settled(recorder);
    const urls = hits.map((hit) => hit.url);
    expect(urls).toContain("/moved");
    expect(urls.filter((url) => url.startsWith("/image"))).toEqual([]);
  });

  it("checks the address of a replay as it is sent", async () => {
    const { context, recorder } = await recording();
    const replayer = playwrightReplayer(context, recorder, "verify");
    for (const signedIn of [true, false])
      await expect(replayer.get(`${origin}/pixel.gif?q=logout`, { signedIn })).rejects.toThrow();
    expect(hits).toEqual([]);
  });

  it("keeps the request of a new tab out of the trace", async () => {
    pages.set("/", html('<a target="_blank" href="/tab">Open</a>'));
    pages.set("/tab", html("<h1>Tab</h1>"));
    const { page, recorder } = await recording("demonstration");
    await page.goto(`${origin}/`);
    await page.click("a");
    await settled(recorder);
    expect(recorder.trace.map((r) => new URL(r.url).pathname)).toEqual(["/"]);
    expect(recorder.popups).toBe(1);
    expect(hits.map((hit) => hit.url)).toEqual(["/"]);
  });

  it("checks the query of an address that looks like a file", async () => {
    pages.set(
      "/",
      html(`<img src="/pixel.gif?action=logout"><img src="/away"><img src="/icons/delete.png">`),
    );
    pages.set("/away", to("/pixel.gif?action=logout&from=away"));
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    await settled(recorder);
    const urls = hits.map((hit) => hit.url);
    expect(urls.filter((url) => url.startsWith("/pixel.gif"))).toEqual([]);
    expect(urls).toContain("/icons/delete.png");
  });

  it("settles a redirect that names no address", async () => {
    pages.set("/", to("http://[bad"));
    const { page, recorder } = await recording();
    await expect(page.goto(`${origin}/`, { timeout: 5_000 })).rejects.toThrow(/ERR_/);
    await recorder.flush();
    expect(recorder.trace).toHaveLength(1);
  });

  it("leaves out stopped answers that it can't tell apart", async () => {
    const key = "fixture-url-credential-5678";
    const answers: ServerResponse[] = [];
    let direct = false;
    pages.set("/", html("<h1>Shop</h1>"));
    pages.set("/x", (_req, res) => {
      const answer = () => res.writeHead(302, { location: `/logout?sid=${key}` }).end();
      if (direct) answer();
      else if (answers.push(res) === 2)
        for (const one of answers) one.writeHead(302, { location: `/logout?sid=${key}` }).end();
    });
    const { page, recorder } = await recording();
    await page.goto(`${origin}/`);
    const send = (n: number) =>
      page.evaluate(
        (count) =>
          Promise.all(
            Array.from({ length: count }, () => fetch("/x", { cache: "no-store" }).catch(() => {})),
          ).then(() => undefined),
        n,
      );
    await send(2);
    await settled(recorder);
    const recorded = () => recorder.trace.filter((r) => r.url === `${origin}/x`);
    expect(recorded()).toHaveLength(2);
    expect(recorder.finalSecrets([]).has(key)).toBe(true);
    // The next request's own answer is known again.
    direct = true;
    await send(1);
    await settled(recorder);
    expect(recorded().at(-1)).toMatchObject({ status: 302 });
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

const signInBody = (action: string) =>
  `<form method="post" action="/dispatch"><input type="hidden" name="action" value="${action}">
    <input name="user"><input type="password" name="pw"><button>Sign in</button></form>`;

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

  it.each([
    ["another account in the form's own field", { name: "alex", user: "sam" }, 0],
    ["another account further down", { user: "alex", profile: { user: "sam" } }, 0],
    ["another account in a list", { user: "alex", more: [{ user: "sam" }] }, 0],
    ["the credentials in a list", undefined, 0],
    ["a list that has nothing to do with it", { user: "alex", client: [{ brand: "x" }] }, 1],
  ])("reads the names in a JSON submission: %s", async (_name, extra, sent) => {
    const body = extra
      ? { action: "login", pw: "fixture-password", ...extra }
      : [{ action: "login", pw: "fixture-password", user: "alex" }];
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.preventDefault();
           fetch("/dispatch", { method: "POST", headers: { "content-type": "application/json" },
             body: ${JSON.stringify(JSON.stringify(body))} })
             .catch(() => {}).finally(() => { location.href = "/home"; });
         });`,
      ),
    );
    pages.set("/dispatch", (_req, res) => {
      res.writeHead(200, { "set-cookie": "sid=fixture-session; Path=/" }).end("{}");
    });
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login.success).toBe(sent === 1);
    expect(hits.filter((hit) => hit.method === "POST")).toHaveLength(sent);
  });

  it("uses the first button that works", async () => {
    pages.set(
      "/",
      html(`<form method="post" action="/dispatch"><input type="hidden" name="action" value="login">
        <input name="user"><input type="password" name="pw"><button disabled>Wait</button>
        <fieldset disabled><button>Later</button></fieldset><button>Sign in</button></form>`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
  });

  it("does not send a form whose buttons are all disabled", async () => {
    pages.set(
      "/",
      html(`<form id="f" method="post" action="/dispatch"><input name="user">
        <input type="password" name="pw"></form><button form="f" disabled>Sign in</button>`),
    );
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login).toMatchObject({ success: false, error: expect.stringMatching(/enabled button/) });
    expect(hits.filter((hit) => hit.method === "POST")).toEqual([]);
  });

  it("clicks only a button that a visitor can see", async () => {
    pages.set(
      "/",
      html(`<button form="f" style="display:none">Old</button><button form="f" style="visibility:hidden">Old</button>
        <form id="f" method="post" action="/dispatch"><input type="hidden" name="action" value="login">
        <input name="user"><input type="password" name="pw"><button>Sign in</button></form>`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
  });

  it.each([
    "/a?p=one+two%2Bthree",
    "/a?next=%2Fb%3Fp%3Done%2Btwo%252Bthree",
    "/a?next=%252Fb%253Fp%253Done%252Btwo%25252Bthree",
    "/a?next=%2Fb%3Fp%3Done%20two%2Bthree",
    `/a?p=${[1, 2, 3, 4, 5].reduce(encodeURIComponent as (text: string) => string, "one two+three")}`,
  ])("knows the password in %s", async (path) => {
    const { recorder } = await recording();
    recorder.signingIn = { password: "one two+three", action: `${origin}/dispatch` };
    expect(recorder.refuses({ method: "GET", url: origin + path })).toBe(true);
    expect(recorder.refuses({ method: "GET", url: `${origin}/a?p=one+two` })).toBe(false);
    // Four addresses in one another, each with a query of its own.
    const nested = [1, 2, 3].reduce(
      (url) => `/a?q=caf%C3%A9+tea%2Bcake&next=${encodeURIComponent(url)}`,
      "/a?q=caf%C3%A9+tea%2Bcake",
    );
    expect(recorder.refuses({ method: "GET", url: origin + nested })).toBe(false);
    // Encoded too often to read.
    const deep = `${origin}/a?p=x%${"25".repeat(9)}20`;
    expect(recorder.refuses({ method: "GET", url: deep })).toBe(true);
  });

  it("waits for a button with a size that a script adds", async () => {
    pages.set(
      "/",
      html(`<form id="f" method="post" action="/dispatch"><input name="user">
        <input type="password" name="pw"><button style="width:0;height:9px;padding:0;border:0"></button></form>
        <script>setTimeout(() => document.querySelector("form").insertAdjacentHTML("beforeend",
          '<button name="action" value="login">Sign in</button>'), 500)</script>`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
  });

  it("waits before it takes a form for one without a button", async () => {
    pages.set(
      "/",
      html(`<form method="post" action="/dispatch"><input name="user"><input type="password" name="pw"></form>
        <script>setTimeout(() => document.querySelector("form").insertAdjacentHTML("beforeend",
          '<button name="action" value="login">Sign in</button>'), 500)</script>`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
  });

  it("keeps the fields outside the form in what it remembers of it", async () => {
    const page = (step: string) =>
      `<input form="f" type="hidden" name="nextAction" value="${step}"><form id="f" method="post"
        action="/dispatch"><input type="hidden" name="action" value="login"><input name="user">
        <input type="password" name="pw"><button>Sign in</button></form>`;
    pages.set("/", html(page("/enter")));
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
    const signature = (step: string) =>
      signInSignature(parseForms(page(step), `${origin}/`)[0] as FormInfo);
    const kept = recorder.trace.find((r) => r.signInForm)?.signInForm;
    expect(kept).toEqual(signature("/enter"));
    expect(kept).not.toEqual(signature("/reset"));
  });

  it("does not send a form that has only an image for a button", async () => {
    pages.set(
      "/",
      html(`<form method="post" action="/dispatch"><input type="hidden" name="action" value="login">
        <input name="user"><input type="password" name="pw">
        <input type="image" name="go" alt="Go" width="20" height="20"></form>`),
    );
    pages.set("/dispatch", dispatch);
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login).toMatchObject({ success: false, error: expect.stringMatching(/enabled button/) });
    expect(hits.filter((hit) => hit.method === "POST")).toEqual([]);
  });

  it("uses a button that stands outside the form", async () => {
    pages.set(
      "/",
      html(`<form id="f" method="post" action="/dispatch"><input name="user">
        <input type="password" name="pw"></form><button form="f" name="action" value="login">Go</button>`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
  });

  it.each([
    ["a button's own method", "", 'formmethod="get"'],
    ["a method that changed", 'onsubmit="this.method = `get`"', ""],
    [
      "a script",
      "onsubmit=\"event.preventDefault(); location.href = '/home?next=' + encodeURIComponent('/a?p=' + encodeURIComponent(this.pw.value))\"",
      "",
    ],
  ])("keeps the password out of every address: %s", async (_name, form, button) => {
    pages.set(
      "/",
      html(`<form method="post" action="/dispatch" ${form}><input name="user">
        <input type="password" name="pw"><button ${button}>Sign in</button></form>`),
    );
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    const password = "fixture pass&wörd+1";
    const login = await performLogin(context, recorder, `${origin}/`, {
      username: "alex",
      password,
    });
    expect(login.success).toBe(false);
    expect(hits.map((hit) => hit.url).filter((url) => /fixture/.test(url))).toEqual([]);
  });

  it("waits for a field that a script enables", async () => {
    pages.set(
      "/",
      signIn(`const pw = document.querySelector("[name=pw]"); pw.disabled = true;
        setTimeout(() => { pw.disabled = false; }, 700);`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login).toMatchObject({ success: true, loginPageUrl: `${origin}/` });
  });

  it("waits for a form that a script adds", async () => {
    pages.set(
      "/",
      html(`<main></main><script>setTimeout(() => {
        document.querySelector("main").innerHTML = '<form method="post" action="/dispatch">' +
          '<input type="hidden" name="action" value="login"><input name="user">' +
          '<input type="password" name="pw"><button>Sign in</button></form>';
      }, 700)</script>`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login).toMatchObject({ success: true, loginPageUrl: `${origin}/` });
  });

  it("takes the headers of an event stream for an answer", async () => {
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.preventDefault();
           fetch("/dispatch", { method: "POST", body: new URLSearchParams(new FormData(event.target)) })
             .then(() => { location.href = "/home"; });
         });`,
      ),
    );
    pages.set("/dispatch", (_req, res) => {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "set-cookie": "sid=fixture-session; Path=/",
      });
      res.write("data: welcome\n\n");
    });
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    recorder.flushTimeoutMs = 500;
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
  });

  it("takes them also when the stream breaks off at once", async () => {
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.preventDefault();
           fetch("/dispatch", { method: "POST", body: new URLSearchParams(new FormData(event.target)) })
             .then((r) => r.text()).catch(() => {}).then(() => { location.href = "/home"; });
         });`,
      ),
    );
    pages.set("/dispatch", (_req, res) => {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "set-cookie": "sid=fixture-session; Path=/",
      });
      res.write("data: welcome\n\n", () => res.destroy());
    });
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    // As when the headers of the answer take longer to read than the stream takes to break off.
    context.on("response", (response) => {
      const read = response.allHeaders.bind(response);
      response.allHeaders = async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return read();
      };
    });
    expect((await performLogin(context, recorder, `${origin}/`, credentials)).success).toBe(true);
  });

  it("keeps the form as it was sent, and stops when its target moved", async () => {
    const change = (script: string) =>
      signIn(`document.querySelector("[name=pw]").addEventListener("input", () => { ${script} });`);
    pages.set("/dispatch", (_req, res) => {
      res.writeHead(303, { location: "/home", "set-cookie": "sid=fixture-session; Path=/" }).end();
    });
    pages.set("/home", html("<h1>Welcome</h1>"));
    pages.set("/", change('document.querySelector("[name=action]").value = "account:reset"'));
    const first = await recording();
    const login = await performLogin(first.context, first.recorder, `${origin}/`, credentials);
    expect(login.success).toBe(true);
    const sent = first.recorder.trace.find((r) => r.method === "POST")?.signInForm;
    const [read] = parseForms(signInBody("account:reset"), `${origin}/`);
    expect(read && signInSignature(read)).toEqual(sent);

    hits = [];
    pages.set("/", change('document.querySelector("form").action = "/other"'));
    const second = await recording();
    const moved = await performLogin(second.context, second.recorder, `${origin}/`, credentials);
    expect(moved).toMatchObject({ success: false, error: expect.stringMatching(/changed/) });
    expect(hits.filter((hit) => hit.method === "POST")).toEqual([]);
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
             body: JSON.stringify({ request: { action: "login", name: form.user.value, secret: form.pw.value } }) })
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

  const others = [
    ["another button", `user=alex&pw=${"fixture-password"}&next=&register=1`],
    ["another value of an empty field", `user=alex&pw=${"fixture-password"}&next=reset`],
    ["a missing empty field", `user=alex&pw=${"fixture-password"}`],
    ["a second value", `user=alex&pw=${"fixture-password"}&next=&next=reset`],
    ["JSON without the fixed field", { user: "alex", pw: "fixture-password" }],
    [
      "JSON with the fixed field in another object",
      { login: { user: "alex", pw: "fixture-password" }, page: { mode: "in" } },
    ],
    [
      "JSON with a second account",
      { user: "alex", pw: "fixture-password", mode: "in", owner: { user: "sam" }, name: "alex" },
    ],
    [
      "JSON with a button named like a token",
      { user: "alex", pw: "fixture-password", mode: "in", reset_token: "1" },
    ],
    [
      "JSON with another button",
      { user: "alex", pw: "fixture-password", mode: "in", register: "1" },
    ],
  ] as const;
  it.each(others)("does not let another submission out: %s", async (_name, sent) => {
    const json = typeof sent !== "string";
    const body = json ? JSON.stringify(sent) : sent;
    const type = json ? "application/json" : "application/x-www-form-urlencoded";
    pages.set(
      "/",
      html(`<form method="post" action="/dispatch"><input type="hidden" name="next" value="">
        ${json ? '<input type="hidden" name="mode" value="in">' : ""}
        <input name="user"><input type="password" name="pw"><button>Sign in</button>
        <button name="register" value="1">Register</button>
        <button name="reset_token" value="1">Forgot</button></form>
        <script>document.querySelector("form").addEventListener("submit", (event) => {
          event.preventDefault();
          fetch("/dispatch", { method: "POST", headers: { "content-type": "${type}" },
            body: ${JSON.stringify(body)} }).catch(() => {}).finally(() => {
              document.cookie = "theme=dark";
              location.href = "/home";
            });
        });</script>`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(hits.filter((hit) => hit.method === "POST")).toEqual([]);
    // A cookie that the page set by itself is no sign-in.
    expect(login).toMatchObject({ success: false });
    expect(login.error).toContain("was not sent");
  });

  it("sends no JSON for a form that fixes one name twice", async () => {
    pages.set(
      "/",
      html(`<form method="post" action="/dispatch"><input type="hidden" name="op" value="login">
        <input type="hidden" name="op" value="stay"><input name="user">
        <input type="password" name="pw"><button>Sign in</button></form>
        <script>document.querySelector("form").addEventListener("submit", (event) => {
          event.preventDefault();
          fetch("/dispatch", { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ op: "stay", user: "alex", pw: "fixture-password" }) })
            .catch(() => {}).finally(() => { location.href = "/home"; });
        });</script>`),
    );
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    await performLogin(context, recorder, `${origin}/`, credentials);
    expect(hits.filter((hit) => hit.method === "POST")).toEqual([]);
  });

  it("does not wait for the controls of a disabled fieldset", async () => {
    pages.set(
      "/",
      html(`<form method="post" action="/dispatch"><input type="hidden" name="action" value="login">
        <fieldset disabled><input type="hidden" name="coupon" value=""></fieldset>
        <input name="user"><input type="password" name="pw"><button>Sign in</button></form>`),
    );
    pages.set("/dispatch", dispatch);
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login.error).toBeUndefined();
    // The form is kept with the request, to recognise it without its values.
    const posted = recorder.trace.find((r) => r.method === "POST");
    expect(posted?.signInForm).toMatchObject({ method: "POST", action: `${origin}/dispatch` });
  });

  it("is not answered by a response that breaks off", async () => {
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.preventDefault();
           const body = new URLSearchParams(new FormData(event.target));
           fetch("/dispatch", { method: "POST", body }).then((r) => r.text()).catch(() => {})
             .finally(() => { document.cookie = "failed=1"; location.href = "/error"; });
         });`,
      ),
    );
    pages.set("/dispatch", (_req, res) => {
      res.writeHead(200, { "content-type": "application/json", "content-length": "100" });
      res.write('{"ok":');
      setTimeout(() => res.destroy(), 50);
    });
    pages.set("/error", html("<h1>Try again later</h1>"));
    const { context, recorder } = await recording();
    const login = await performLogin(context, recorder, `${origin}/`, credentials);
    expect(login.success).toBe(false);
    expect(login.error).toContain("did not answer");
  });

  it("needs two properties for two equal credentials", async () => {
    pages.set(
      "/",
      signIn(
        `document.querySelector("form").addEventListener("submit", (event) => {
           event.preventDefault();
           fetch("/dispatch", { method: "POST", headers: { "content-type": "application/json" },
             body: JSON.stringify({ action: "login", password_name: "same-value" }) })
             .catch(() => {}).finally(() => { location.href = "/home"; });
         });`,
      ),
    );
    pages.set("/home", html("<h1>Welcome</h1>"));
    const { context, recorder } = await recording();
    await performLogin(context, recorder, `${origin}/`, {
      username: "same-value",
      password: "same-value",
    });
    expect(hits.filter((hit) => hit.method === "POST")).toEqual([]);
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

it("learns nothing from a request that is still open when the wait ends", async () => {
  pages.set("/", html("<h1>Shop</h1>"));
  pages.set("/api/list", (req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url?.includes("extra")) res.write("[");
    else res.end('[{"id":"1"}]');
  });
  pages.set("/api/none", () => {});
  const { page, recorder } = await recording();
  recorder.flushTimeoutMs = 300;
  await page.goto(`${origin}/`);
  await recorder.flush();
  expect(recorder.incomplete).toBe(false);
  await page.evaluate(() => {
    void fetch("/api/list?page=1");
    void fetch("/api/list?page=1&extra=2");
    void fetch("/api/none");
  });
  await settled(recorder);
  expect(recorder.incomplete).toBe(true);
  const entry = (path: string) => recorder.trace.find((r) => r.url === `${origin}${path}`);
  for (const path of ["/api/list?page=1&extra=2", "/api/none"]) {
    expect(entry(path)).toMatchObject({ failed: true });
    expect(entry(path)?.status).toBeUndefined();
  }
  const [list, ...rest] = clusterRequests(recorder.trace, origin, new Set(), new Map()).filter(
    (c) => c.urlTemplate.includes("/api/"),
  );
  expect(list?.params.map((p) => p.name)).toEqual(["page"]);
  expect(list?.samples).toHaveLength(1);
  expect(rest).toEqual([]);
});

it("leaves an entry as it is once the wait for it ended", async () => {
  pages.set("/", html("<h1>Shop</h1>"));
  pages.set("/poll", (_req, res) => {
    setTimeout(() => res.writeHead(302, { location: `${elsewhere}/late` }).end(), 700);
  });
  const { page, recorder } = await recording();
  await page.goto(`${origin}/`);
  recorder.flushTimeoutMs = 200;
  await page.evaluate(() => void fetch("/poll").catch(() => undefined));
  await new Promise((resolve) => setTimeout(resolve, 100));
  await recorder.flush();
  const entry = recorder.trace.find((r) => r.url.endsWith("/poll"));
  expect(entry?.failed).toBe(true);
  const before = structuredClone(entry);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(entry).toEqual(before);
});

it("gives a request no time of completion that nobody saw", async () => {
  pages.set("/", html("<h1>Shop</h1>"));
  pages.set("/save", () => undefined);
  const { page, recorder } = await recording("demonstration");
  await page.goto(`${origin}/`);
  recorder.flushTimeoutMs = 200;
  await page.evaluate(() => void fetch("/save", { method: "POST" }).catch(() => undefined));
  await new Promise((resolve) => setTimeout(resolve, 100));
  await recorder.flush();
  const save = recorder.trace.find((r) => r.url.endsWith("/save"));
  expect(save).toMatchObject({ failed: true });
  expect(save?.completedAt).toBeUndefined();
});

it("counts no failed request as a repetition of a token", () => {
  const token = "Zx81kPq7LmN4vT2w";
  const request = (seq: number, failed?: boolean): RecordedRequest => ({
    seq,
    phase: "crawl",
    method: "GET",
    url: `https://shop.test/items/${seq}?key=${token}`,
    resourceType: "fetch",
    requestHeaders: {},
    cookieNames: [],
    ...(failed ? { failed } : { status: 200 }),
  });
  const page = {
    url: "https://shop.test/",
    html: `<input type="hidden" name="k" value="${token}">`,
  };
  const found = (requests: RecordedRequest[]) => [
    ...discoverSessionTokens([page], [], requests).keys(),
  ];
  expect(found([request(1), request(2)])).toEqual([token]);
  expect(found([request(1), request(2, true)])).toEqual([]);
});

it("recognises only the form that signed in", () => {
  const form = (fields: string, action = "/login") => {
    const body = `<form method="post" action="${action}">${fields}<input name="user"><input type="password" name="pw"></form>`;
    const [parsed] = parseForms(body, "https://shop.test/");
    if (!parsed) throw new Error("fixture form missing");
    return signInSignature(parsed);
  };
  const hidden = (name: string, value: string) =>
    `<input type="hidden" name="${name}" value="${value}">`;
  const known = form(hidden("op", "account:login") + hidden("csrf", "one"));
  expect(
    form(
      hidden("op", "account:login") +
        hidden("csrf", "two") +
        hidden("next", "/items") +
        hidden("error", ""),
    ),
  ).toEqual(known);
  expect(form(hidden("op", "account:reset") + hidden("csrf", "one"))).not.toEqual(known);
  expect(form(hidden("csrf", "one"))).not.toEqual(known);
  // An address counts unless its name says that it is the way back.
  expect(form(hidden("op", "/account/login"))).not.toEqual(form(hidden("op", "/account/reset")));
  for (const name of ["return_url", "redirectTo", "RETURNURL", "_wp_http_referer", "came_from"])
    expect(form(hidden(name, "/items")), name).toEqual(form(hidden(name, "/other")));
  for (const name of ["nextAction", "return_handler"])
    expect(form(hidden(name, "/items")), name).not.toEqual(form(hidden(name, "/other")));
  // A value that is new on every load can't be told from one that says what the form does.
  const built = (id: string) => form(hidden("build", id));
  expect(built("form-e5f6a7b8")).not.toEqual(built("form-a1b2c3d4"));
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
      via: "fetch",
      line: 1,
    });
    expect(script?.urlTemplate).toBe(`${origin}/api/items{?q}`);
  });

  it.each([
    ["application/json", (href: string) => JSON.stringify({ next: href })],
    [
      "application/json",
      (href: string) => JSON.stringify([{ html: `<a href='${href}'>Next</a>` }]),
    ],
    ["text/html", (href: string) => `<a href="${href}">Next</a>`],
    ["text/html", (href: string) => `<a href='${href.replaceAll("&", "&#38;")}'>Next</a>`],
    ["text/html", (href: string) => `<meta http-equiv="refresh" content="0; url=${href}">`],
    ["text/html", (href: string) => `<button onclick="location='${href}'">Next</button>`],
    ["text/javascript", (href: string) => `const next = '${href.replaceAll("&", "\\u0026")}';`],
    ["text/plain", (href: string) => `Go on at ${origin}${href} now.`],
  ] as const)("reads a whole value from an address in %s", async (contentType, body) => {
    const { recorder } = await recording();
    const value = "x;opaque-value-(1234)";
    recorder.responseBody(body(`/list?page=2&access_token=${value}`), {
      url: `${origin}/list`,
      contentType,
      resourceType: "fetch",
    });
    const plain = contentType === "text/plain" ? "x;opaque-value-" : value;
    expect(recorder.finalSecrets([]).has(plain)).toBe(true);
  });

  it("does not learn them from controls", () => {
    const page = {
      url: `${origin}/list`,
      html: `<form action="/items"><input name="q"><input name="access_token"></form>
        <input name="status"><input name="api_key">`,
    };
    const [form] = parseForms(page.html, page.url);
    if (!form) throw new Error("no form");
    expect(candidateFromForm(form, page.url).params.map((p) => p.name)).toEqual(["q"]);
    const list: RecordedRequest = {
      seq: 0,
      phase: "crawl",
      method: "GET",
      url: `${origin}/api/items?filters%5Bcolour%5D=red`,
      resourceType: "xhr",
      requestHeaders: { referer: page.url },
      cookieNames: [],
      status: 200,
      contentType: "application/json",
      bodySample: '[{"id":"1"}]',
    };
    const [candidate] = clusterRequests([list], origin, new Set(), new Map());
    if (!candidate) throw new Error("no candidate");
    const names = addFilterInputs({ ...candidate, responseKind: "json" }, [page]).params.map((p) =>
      decodeURIComponent(p.name),
    );
    expect(names).toEqual(["filters[colour]", "filters[status]"]);
  });

  it("reads addresses in template literals and in long lists", () => {
    const base = "https://shop.test/";
    const found = linkedCredentials(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: it is the text of a script
      "load(`/accounts/${tenant.map((t) => { return t })}?sid=fixture-one&key=${key}&token=${token}`)",
      base,
    );
    expect(found).toEqual(["fixture-one"]);
    const list = JSON.stringify([...Array(400_000).fill(0), "/a?sid=fixture-two"]);
    expect(linkedCredentials(list, base)).toEqual(["fixture-two"]);
  });

  it("reads a script by its syntax, and keeps none that it can't read", async () => {
    const valid = `load(\`/items/\${open("{")}?sid=${key}-valid&view=1\`)`;
    const broken = `load(\`/items/\${open("{")}?sid=${key}-broken&view=1\`; const =`;
    const { recorder } = await recording();
    const metadata = {
      url: `${origin}/app.js`,
      contentType: "text/javascript",
      resourceType: "script",
    };
    expect(recorder.responseBody(valid, metadata)).toBe(valid);
    expect(recorder.responseBody(broken, metadata)).toBe("");
    const page = recorder.responseBody(`<h1>Items</h1><script>${broken}</script>`, {
      url: `${origin}/items`,
      contentType: "text/html",
      resourceType: "document",
    });
    expect(page).toBe("<h1>Items</h1><script></script>");
    const secrets = recorder.finalSecrets([]);
    expect(secrets.has(`${key}-valid`)).toBe(true);
    expect(secrets.has(`${key}-broken`)).toBe(true);
  });

  it("reads the comments of a script and of a page", async () => {
    for (const body of [
      `/* old: "?sid=${key}-1" */ load("/items"); // then '?token=${key}-2'`,
      `<h1>Items</h1><!-- ?sid=${key}-1 --><script>load(); // "?token=${key}-2"</script>`,
    ])
      expect(linkedCredentials(body, `${origin}/`).sort()).toEqual([`${key}-1`, `${key}-2`]);
    expect(linkedCredentials(`load(\`\${open}\`; /(?:token=${key})/`, `${origin}/`)).toEqual([]);
    for (const body of [
      `// see ?api%5Fkey=${key}-1`,
      `<p>Items</p><!-- endpoint=?api%5Fkey=${key}-1 -->`,
      `/* (#api%5Fkey=${key}-1). */`,
      `<!-- #!api%5Fkey=${key}-1 -->`,
      `<p>Items</p><!-- #/api%5Fkey=${key}-1 or #!/api%5Fkey=${key}-1 -->`,
    ])
      expect(linkedCredentials(body, `${origin}/`)).toEqual([`${key}-1`]);
  });

  it("reads a script that could be read later", () => {
    const answer = (bodySample: string) =>
      ({ resourceType: "script", url: `${origin}/a.js`, bodySample }) as RecordedRequest;
    const broken = answer(`load(\`\${open}\`; const =`);
    const good = answer('fetch("/items");');
    for (const requests of [
      [broken, good],
      [good, broken],
      [broken, good, good],
    ]) {
      const { calls, skipped } = analyseScripts(requests);
      expect([calls.length, skipped]).toEqual([1, 0]);
    }
    expect(analyseScripts([broken, broken]).skipped).toBe(1);
  });

  it("leaves a script out where it stands, and counts it", async () => {
    const broken = `load(\`\${open}\`; const =`;
    const { recorder, page } = await recording();
    const body = recorder.responseBody(`<!--${broken}--><script>${broken}</script><p>é</p>`, {
      url: `${origin}/items`,
      contentType: "text/html",
      resourceType: "document",
    });
    expect(body).toBe(`<!--${broken}--><script></script><p>é</p>`);
    pages.set("/", html('<script src="/broken.js"></script><script src="/empty.js"></script>'));
    for (const [path, text] of [
      ["/broken.js", broken],
      ["/empty.js", ""],
    ] as const)
      pages.set(path, (_req, res) => {
        res.setHeader("content-type", "text/javascript");
        res.end(text);
      });
    await page.goto(`${origin}/`);
    await settled(recorder);
    expect(analyseScripts(recorder.trace).skipped).toBe(1);
  });

  it("remembers what a text area and a select hold", () => {
    const { secrets } = discoverCredentialSources(
      [
        {
          url: `${origin}/items`,
          html: `<textarea name="secret">fixture-a-1234</textarea><textarea name="note">fixture-n-1234</textarea>
            <textarea name="secret" value="fixture-d-1234"></textarea><select name="token" value="fixture-e-1234"><option value="fixture-b-1234">One</option><option>fixture-c-1234</option></select>`,
        },
      ],
      [],
    );
    for (const value of ["a", "b", "c", "d", "e"])
      expect(secrets.has(`fixture-${value}-1234`)).toBe(true);
    expect(secrets.has("fixture-n-1234")).toBe(false);
  });

  it("remembers them from controls that were never sent", () => {
    const { secrets } = discoverCredentialSources(
      [
        {
          url: `${origin}/items`,
          html: `<form action="/items"><input type="text" hidden name="nonce" value="fixture-a-1234">
            <input type="hidden" name="humanNonce" value="fixture-b-1234">
            <input type="hidden" name="annonce" value="fixture-c-1234"></form>`,
        },
      ],
      [],
    );
    expect(secrets.has("fixture-a-1234")).toBe(true);
    expect(secrets.has("fixture-b-1234")).toBe(true);
    expect(secrets.has("fixture-c-1234")).toBe(false);
  });

  it("knows one-time names, also in the controls of a form", () => {
    for (const name of ["nonce", "_wpnonce", "authenticity_token", "cspNonce"])
      expect(isCredentialParam(name), name).toBe(true);
    for (const name of ["annonce", "page_token", "nextToken"])
      expect(isCredentialParam(name), name).toBe(false);
    const [form] = parseForms(
      '<form action="/items"><input name="q"><input type="text" hidden name="nonce" value="fixture"></form>',
      "https://shop.test/",
    );
    if (!form) throw new Error("fixture form missing");
    expect(candidateFromForm(form, "https://shop.test/").params.map((p) => p.name)).toEqual(["q"]);
    expect(urlCredentials("https://shop.test/items?nonce=fixture")).toEqual(["fixture"]);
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
    answer({ message: "Your session has expired. Please start again.", loginUrl: "/login" }),
    answer({ error: { message: "You have been logged out" }, items: [{ id: "1" }] }),
    ...["h1", "h3", "h6"].map((h) =>
      answer(
        `<main><${h}>Your session has ended</${h}><p><a href="/start">Sign in again</a></p></main>`,
        "text/html",
      ),
    ),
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

  it("is a probe when the answer without the session says that it ended", async () => {
    const probe = await findProbeUrl(["https://shop.test/account"], {
      get: async (_url, { signedIn }) =>
        signedIn
          ? answer({ name: "Alex" })
          : answer({ data: { message: "Your session has expired", loginUrl: "/login" } }),
    });
    expect(probe).toBe("https://shop.test/account");
  });

  it("is no probe when the answer without the session failed for another reason", async () => {
    const probe = await findProbeUrl(["https://shop.test/account"], {
      get: async (_url, { signedIn }) => answer(signedIn ? { name: "Alex" } : { ok: false }),
    });
    expect(probe).toBeUndefined();
  });

  it("is proved by an ordinary answer", async () => {
    for (const [format, body] of [
      ["html", answer("<main><h1>Your account</h1></main>", "text/html")],
      ["json", answer({ sessionExpired: false, items: [] })],
      ["html", answer("<main><h1>How a session ended</h1></main>", "text/html")],
      ...[
        "<nav><a>Sign in</a></nav><h1>Session expired? Here's how to sign in again</h1>",
        "<nav><a>Sign in</a></nav><h1>Session ended on another device</h1>",
        "<nav><a>Sign out</a></nav><h1>Your session has expired</h1><a>Sign in to help</a>",
        "<h1>Your session has expired</h1><p>What this message means.</p>",
      ].map((body) => ["html", answer(`<main>${body}</main>`, "text/html")] as const),
      ["json", answer({ message: "Session ended on another device", loginUrl: "/login" })],
      ["json", answer({ message: "Your session has ended", topic: "help" })],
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

it("profiles only with a browser that it launched itself", async () => {
  const stranger = new Proxy(browser, {});
  await expect(
    profileSite({ startUrl: `${origin}/`, browser: stranger } as Parameters<typeof profileSite>[0]),
  ).rejects.toThrow(/launchChromium/);
  expect(hits).toEqual([]);
});
