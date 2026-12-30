// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// People with real accounts and pods on the live harness's Solid server. Nothing here injects a
// session: signing in always goes through the suite's own button and the server's login page.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  type Browser,
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";
import { longestChain, type Sent } from "../longest-chain";
import { deleteCreated, HOST, hostedPerson, recordCreated } from "./hosted";
import { LIVE_BROWSER, POD_ORIGIN, podUrl, SUITE_ORIGIN } from "./origins";

export interface Person {
  name: string;
  email: string;
  password: string;
  webId: string;
  storage: string;
}

/** Every uncaught exception since a test last emptied this. */
export const pageErrors: string[] = [];
const pending = new WeakMap<Page, Set<Request>>();
/** What each page last asked of the pod, for a journey that fails where it can't be watched. */
const history = new WeakMap<Page, string[]>();
/** How many pod requests each page has begun. */
const begun = new WeakMap<Page, number>();
/** What each page has asked the pod since `podRequests` was last called for it. */
const asked = new WeakMap<Page, Sent[]>();
/** Whether an address is on a server under test, or a pod on its own hostname there. */
const onServer = (url: string) =>
  HOST
    ? HOST.storages.some((storage) => url.startsWith(storage))
    : `.${new URL(url).host}`.endsWith(`.${new URL(POD_ORIGIN).host}`);
/** Count each page's unfinished pod requests, for `settled`. */
const track = (page: Page) => {
  page.on("pageerror", (error) => {
    // WebKit also reports each request that leaving a page cuts off, in these words, though the
    // page handles the refusal. A request the server does refuse still fails its journey's steps.
    // A request that fails without a connection is another it reports by itself, once for the
    // worker that passed it on. What stands before the last colon can be taken for the error's name.
    const words = `${error.name}: ${error.message}`;
    if (
      LIVE_BROWSER === "webkit" &&
      (/ due to access control checks\.?$/.test(words) ||
        /FetchEvent\.respondWith received an error: TypeError: Load failed$/.test(words))
    )
      return;
    // The browser's own notice that sizes settle in the next frame: no code has thrown.
    if (error.message === "ResizeObserver loop completed with undelivered notifications.") return;
    // WebKit can leave the stack empty.
    pageErrors.push(`${page.url()} ${error.stack || `${error.name}: ${error.message}`}`);
  });
  const active = new Set<Request>();
  const lines: string[] = [];
  // An error screen says nothing of its cause, but the browser's console does.
  page.on("console", (message) => {
    // The requests are listed with their answers already.
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource"))
      lines.push(
        `console: ${message
          .text()
          .replace(/[?#][^\s)]*/g, "")
          .slice(0, 600)}`,
      );
  });
  let reads = 0;
  pending.set(page, active);
  history.set(page, lines);
  asked.set(page, []);
  const answered = new WeakMap<Request, Sent>();
  // Recorded when it is answered: an answer whose body is never read, as after most saves, ends
  // as a failed request. One that is read to its end ends then.
  page.on("response", (response) => {
    const request = response.request();
    if (!onServer(request.url())) return;
    const { startTime, responseStart } = request.timing();
    const sent = {
      start: startTime,
      end: startTime + responseStart,
      request: `${request.method()} ${request.url()}`,
    };
    answered.set(request, sent);
    asked.get(page)?.push(sent);
  });
  page.on("requestfinished", (request) => {
    const sent = answered.get(request);
    const { responseEnd } = request.timing();
    if (sent && responseEnd > 0) sent.end = sent.start + responseEnd;
  });
  page.on("request", (request) => {
    if (!onServer(request.url())) return;
    active.add(request);
    begun.set(page, (begun.get(page) ?? 0) + 1);
  });
  for (const event of ["requestfinished", "requestfailed"] as const)
    page.on(event as "requestfinished", async (request) => {
      if (!active.delete(request)) return;
      const time = new Date().toISOString().slice(11, 23);
      const response =
        event === "requestfailed" ? null : await request.response().catch(() => null);
      // Addresses only: a sign-in's secrets are in queries, headers and bodies.
      lines.push(
        `${time} ${request.method()} ${new URL(request.url()).pathname} ${response?.status() ?? "failed"}`,
      );
      // Every write stays: a journey that misses something asks first whether it was ever sent.
      if (/^(GET|HEAD|OPTIONS)$/.test(request.method()) && ++reads > 80)
        lines.splice(
          lines.findIndex((line) => / (GET|HEAD|OPTIONS) /.test(line)),
          1,
        );
    });
};

/** Live journeys create their own contexts, outside Playwright's project viewport. */
export const PHONE = process.env.SUITE_E2E_PHONE === "1";
const phoneWidth = Number(process.env.SUITE_E2E_PHONE_WIDTH ?? 390);

export async function newContext(browser: Browser, options: { width?: number } = {}) {
  const context = await browser.newContext({
    baseURL: HOST?.suite ?? SUITE_ORIGIN,
    // Only Chromium asks before a page may use the clipboard, and only it has these names.
    ...(LIVE_BROWSER === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {}),
    // This machine's own certificate is self-signed.
    ignoreHTTPSErrors: (HOST?.suite ?? SUITE_ORIGIN) === SUITE_ORIGIN,
    reducedMotion: "reduce",
    viewport: { width: options.width ?? (PHONE ? phoneWidth : 1280), height: PHONE ? 844 : 900 },
    ...(PHONE && { hasTouch: true, isMobile: true }),
  });
  // Tests that run side by side share the computer's clipboard, so one could paste another's link.
  await context.addInitScript(() => {
    const { clipboard } = navigator;
    if (!clipboard) return;
    let copied = "";
    const write = clipboard.writeText.bind(clipboard);
    clipboard.writeText = async (text) => {
      copied = text;
      await write(text);
    };
    clipboard.readText = async () => copied;
  });
  // `onWrite` stands here, in front of the page's own requests. So does a count of those still
  // unanswered: Firefox and WebKit don't report every request of a page with a service worker.
  await context.addInitScript(() => {
    const direct = window.fetch;
    // This document's own set, not a number on `window`: a request that leaving a page cuts off may
    // end once `window` is the next page. Likely why WebKit had pages with nothing open never settle.
    const waiting = new Set<{ url: string; at: number }>();
    (window as { asked?: typeof waiting }).asked = waiting;
    const answers: PodAnswer[] = [];
    (window as { answers?: PodAnswer[] }).answers = answers;
    const answer: typeof fetch = async (input, init) => {
      const { answerWrite, answerRequest } = window as {
        answerWrite?: (write: object) => Promise<WriteAnswer>;
        answerRequest?: (request: object) => Promise<number | undefined>;
      };
      const request = input instanceof window.Request ? input : undefined;
      const method = init?.method ?? request?.method ?? "GET";
      const url = request?.url ?? new URL(String(input), location.href).href;
      const send = async (body = init) => {
        const response = await direct(input, body);
        answers.push({ method: method.toUpperCase(), url, status: response.status });
        return response;
      };
      const status = await answerRequest?.({ method: method.toUpperCase(), url });
      if (status === 0) throw new TypeError("Failed to fetch");
      if (status) return Object.defineProperty(new Response("", { status }), "url", { value: url });
      if (!answerWrite || /^(get|head|options)$/i.test(method)) return send();
      const decided = await answerWrite({ method, url });
      if (decided === "refuse") throw new TypeError("Failed to fetch");
      return decided === "send" ? send() : send({ ...init, body: decided.body });
    };
    window.fetch = async (input, init) => {
      const { origin, pathname } = new URL(
        input instanceof window.Request ? input.url : String(input),
        location.href,
      );
      // One of its own for each request: the same address can be asked for twice at once. One that a
      // test holds back is as unanswered to the page as one on its way.
      const asked = { url: `${origin}${pathname}`, at: Date.now() };
      waiting.add(asked);
      try {
        return await answer(input, init);
      } finally {
        waiting.delete(asked);
      }
    };
  });
  // For `setConnected`: a page that is told it has no connection stays so when it is loaded again.
  if (LIVE_BROWSER === "webkit")
    await context.addInitScript(() => {
      const real = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine")?.get;
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => !sessionStorage.getItem("journey-offline") && real?.call(navigator) !== false,
      });
    });
  context.on("page", track);
  return context;
}

interface PodAnswer {
  method: string;
  url: string;
  status: number;
}
/** The statuses this document was given for `url`, also where Playwright's events miss requests. */
export const answersTo = (page: Page, method: string, url: string): Promise<number[]> =>
  page.evaluate(
    (wanted) =>
      ((window as { answers?: PodAnswer[] }).answers ?? [])
        .filter((given) => given.method === wanted.method && given.url === wanted.url)
        .map(({ status }) => status),
    { method, url },
  );

type WriteAnswer = "send" | "refuse" | { body: string };
/**
 * Decide what becomes of each write `page` sends from now on: sent, sent with another body, or
 * refused as if there were no connection. Playwright's own `route` misses some requests of a page
 * with a service worker in WebKit, so this asks inside the page.
 */
export const onWrite = (
  page: Page,
  answer: (write: { method: string; url: string }) => WriteAnswer | Promise<WriteAnswer>,
) => page.exposeFunction("answerWrite", answer);

/** What a pod says instead of its own answer: a status, or 0 for a connection that fails. */
type Trouble = (request: {
  method: string;
  url: string;
}) => number | undefined | Promise<number | undefined>;
const troubles = new WeakMap<Page | BrowserContext, { now?: Trouble | undefined }>();
/**
 * The pod is in trouble for a page, or for every page of a context, until this is called again
 * without any. Asked inside the page, for the reason given at `onWrite`.
 */
export async function podTrouble(on: Page | BrowserContext, trouble?: Trouble) {
  let current = troubles.get(on);
  if (!current) {
    const made: { now?: Trouble | undefined } = {};
    current = made;
    troubles.set(on, made);
    await on.exposeFunction("answerRequest", (request: Parameters<Trouble>[0]) =>
      made.now?.(request),
    );
  }
  current.now = trouble;
}

/**
 * Takes the connection from a page, or gives it back. Playwright's WebKit does this by refusing
 * every load inside the page's own process, before a service worker or the browser's memory is
 * asked: there an offline reload is an "internal error" and a downloaded song (`blob:`) is silent,
 * though Safari has both. It also forgets to give the connection back to that process when the page
 * was closed meanwhile. So there the page's own requests fail and it is told that it is offline,
 * while the page itself, loaded again, comes from the server and not from this device.
 */
export async function setConnected(page: Page, connected: boolean) {
  if (LIVE_BROWSER !== "webkit") return page.context().setOffline(!connected);
  await podTrouble(page, connected ? undefined : () => 0);
  await page.evaluate((connected) => {
    if (connected) sessionStorage.removeItem("journey-offline");
    else sessionStorage.setItem("journey-offline", "yes");
    window.dispatchEvent(new Event(connected ? "online" : "offline"));
  }, connected);
}

/**
 * Runs in a page of the identity provider: requests with client credentials and DPoP, as the
 * Solid-OIDC spec has it. Answers which were refused; a document already gone counts as deleted.
 */
export async function requestAs(options: {
  id: string;
  secret: string;
  endpoint: string;
  requests: { method: string; url: string; body?: string }[];
}) {
  const algorithm = { name: "ECDSA", namedCurve: "P-256" };
  const key = await crypto.subtle.generateKey(algorithm, false, ["sign", "verify"]);
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", key.publicKey);
  const base64 = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=/g, "");
  const json = (value: unknown) => base64(new TextEncoder().encode(JSON.stringify(value)));
  const proof = async (htm: string, htu: string) => {
    const body = `${json({ alg: "ES256", typ: "dpop+jwt", jwk: { kty, crv, x, y } })}.${json({
      ...{ htm, htu, jti: crypto.randomUUID(), iat: Math.floor(Date.now() / 1000) },
    })}`;
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key.privateKey,
      new TextEncoder().encode(body),
    );
    return `${body}.${base64(new Uint8Array(signature))}`;
  };
  const answer = await fetch(options.endpoint, {
    method: "POST",
    headers: {
      authorization: `Basic ${btoa(`${encodeURIComponent(options.id)}:${encodeURIComponent(options.secret)}`)}`,
      "content-type": "application/x-www-form-urlencoded",
      dpop: await proof("POST", options.endpoint),
    },
    body: "grant_type=client_credentials&scope=webid",
  });
  if (!answer.ok) throw new Error(`Token ${answer.status}`);
  const { access_token: token } = await answer.json();
  const refused: string[] = [];
  for (const { method, url, body } of options.requests) {
    const response = await fetch(url, {
      method,
      headers: {
        authorization: `DPoP ${token}`,
        dpop: await proof(method, url),
        ...(body !== undefined && { "content-type": "text/turtle" }),
      },
      ...(body !== undefined && { body }),
    });
    const gone = method === "DELETE" && [404, 410].includes(response.status);
    if (!response.ok && !gone) refused.push(`${response.status} ${method} ${url}`);
  }
  return refused;
}

/** The server's account API, asked from a page on the server's own origin. */
function accountApi(page: Page) {
  const call = (url: string, body?: unknown) =>
    page.evaluate(
      async ({ url, body }: { url: string; body?: unknown }) => {
        const response = await fetch(url, {
          headers: { accept: "application/json" },
          // CSS refuses a content type on a request without a body.
          ...(body !== undefined && {
            method: "POST",
            headers: { accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        });
        return { ok: response.ok, status: response.status, answer: await response.json() };
      },
      { url, body },
    );
  /** The account API's answer; a refusal fails the test with the status alone. */
  const must = async (url: string, body?: unknown) => {
    const { ok, status, answer } = await call(url, body);
    if (!ok) throw new Error(`Account API ${status}`);
    return answer;
  };
  return { call, must };
}

/** Sends requests as `person`, outside the suite; answers which of them were refused. */
export async function requestsAs(
  browser: Browser,
  person: Person,
  requests: { method: string; url: string; body?: string }[],
): Promise<string[]> {
  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    await page.goto(`${POD_ORIGIN}/.account/login/password/`);
    const { must } = accountApi(page);
    await must("/.account/login/password/", { email: person.email, password: person.password });
    const { controls } = await must("/.account/");
    const { id, secret } = await must(controls.account.clientCredentials, {
      name: "outside",
      webId: person.webId,
    });
    const endpoint = `${POD_ORIGIN}/.oidc/token`;
    return await page.evaluate(requestAs, { id, secret, endpoint, requests });
  } finally {
    await context.close();
  }
}

/** Creates an account through the server's account API, from a page on the server's own origin. */
export async function register(page: Page, { email, password }: Person) {
  await page.goto(`${POD_ORIGIN}/.account/login/password/register/`);
  const { call, must } = accountApi(page);
  await must("/.account/account/", {});
  const { controls } = await must("/.account/");
  await must(controls.password.create, { email, password });
  return {
    pod: (options: { name: string; settings: object }) => must(controls.account.pod, options),
    /** Links a WebID kept elsewhere, proving it is ours with the statement the server asks for. */
    async webId(webId: string, publish: (proof: string) => Promise<void>) {
      const { answer } = await call(controls.account.webId, { webId });
      await publish(answer.details.quad);
      await must(controls.account.webId, { webId });
    },
    /** What the server refuses this WebID when it asks to read these addresses. */
    async refusedTo(webId: string, urls: readonly string[]): Promise<string[]> {
      const { id, secret } = await must(controls.account.clientCredentials, {
        name: "reader",
        webId,
      });
      return page.evaluate(requestAs, {
        ...{ id, secret, endpoint: `${POD_ORIGIN}/.oidc/token` },
        requests: urls.map((url) => ({ method: "GET", url })),
      });
    },
    /** Creates documents as the WebID's owner, for state an app should find already there. */
    async put(webId: string, documents: Record<string, string>) {
      const { id, secret } = await must(controls.account.clientCredentials, {
        name: "setup",
        webId,
      });
      const refused = await page.evaluate(requestAs, {
        ...{ id, secret, endpoint: `${POD_ORIGIN}/.oidc/token` },
        requests: Object.entries(documents).map(([url, body]) => ({ method: "PUT", url, body })),
      });
      expect(refused).toEqual([]);
    },
  };
}

/** Create an account and a pod through the server's account API, in a throwaway browser context. */
export async function createPerson(
  browser: Browser,
  label = "Robin",
  documents?: (person: Person) => Record<string, string>,
): Promise<Person> {
  const id = randomUUID().slice(0, 8);
  const slug = `${label.toLowerCase()}-${id}`;
  const person: Person = {
    name: `${label} ${id}`,
    email: `${slug}@example.com`,
    password: `live-${randomUUID()}`,
    storage: podUrl(slug),
    webId: `${podUrl(slug)}profile/card#me`,
  };
  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    const account = await register(page, person);
    await account.pod({ name: slug, settings: { name: person.name, linkStorage: true } });
    if (documents) await account.put(person.webId, documents(person));
  } finally {
    await context.close();
  }
  return person;
}

/**
 * An inbox that anyone may leave a notice in, named in the profile, as many servers give every
 * account; this one's accounts have none. For a server that keeps access rules in `.acl` files.
 */
export const withInbox = ({ name, storage, webId }: Person): Record<string, string> => ({
  [`${storage}inbox/`]: "",
  [`${storage}inbox/.acl`]: `
    @prefix acl: <http://www.w3.org/ns/auth/acl#>.
    <#owner> a acl:Authorization; acl:agent <${webId}>; acl:accessTo <./>; acl:default <./>;
      acl:mode acl:Read, acl:Write, acl:Control.
    <#anyone> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>;
      acl:accessTo <./>; acl:mode acl:Append.`,
  [webId.split("#")[0] as string]: `
    <#me> a <http://xmlns.com/foaf/0.1/Person>; <http://xmlns.com/foaf/0.1/name> "${name}";
      <http://www.w3.org/ns/solid/terms#oidcIssuer> <${POD_ORIGIN}/>;
      <http://www.w3.org/ns/pim/space#storage> <${storage}>;
      <http://www.w3.org/ns/ldp#inbox> <${storage}inbox/>.`,
});

/** Complete the server's own login page, and its consent page when it asks. */
export async function logIn(page: Page, start: () => Promise<void>, person: Person) {
  const [popup] = await Promise.all([page.context().waitForEvent("page"), start()]);
  await completeLogIn(popup, person);
}

/** The suite opens this in a popup. SolidOS visits the same form in its own tab. */
export async function completeLogIn(popup: Page, person: Person) {
  // A browser the server remembers offers its last account first.
  const different = popup.getByRole("button", { name: "Use a different account", exact: true });
  // Services name these fields differently, and some repeat the form hidden for small screens.
  const name = popup
    .locator("#email, input[name=username], input[autocomplete=username]")
    .filter({ visible: true })
    .first();
  const password = popup.locator("input[type=password]").filter({ visible: true }).first();
  // The form can show for a moment before the remembered account replaces it.
  await expect(async () => {
    if (await different.isVisible()) await different.click();
    await name.fill(person.email, { timeout: 2000 });
    await password.fill(person.password, { timeout: 2000 });
    // Community Solid Server ignores Enter until its script has enabled this button.
    if (!HOST)
      await expect(popup.getByRole("button", { name: "Log in", exact: true })).toBeEnabled({
        timeout: 2000,
      });
  }).toPass({ timeout: 30_000 });
  await password.press("Enter");
  const agree = popup.getByRole("button", { name: /^(Authorize|Allow|Approve|Continue)$/ });
  const agreed = agree.click().catch((error) => {
    // A remembered agreement closes the window without asking. Any other failure is a real one.
    if (!popup.isClosed()) throw error;
  });
  await Promise.race([agreed, popup.waitForEvent("close")]);
}

export async function signIn(page: Page, person: Person) {
  await page.goto("/signin");
  const provider = page.getByRole("button", { name: HOST?.name ?? "Test pods" }).first();
  await expect(provider).toBeEnabled();
  await logIn(page, () => provider.click(), person);
  // Ends before the test's own limit: running out of time never counts as a known gap.
  await page.waitForURL((url) => !/^\/(signin|auth)/.test(url.pathname), { timeout: 45_000 });
}

export interface SignedIn {
  person: Person;
  context: BrowserContext;
  /** Closes the browser, after deleting what a run made on a hosted service. */
  close: () => Promise<void>;
}

export async function signedIn(browser: Browser, label?: string): Promise<SignedIn> {
  const hosted = HOST && hostedPerson(label);
  const person = hosted ?? (await createPerson(browser, label));
  const context = await newContext(browser);
  if (hosted) recordCreated(context);
  const page = await context.newPage();
  await signIn(page, person);
  await page.close();
  const close = async () => {
    try {
      if (hosted) await deleteCreated(await context.newPage(), hosted, requestAs);
    } finally {
      await context.close();
    }
  };
  return { person, context, close };
}

/**
 * Wait until the page has stopped talking to the pod. Apps show a change before it is saved, so a
 * test that reloads straight away would be asking whether an unfinished save survives. Each look
 * first has the page answer: one busy preparing something sends nothing, but has not finished.
 */
export async function settled(page: Page) {
  // WebKit may report a request's start and never its end once a service worker has the page.
  // The page's own count, above, still says when each was answered, though not when all of an
  // answer had arrived: so WebKit has to be quiet for longer.
  const waiting = () => (LIVE_BROWSER === "webkit" ? 0 : (pending.get(page)?.size ?? 0));
  let quiet = 0;
  let longest = 0;
  let looks = 0;
  let seen = begun.get(page);
  const watched = expect
    .poll(
      async () => {
        const answered = await page
          .evaluate(async () => {
            await new Promise<void>((done) => setTimeout(done));
            return !(window as { asked?: Set<unknown> }).asked?.size;
          })
          .then(
            (idle) => idle,
            // The page was replaced while it was asked: look again.
            () => false,
          );
        // One that came and went between two looks counts too.
        const same = seen === begun.get(page);
        seen = begun.get(page);
        quiet = answered && same && !waiting() ? quiet + 1 : 0;
        longest = Math.max(longest, quiet);
        looks++;
        return quiet;
      },
      { intervals: [100], timeout: 45_000, message: "the page never stopped using the pod" },
    )
    // Sheets looks for other people's edits about every 13 looks, so more would never come.
    .toBeGreaterThan(LIVE_BROWSER === "webkit" ? 9 : 6);
  await watched.catch(async (error) => {
    const asked = await page
      .evaluate(() =>
        [...((window as { asked?: Set<{ url: string; at: number }> }).asked ?? [])].map(
          ({ url, at }) => `${url} (${Math.round((Date.now() - at) / 1000)} s)`,
        ),
      )
      .catch(() => []);
    console.log(
      `${new URL(page.url()).pathname} still waits for: ${asked.join(", ") || "nothing"}; ` +
        `quiet for ${longest} of ${looks} looks at most`,
    );
    throw error;
  });
}

/** Everything the page asked the pod since the last call, in order, once it has settled. */
export async function podRequests(page: Page): Promise<Sent[]> {
  await settled(page);
  return (asked.get(page)?.splice(0) ?? []).sort((a, b) => a.start - b.start);
}

/**
 * Do something that saves, and hold what it asks the pod to a budget. Each request that waits for
 * the one before adds a journey to the server and back, which this machine hides and a pod in
 * another country does not: twenty in a row is seconds before anything is saved. What the page
 * reads after its last write holds up no save, and how much of that lines up is chance: those
 * reads count only towards the total.
 */
export async function withinBudget(
  page: Page,
  budget: { chain: number; requests: number },
  save: () => Promise<unknown>,
) {
  await podRequests(page);
  await save();
  const sent = await podRequests(page);
  // Renewing a sign-in is a POST too, and saves nothing.
  const lastWrite = sent.findLastIndex(
    ({ request }) => !/^(GET|HEAD|OPTIONS) |\/\.(oidc|account)\//.test(request),
  );
  expect(lastWrite, "saves something").toBeGreaterThanOrEqual(0);
  const chain = longestChain(sent.slice(0, lastWrite + 1));
  const description = `${chain.length} in sequence, ${sent.length} requests`;
  test.info().annotations.push({ type: "pod", description });
  expect
    .soft(chain.length, `waits for too many requests in turn:\n${chain.join("\n")}`)
    .toBeLessThanOrEqual(budget.chain);
  expect.soft(sent.length, "sends too many requests").toBeLessThanOrEqual(budget.requests);
}

/** What a wide window keeps beside the page: on a phone it opens from the button at the top. */
export async function sidebar(page: Page) {
  if (PHONE) await page.getByRole("button", { name: "Toggle sidebar", exact: true }).click();
}

const calendars = (page: Page) => page.getByRole("navigation", { name: "Calendar navigation" });
/** Calendar's list of calendars, which a phone keeps in the sidebar. */
export async function showCalendars(page: Page) {
  if (PHONE && !(await calendars(page).isVisible())) await sidebar(page);
  await expect(calendars(page)).toBeVisible();
}
/** Back to the events, which the sidebar covers on a phone. */
export async function hideCalendars(page: Page) {
  if (!PHONE || !(await calendars(page).isVisible())) return;
  await page.keyboard.press("Escape");
  await expect(calendars(page)).toBeHidden();
}

/** The bell: a tray beside the page, or on a phone the page of all notices. */
export const bell = (page: Page) =>
  page.getByRole(PHONE ? "link" : "button", { name: /^Notifications/ });

/** Opens the share dialog of a Tasks project, which a phone keeps in the project's menu. */
export async function shareProject(page: Page) {
  if (PHONE) {
    await page.getByRole("main").getByRole("button", { name: "More options", exact: true }).click();
    await page.getByRole("menuitem", { name: "Share…", exact: true }).click();
  } else await page.getByRole("button", { name: "Share", exact: true }).click();
}

/** Opens the share dialog of a board, which a phone keeps in the board's menu. */
export async function shareBoard(page: Page) {
  if (PHONE) {
    await page.getByRole("button", { name: "Board menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "Share…", exact: true }).click();
  } else await page.getByRole("button", { name: "Share", exact: true }).click();
}

/** Opens the row for a new task: by its key, or on a phone by the round button. */
export async function quickAdd(page: Page) {
  if (PHONE)
    await page
      .getByRole("button", { name: "Add task", exact: true })
      .filter({ visible: true })
      .last()
      .click();
  else await page.keyboard.press("q");
}

/** Opens Drive's dialog for a new folder, which a phone has under the round New button. */
export async function newFolder(page: Page) {
  if (PHONE) {
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: /^New folder/ }).click();
  } else await page.getByRole("button", { name: "New folder", exact: true }).first().click();
}

/** Opens the menu of a file in Drive: a right click, or on a phone the button at the row's end. By
 * finger, because a mouse left lying over a menu keeps choosing what is under it. */
export const fileMenu = (row: Locator) =>
  PHONE
    ? row.getByRole("button", { name: /^More actions for / }).tap()
    : row.click({ button: "right" });

/** Opens a file in Drive with this app, from the file's menu. */
export async function openWith(row: Locator, app: RegExp) {
  await fileMenu(row);
  const page = row.page();
  const others = page.getByRole("menuitem", { name: "Open with", exact: true });
  const chosen = page.getByRole("menuitem", { name: app });
  if (PHONE) {
    await others.tap();
    await chosen.tap();
  } else {
    await others.press("ArrowRight");
    await chosen.click();
  }
}

/** Holds a finger on something, as a phone opens the menu a mouse finds beside it. */
export async function hold(on: Locator) {
  const { x, y, width, height } = (await on.boundingBox()) as NonNullable<
    Awaited<ReturnType<Locator["boundingBox"]>>
  >;
  const finger = await on.page().context().newCDPSession(on.page());
  const touchPoints = [{ x: x + width / 2, y: y + height / 2 }];
  await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
  await on.page().waitForTimeout(700);
  await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await finger.detach();
}

/** Types in the search box at the top, which a phone opens from a button. */
export async function searchFor(page: Page, text: string) {
  if (PHONE)
    await page
      .getByRole("button", { name: /^Search/ })
      .first()
      .click();
  await page.locator("input[data-global-search]").fill(text);
}

/** Sends what is in a Chat composer. Enter starts a new line on a phone. */
export async function sendMessage(page: Page, composer: Locator) {
  if (PHONE) await page.getByRole("button", { name: "Send message", exact: true }).click();
  else await composer.press("Enter");
}

/** Opens one of the menus of a spreadsheet. A phone has one button for all of them. */
export async function sheetMenu(page: Page, name: string) {
  if (PHONE) {
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  } else
    await page
      .getByRole("navigation", { name: "Spreadsheet menus" })
      .getByRole("button", { name, exact: true })
      .click();
}

/** The open spreadsheet as the CSV a person can download: its cells are drawn on a canvas. */
export async function sheetCsv(page: Page): Promise<string> {
  await page.locator('canvas[id^="univer-sheet-main-canvas"]').first().waitFor();
  await sheetMenu(page, "File");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Download current sheet as CSV", exact: true }).click(),
  ]);
  return (await readFile(await download.path(), "utf8")).trim();
}

/** Why a journey failed, in the log: the pictures and traces stay on the machine that ran it. */
export async function describePage(page: Page) {
  // A hosted account is somebody's: nothing it holds belongs in a public log.
  if (HOST) return;
  const shown = await page
    .getByRole("main")
    .first()
    .innerText({ timeout: 2_000 })
    .catch(() => "(no main part)");
  const requests = history.get(page)?.join("\n");
  console.log(
    `${new URL(page.url()).pathname} showed:\n${shown.slice(0, 1_500)}\nThe page's last pod requests and errors:\n${requests}`,
  );
}

/**
 * One signed-in person per worker, starting from an empty pod. Tests in a worker share that pod,
 * as one person's apps do, so each names what it creates. A page that throws, or that asks its own
 * pod for something it is refused, fails its test.
 */
export const test = base.extend<{ page: Page }, { me: SignedIn }>({
  me: [
    async ({ browser }, use) => {
      const me = await signedIn(browser);
      await use(me);
      await me.close();
    },
    { scope: "worker" },
  ],
  page: async ({ me }, use, info) => {
    const page = await me.context.newPage();
    const problems = pageErrors;
    problems.length = 0;
    page.on("response", (response) => {
      // A stranger's question, asked on purpose: whether a private name can be seen on an ACP pod,
      // and which folder above the WebID is the pod when its profile does not say (CSS 8).
      const request = response.request();
      const asStranger = request.method() === "HEAD" && !request.headers().authorization;
      if (
        [401, 403].includes(response.status()) &&
        response.url().startsWith(me.person.storage) &&
        !asStranger
      )
        problems.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    });
    await use(page);
    if (info.status !== info.expectedStatus) await describePage(page);
    await page.close();
    expect.soft(problems.splice(0)).toEqual([]);
  },
});
export { expect };

/**
 * Let anyone read `folder` and whatever is made in it later, as another app or a server's own
 * defaults might. Written with the person's own credentials, by nothing of the suite's.
 */
export async function openToEveryone(browser: Browser, person: Person, folder: string) {
  const context = await newContext(browser);
  try {
    const page = await context.newPage();
    await page.goto(`${POD_ORIGIN}/.account/login/password/`);
    const status = await page.evaluate(
      async ({ person, folder }) => {
        const post = async (url: string, body: unknown) => {
          const response = await fetch(url, {
            method: "POST",
            headers: { accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          if (!response.ok) throw new Error(`Account API ${response.status}`);
          return response.json();
        };
        await post("/.account/login/password/", { email: person.email, password: person.password });
        const { controls } = await (
          await fetch("/.account/", { headers: { accept: "application/json" } })
        ).json();
        const client = await post(controls.account.clientCredentials, {
          name: "outside",
          webId: person.webId,
        });
        const encode = (bytes: Uint8Array) =>
          btoa(String.fromCharCode(...bytes))
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replaceAll("=", "");
        const text = (value: unknown) =>
          encode(
            new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)),
          );
        const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
        const keys = await crypto.subtle.generateKey(algorithm, true, ["sign"]);
        const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", keys.publicKey);
        const proof = async (method: string, url: string) => {
          const signed = `${text({ alg: "ES256", typ: "dpop+jwt", jwk: { kty, crv, x, y } })}.${text(
            {
              htm: method,
              htu: url,
              jti: crypto.randomUUID(),
              iat: Math.floor(Date.now() / 1000),
            },
          )}`;
          const signature = await crypto.subtle.sign(
            algorithm,
            keys.privateKey,
            new TextEncoder().encode(signed),
          );
          return `${signed}.${encode(new Uint8Array(signature))}`;
        };
        const tokens = `${location.origin}/.oidc/token`;
        const { access_token } = await (
          await fetch(tokens, {
            method: "POST",
            headers: {
              authorization: `Basic ${btoa(`${encodeURIComponent(client.id)}:${encodeURIComponent(client.secret)}`)}`,
              dpop: await proof("POST", tokens),
              "content-type": "application/x-www-form-urlencoded",
            },
            body: "grant_type=client_credentials&scope=webid",
          })
        ).json();
        const rule = `acl:accessTo <${folder}>; acl:default <${folder}>`;
        const response = await fetch(`${folder}.acl`, {
          method: "PUT",
          headers: {
            authorization: `DPoP ${access_token}`,
            dpop: await proof("PUT", `${folder}.acl`),
            "content-type": "text/turtle",
          },
          body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
[] a acl:Authorization; acl:agent <${person.webId}>; ${rule}; acl:mode acl:Read, acl:Write, acl:Control.
[] a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; ${rule}; acl:mode acl:Read.`,
        });
        return response.status;
      },
      { person, folder },
    );
    expect([200, 201, 205]).toContain(status);
  } finally {
    await context.close();
  }
}
