// AUTHORED-BY Claude Opus 5.6
// Keeps a recorded browser context on one site. Playwright's routes see a request's first address
// only, so each page also gets a guard on response headers that checks each redirect like a first
// request before it is followed. Only pages that a script opens with `context.newPage()` have that
// guard from the start. A page that the site opens itself is closed, and its requests are stopped.
// Nothing tells which frame opens a WebSocket, so every one is closed before it connects. The
// workers of a page get a policy against them, but not every worker can be checked.

import type { BrowserContext, Frame, Page, Request } from "playwright";

/** The site's answer with a redirect that was not followed. */
export interface StoppedAnswer {
  status: number;
  location: string;
  setCookies: string[];
  contentType?: string;
}

/** A request as the policy sees it, also when it comes from a redirect. */
export interface Hop {
  method: string;
  url: string;
}

export interface SitePolicy {
  /** Whether a request within the site may not be sent. */
  refuses(hop: Hop): boolean;
  /** Told of every address that a redirect names, before anything is noted about it. */
  redirected(url: string): void;
}

/** Allows requests over HTTP, and no WebSocket. */
const HTTP_ONLY = "connect-src http: https: blob: data:";

/**
 * Runs in every document before its own scripts. It takes WebRTC and WebTransport away from the
 * page. The policy is for its workers, because Playwright sees no WebSocket of a worker: those
 * from a `blob:` or `data:` address that start once it is in place take it over.
 */
function closeOtherChannels(policy: string): void {
  // A shared worker belongs to no page, so nothing here would see its requests.
  for (const name of [
    "SharedWorker",
    "RTCPeerConnection",
    "webkitRTCPeerConnection",
    "WebTransport",
  ])
    Reflect.deleteProperty(globalThis, name);
  const apply = () => {
    if (!document.head) return false;
    const meta = document.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy";
    meta.content = policy;
    document.head.prepend(meta);
    // A policy stays when its element goes, and the page then looks as the site made it.
    meta.remove();
    return true;
  };
  if (apply()) return;
  const waiting = new MutationObserver(() => {
    if (apply()) waiting.disconnect();
  });
  waiting.observe(document, { childList: true, subtree: true });
}

const withoutFragment = (url: string) => url.replace(/#.*$/, "");

const hasAddress = (frame: Frame) => /^https?:/.test(frame.url());

/** The request that a browser makes to follow a redirect. */
function nextHop(from: Hop, status: number, location: string): Hop | undefined {
  try {
    const url = new URL(location, from.url).href;
    const keeps = status === 307 || status === 308 || /^(?:GET|HEAD)$/i.test(from.method);
    return { url, method: keeps ? from.method : "GET" };
  } catch {
    return undefined;
  }
}

export class SiteGuard {
  /** Other origins that a request or redirect was stopped for. */
  readonly origins = new Set<string>();
  /** Redirects within the site that were stopped by the policy, as "METHOD address". */
  readonly refusedRedirects = new Set<string>();
  /** How many pages the site opened itself. */
  popups = 0;
  /** How many dedicated workers were seen, also ones that failed to start. */
  workers = 0;
  private readonly navigations = new WeakMap<Page, string>();
  private readonly guarded = new WeakSet<Page>();
  /**
   * Whether a frame ever loaded a document into a sandbox without the site's origin. The answer
   * is taken when a document is asked for, and a frame that was sandboxed once stays so.
   */
  private readonly sandboxed = new WeakMap<Frame, boolean>();
  /** Requests on their way, to tell which one an answer belongs to. */
  private readonly open = new Set<Request>();
  private readonly stopped = new WeakMap<Request, StoppedAnswer>();
  private opening = 0;

  constructor(
    private readonly context: BrowserContext,
    private readonly siteOrigin: string,
    private readonly policy: SitePolicy,
  ) {}

  /** Guard new pages and block WebSockets. Call before the first page opens. */
  async attach(): Promise<void> {
    const { context } = this;
    context.on("request", (request) => this.open.add(request));
    for (const end of ["requestfinished", "requestfailed"] as const)
      context.on(end as "requestfinished", (request) => this.open.delete(request));
    context.on("page", (page) => {
      // A page that a script opens is announced before the script gets it.
      if (!this.opening) this.closePopup(page);
    });
    const open = context.newPage.bind(context);
    context.newPage = async () => {
      this.opening++;
      try {
        const page = await open();
        page.on("worker", () => this.workers++);
        await this.guard(page);
        this.guarded.add(page);
        return page;
      } finally {
        this.opening--;
        if (!this.opening)
          for (const page of context.pages()) if (!this.guarded.has(page)) this.closePopup(page);
      }
    };
    await context.addInitScript(closeOtherChannels, HTTP_ONLY);
    await context.routeWebSocket(
      () => true,
      (socket) => {
        this.leaves(socket.url().replace(/^ws/, "http"));
        void socket.close();
      },
    );
  }

  private closePopup(page: Page): void {
    this.popups++;
    page.close().catch(() => undefined);
  }

  /** Whether a request comes from a page that the site opened itself, or from no page. */
  fromPopup(request: Request): boolean {
    try {
      return !this.guarded.has(request.frame().page());
    } catch {
      return true; // The request that opens a popup has no frame yet.
    }
  }

  /**
   * Whether a request may be sent at all. Its redirects must be checked, so its page has had the
   * guard from the start and its frame is in the page's process. A sandbox gets its document only,
   * and a frame whose own document has no address, such as a `srcdoc`, gets nothing for it.
   */
  async covers(request: Request): Promise<boolean> {
    try {
      const frame = request.frame();
      if (this.fromPopup(request)) return false;
      if (!frame.parentFrame()) return true;
      if (request.isNavigationRequest()) {
        // Sandboxing starts with a document, whatever the page does to the attribute later.
        // Another check of the frame may have ended first, so an answer never replaces a "yes".
        const sandboxed = this.sandboxed.get(frame) || (await this.inSandbox(frame));
        if (!this.sandboxed.get(frame)) this.sandboxed.set(frame, sandboxed);
      } else if (!hasAddress(frame) || this.sandboxed.get(frame) !== false) return false;
      return !(await this.runsApart(frame));
    } catch {
      return false;
    }
  }

  /** Whether a frame, or one around it, has a sandbox that takes the site's origin away. */
  private async inSandbox(frame: Frame): Promise<boolean> {
    const parent = frame.parentFrame();
    if (!parent) return false;
    // Nothing tells whether a document without an address was loaded into a sandbox.
    if (parent.parentFrame() && (this.sandboxed.get(parent) !== false || !hasAddress(parent)))
      return true;
    let timer: NodeJS.Timeout | undefined;
    // A page that waits for this very request can't answer.
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(""), 2_000);
    });
    const attribute = frame.frameElement().then((element) => element.getAttribute("sandbox"));
    try {
      const sandbox = await Promise.race([attribute, late]);
      if (sandbox !== null && !/(?:^|\s)allow-same-origin(?:\s|$)/i.test(sandbox)) return true;
      return await this.inSandbox(parent);
    } finally {
      clearTimeout(timer);
      attribute.catch(() => undefined);
    }
  }

  /** Whether a frame, such as a sandboxed one, has a process that its page's guard doesn't see. */
  private async runsApart(frame: Frame): Promise<boolean> {
    try {
      const session = await this.context.newCDPSession(frame);
      await session.detach();
      return true;
    } catch (error) {
      return !/does not have a separate CDP session/i.test(String(error));
    }
  }

  /** True for a network address on another origin; it is noted. */
  leaves(href: string): boolean {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return false;
    }
    if (!/^https?:$/.test(url.protocol) || url.origin === this.siteOrigin) return false;
    this.origins.add(url.origin);
    return true;
  }

  /** Whether a redirect may not be followed; the reason is noted. */
  private stops(hop: Hop | undefined): boolean {
    if (!hop) return true;
    this.policy.redirected(hop.url);
    if (this.leaves(hop.url)) return true;
    if (!/^https?:/.test(hop.url) || !this.policy.refuses(hop)) return false;
    this.refusedRedirects.add(`${hop.method} ${hop.url}`);
    return true;
  }

  /** The site's answer to a request that failed because its redirect was stopped, if it is known. */
  stoppedAnswer(request: Request): StoppedAnswer | undefined {
    return this.stopped.get(request);
  }

  /** Where the page's last navigation was redirected to when it was stopped, once. */
  takeStoppedNavigation(page: Page): string | undefined {
    const location = this.navigations.get(page);
    this.navigations.delete(page);
    return location;
  }

  /** The one request on its way that an answer can belong to. */
  private requestOf(page: Page, { method, url }: Hop): Request | undefined {
    const matching = [...this.open].filter((request) => {
      try {
        return (
          request.method() === method &&
          withoutFragment(request.url()) === withoutFragment(url) &&
          request.frame().page() === page
        );
      } catch {
        return false;
      }
    });
    return matching.length === 1 ? matching[0] : undefined;
  }

  /** Resolves once every request that the page starts from now on is guarded. */
  private async guard(page: Page): Promise<void> {
    const session = await this.context.newCDPSession(page);
    const { targetInfo } = await session.send("Target.getTargetInfo");
    session.on("Fetch.requestPaused", (event) => {
      const { requestId, request, responseStatusCode: status = 0, responseHeaders = [] } = event;
      let stop = true;
      try {
        const values = (name: string) =>
          responseHeaders.filter((h) => h.name.toLowerCase() === name).map((h) => h.value);
        const [location] = values("location");
        const from = { method: request.method, url: request.url };
        const redirects = status >= 300 && status < 400 && location !== undefined;
        const hop = redirects ? nextHop(from, status, location) : undefined;
        stop = redirects && this.stops(hop);
        if (stop && hop && location !== undefined) {
          const [contentType] = values("content-type");
          const sent = this.requestOf(page, from);
          if (sent)
            this.stopped.set(sent, {
              status,
              location,
              setCookies: values("set-cookie"),
              ...(contentType ? { contentType } : {}),
            });
          // The main frame has the id of its page.
          if (event.resourceType === "Document" && event.frameId === targetInfo.targetId)
            this.navigations.set(page, hop.url);
        }
      } finally {
        // A worker's script from the network brings its own policy. An icon is "Other" too.
        const worker = event.resourceType === "Other" && status >= 200 && status < 300;
        const policy = {
          name: "Content-Security-Policy",
          value: `${HTTP_ONLY}; worker-src 'none'`,
        };
        (stop
          ? session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" })
          : worker
            ? session.send("Fetch.continueResponse", {
                requestId,
                responseCode: status,
                // Chromium refuses a status that it has no phrase for.
                responsePhrase: event.responseStatusText || "OK",
                responseHeaders: [...responseHeaders, policy],
              })
            : session.send("Fetch.continueRequest", { requestId })
        )
          // Without its policy the answer isn't used, and the request must not wait for ever.
          .catch(() =>
            session.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }),
          )
          .catch(() => undefined);
      }
    });
    const patterns = [{ urlPattern: "*", requestStage: "Response" as const }];
    await session.send("Fetch.enable", { patterns });
  }
}
