// AUTHORED-BY Claude Opus 5.6
// Keeps a recorded browser context on one site. Playwright's routes see a request's first address
// only, so each page also gets a guard on response headers that stops a redirect to another origin
// before it is followed. The guard covers the requests that start after it is in place.

import type { BrowserContext, Page, Request, Route } from "playwright";

/** The site's own answer to a request that the browser itself saw no complete answer to. */
export interface SiteAnswer {
  status: number;
  /** The redirect that was not followed. */
  location?: string;
  setCookies: string[];
}

const withoutFragment = (url: string) => url.replace(/#.*$/, "");
const isRedirect = (status: number | undefined): status is number =>
  status !== undefined && status >= 300 && status < 400;

export class SiteGuard {
  /** Other origins that a request or redirect was stopped for. */
  readonly origins = new Set<string>();
  private readonly guards = new WeakMap<Page, Promise<void>>();
  private readonly guarded = new WeakSet<Page>();
  private readonly stopped = new Map<string, SiteAnswer[]>();

  constructor(
    private readonly context: BrowserContext,
    private readonly siteOrigin: string,
  ) {}

  /** Guard new pages and block WebSockets to other origins. Call before the first page opens. */
  async attach(): Promise<void> {
    this.context.on("page", (page) => {
      this.guard(page).catch(() => undefined);
    });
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

  /**
   * Let a request go that may only be redirected within the site. A request that started before
   * its page was guarded, such as a popup's first navigation, is fetched without following a
   * redirect. `onAnswer` receives the answer, because the browser doesn't show its cookies.
   */
  async continue(route: Route, onAnswer: (answer: SiteAnswer) => void): Promise<void> {
    if (!this.isGuarded(route.request())) {
      const response = await route.fetch({ maxRedirects: 0 });
      const status = response.status();
      const { location, ...headers } = response.headers();
      const setCookies = response
        .headersArray()
        .filter((h) => h.name.toLowerCase() === "set-cookie")
        .map((h) => h.value);
      if (!isRedirect(status) || !location) {
        onAnswer({ status, setCookies });
        await route.fulfill({ response });
        return;
      }
      onAnswer({ status, location, setCookies });
      this.leaves(location, route.request().url());
      await route.fulfill({ response, headers });
      return;
    }
    await route.continue();
  }

  private isGuarded(request: Request): boolean {
    try {
      return this.guarded.has(request.frame().page());
    } catch {
      return false; // The page doesn't exist yet.
    }
  }

  /** The site's answer to a request that failed because its redirect was stopped. */
  takeStopped(request: Request): SiteAnswer | undefined {
    return this.stopped.get(`${request.method()} ${withoutFragment(request.url())}`)?.shift();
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
    session.on("Fetch.requestPaused", (event) => {
      const { requestId, request, responseStatusCode: status, responseHeaders = [] } = event;
      const values = (name: string) =>
        responseHeaders.filter((h) => h.name.toLowerCase() === name).map((h) => h.value);
      const [location] = values("location");
      const stop = isRedirect(status) && !!location && this.leaves(location, request.url);
      if (stop) {
        const key = `${request.method} ${withoutFragment(request.url)}`;
        const answer = { status, location, setCookies: values("set-cookie") };
        this.stopped.set(key, [...(this.stopped.get(key) ?? []), answer]);
      }
      // A page that closed meanwhile has nothing left to continue.
      (stop
        ? session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
        : session.send("Fetch.continueRequest", { requestId })
      ).catch(() => undefined);
    });
    const patterns = [{ urlPattern: "*", requestStage: "Response" as const }];
    await session.send("Fetch.enable", { patterns });
    // One more round trip: requests that started before the guard have been reported by now.
    await session.send("Fetch.enable", { patterns });
    this.guarded.add(page);
  }
}
