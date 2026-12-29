// AUTHORED-BY Claude Opus 5.6
// Keeps a recorded browser context on one site. Playwright's routes see a request's first address
// only, so each page also gets a guard on response headers that checks each redirect like a first
// request before it is followed. The guard covers the requests that start after it is in place.

import { randomUUID } from "node:crypto";
import type { BrowserContext, Frame, Page, Request, Route } from "playwright";

/** The site's own answer to a request that the browser itself saw no complete answer to. */
export interface SiteAnswer {
  status: number;
  /** The redirect that was not followed. */
  location?: string;
  setCookies: string[];
  contentType?: string;
}

/** A request as the policy sees it, also when it comes from a redirect. */
export interface Hop {
  method: string;
  url: string;
  /** Playwright's name for it: document, xhr, fetch, … */
  resourceType: string;
}

const MAX_HOPS = 20;
/** How long after a guard is in place a request that started earlier may still be reported. */
const SETTLE_MS = 500;

/** The frame of a request; undefined while its page doesn't exist yet. */
function frameOf(request: Request): Frame | undefined {
  try {
    return request.frame();
  } catch {
    return undefined;
  }
}

const withoutFragment = (url: string) => url.replace(/#.*$/, "");
const isRedirect = (status: number | undefined): status is number =>
  status !== undefined && status >= 300 && status < 400;

/** The request that a browser makes to follow a redirect. */
function nextHop(from: Hop, status: number, location: string): Hop | undefined {
  try {
    const url = new URL(location, from.url).href;
    const keeps = status === 307 || status === 308 || /^(?:GET|HEAD)$/i.test(from.method);
    return { ...from, url, method: keeps ? from.method : "GET" };
  } catch {
    return undefined;
  }
}

export class SiteGuard {
  /** Other origins that a request or redirect was stopped for. */
  readonly origins = new Set<string>();
  /** Redirects within the site that were stopped by the policy, as "METHOD address". */
  readonly refusedRedirects = new Set<string>();
  /** An address that is never sent; the stand-in page waits for it. */
  readonly holdUrl: string;
  private readonly navigations = new WeakMap<Page, string>();
  private readonly guards = new WeakMap<Page, Promise<void>>();
  private readonly guarded = new WeakSet<Page>();
  private readonly stopped = new Map<string, SiteAnswer[]>();

  constructor(
    private readonly context: BrowserContext,
    private readonly siteOrigin: string,
    /** Whether a request within the site may not be sent. */
    private readonly refuses: (hop: Hop) => boolean,
  ) {
    this.holdUrl = `${siteOrigin}/.hold-${randomUUID()}.js`;
  }

  /** Guard new pages and block WebSockets to other origins. Call before the first page opens. */
  async attach(): Promise<void> {
    this.context.on("page", (page) => {
      this.guard(page).catch(() => undefined);
    });
    // A page that a script opens is guarded before the script gets it.
    const open = this.context.newPage.bind(this.context);
    this.context.newPage = async () => {
      const page = await open();
      await this.guard(page);
      this.guarded.add(page);
      return page;
    };
    await this.context.routeWebSocket(
      (url) => this.leaves(url.href.replace(/^ws/, "http")),
      (socket) => {
        void socket.close();
      },
    );
  }

  /** True for a network address on another origin; it is noted. */
  leaves(href: string, base?: string): boolean {
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      return false;
    }
    if (!/^https?:$/.test(url.protocol) || url.origin === this.siteOrigin) return false;
    this.origins.add(url.origin);
    return true;
  }

  /** Whether a redirect may not be followed; the reason is noted. */
  private stops(from: Hop, status: number, location: string): boolean {
    const hop = nextHop(from, status, location);
    if (!hop) return true;
    if (this.leaves(hop.url)) return true;
    if (!/^https?:/.test(hop.url) || !this.refuses(hop)) return false;
    this.refusedRedirects.add(`${hop.method} ${hop.url}`);
    return true;
  }

  /**
   * Let a request go whose redirects are checked. A request that may have started before its page
   * was guarded is never left to the browser. For a popup's first page the browser gets a stand-in
   * that goes to the same address once the guard is in place (`onStandIn`). Anything else is
   * fetched here one hop at a time, and `onAnswer` receives the site's answers.
   */
  async continue(
    route: Route,
    onAnswer: (answer: SiteAnswer) => void,
    onStandIn: () => void,
  ): Promise<void> {
    const request = route.request();
    if (request.url() === this.holdUrl) return; // Ends when the stand-in is left.
    const frame = frameOf(request);
    if (frame && this.guarded.has(frame.page())) {
      await route.continue();
      return;
    }
    let hop: Hop = {
      method: request.method(),
      url: request.url(),
      resourceType: request.resourceType(),
    };
    const document = hop.resourceType === "document";
    if (document && hop.method === "GET" && !frame?.parentFrame()) {
      onStandIn();
      await this.standIn(route, hop.url);
      return;
    }
    for (let hops = 0; ; hops++) {
      const response = await route.fetch({ url: hop.url, method: hop.method, maxRedirects: 0 });
      const status = response.status();
      const { location, ...headers } = response.headers();
      const setCookies = response
        .headersArray()
        .filter((h) => h.name.toLowerCase() === "set-cookie")
        .map((h) => h.value);
      const contentType = headers["content-type"];
      const answer = { status, setCookies, ...(contentType ? { contentType } : {}) };
      if (!isRedirect(status) || !location) {
        onAnswer(answer);
        await route.fulfill({ response });
        return;
      }
      onAnswer({ ...answer, location });
      const next = nextHop(hop, status, location);
      if (
        !next ||
        this.stops(hop, status, location) ||
        hops >= MAX_HOPS ||
        // Only an address can be handed on, not a body.
        (document ? next.method !== "GET" : next.method !== hop.method)
      ) {
        await route.fulfill({ response, headers });
        return;
      }
      if (document) {
        await this.standIn(route, next.url);
        return;
      }
      hop = next;
    }
  }

  /** Answer a page request with a page that waits for the guard and then goes to `url`. */
  private async standIn(route: Route, url: string): Promise<void> {
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      // The script keeps the page loading, so that nobody takes it for the site's.
      body: `<!doctype html><script src="${this.holdUrl}"></script>`,
    });
    const request = route.request();
    // The page of a popup exists once its first answer began.
    let frame = frameOf(request);
    for (let i = 0; !frame && i < 250; i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      frame = frameOf(request);
    }
    if (!frame) return;
    const page = frame.page();
    await this.guard(page);
    // A popup that holds only the stand-in started nothing else.
    if (!frame.parentFrame()) this.guarded.add(page);
    await frame.evaluate((next) => window.location.replace(next), url).catch(() => undefined);
  }

  /**
   * The site's answer to a request that failed because its redirect was stopped. A request that
   * failed for another reason has none, and answers that can't be told apart are left out.
   */
  takeStopped(request: Request): SiteAnswer | undefined {
    if (!/BLOCKED_BY_CLIENT/i.test(request.failure()?.errorText ?? "")) return;
    const key = `${request.method()} ${withoutFragment(request.url())}`;
    const answers = this.stopped.get(key) ?? [];
    if (answers.length === 1) this.stopped.delete(key);
    return answers.length === 1 ? answers[0] : undefined;
  }

  /** Where the page's last navigation was redirected to when it was stopped, once. */
  takeStoppedNavigation(page: Page): string | undefined {
    const location = this.navigations.get(page);
    this.navigations.delete(page);
    return location;
  }

  /** Resolves once every request that the page starts from now on is guarded. */
  guard(page: Page): Promise<void> {
    let guard = this.guards.get(page);
    if (!guard) {
      guard = this.start(page);
      this.guards.set(page, guard);
    }
    return guard;
  }

  private async start(page: Page): Promise<void> {
    const session = await this.context.newCDPSession(page);
    const { targetInfo } = await session.send("Target.getTargetInfo");
    session.on("Fetch.requestPaused", (event) => {
      const { requestId, request, responseStatusCode: status, responseHeaders = [] } = event;
      const values = (name: string) =>
        responseHeaders.filter((h) => h.name.toLowerCase() === name).map((h) => h.value);
      const [location] = values("location");
      const from = {
        method: request.method,
        url: request.url,
        resourceType: event.resourceType.toLowerCase(),
      };
      const stop = isRedirect(status) && !!location && this.stops(from, status, location);
      if (stop) {
        const key = `${request.method} ${withoutFragment(request.url)}`;
        const [contentType] = values("content-type");
        const answer = {
          status,
          location,
          setCookies: values("set-cookie"),
          ...(contentType ? { contentType } : {}),
        };
        this.stopped.set(key, [...(this.stopped.get(key) ?? []), answer]);
        // The main frame has the id of its page.
        if (from.resourceType === "document" && event.frameId === targetInfo.targetId)
          this.navigations.set(page, new URL(location, request.url).href);
      }
      // A page that closed meanwhile has nothing left to continue.
      (stop
        ? session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
        : session.send("Fetch.continueRequest", { requestId })
      ).catch(() => undefined);
    });
    const patterns = [{ urlPattern: "*", requestStage: "Response" as const }];
    await session.send("Fetch.enable", { patterns });
    setTimeout(() => this.guarded.add(page), SETTLE_MS).unref();
  }
}
