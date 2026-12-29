// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// Records every same-origin request a browser context makes, without credentials, and enforces the
// learning rule: outside a demonstration (or the user-authorised login) no non-GET request leaves
// the browser. Blocked requests are kept in the trace as evidence of candidate writes.

import { createHmac, randomBytes } from "node:crypto";
import {
  parseSetCookie,
  registerSecret,
  type SecretCookie,
  staleVerificationResponse,
  VERIFICATION_EVIDENCE_LIMIT,
} from "@jeswr/site-executor";
import type { BrowserContext, Frame, Page, Request, Response } from "playwright";
import { formFields } from "./form-body.js";
import { isCsrfFieldName } from "./forms.js";
import { responseFlash, responsePageError } from "./response-evidence.js";
import { discoverCredentialSources } from "./session-tokens.js";
import { type Hop, type SiteAnswer, SiteGuard } from "./site-guard.js";
import type { Phase, RecordedRequest } from "./types.js";
import { linkedCredentials, urlCredentials } from "./url-credentials.js";
import { isDangerousLink, isStatic, truncate, tryJson } from "./util.js";
import { captureVerificationEvidence } from "./verification-evidence.js";

export const BODY_LIMIT = 256 * 1024;

const SENSITIVE_FIELD =
  /pass(word)?|pwd|secret|token|csrf|xsrf|otp|cvv|cvc|card-?number|cardnumber|form[_-]?key|pin$/i;
const SENSITIVE_HEADER = /csrf|xsrf|token|api-?key|secret|session/i;
const TEXT_TYPES = /text\/|json|javascript|xml|x-www-form-urlencoded/i;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function parseCookieHeader(header: string | undefined): Array<[string, string]> {
  if (!header) return [];
  return header
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf("=");
      return (i > 0 ? [p.slice(0, i), p.slice(i + 1)] : [p, ""]) as [string, string];
    });
}

/** Replace the values of credential-like fields in a form or JSON body. */
export function redactBody(
  body: string | undefined,
  contentType: string | undefined,
): string | undefined {
  if (body === undefined) return undefined;
  if (/multipart\/form-data/i.test(contentType ?? "")) {
    const fields = formFields(body, contentType ?? "");
    if (!fields) return "[omitted: unsupported multipart]";
    const boundary = /\bboundary=(?:"([^"\r\n]+)"|([^;\s]+))/i.exec(contentType ?? "");
    const marker = boundary?.[1] ?? boundary?.[2];
    return `${fields
      .map(
        ([name, value]) =>
          `--${marker}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${SENSITIVE_FIELD.test(name) ? "[redacted]" : value}\r\n`,
      )
      .join("")}--${marker}--\r\n`;
  }
  if (/json/i.test(contentType ?? "") || /^\s*\{/.test(body)) {
    try {
      const parsed = JSON.parse(body) as unknown;
      const walk = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(walk);
        if (v !== null && typeof v === "object") {
          return Object.fromEntries(
            Object.entries(v).map(([k, x]) => [
              k,
              SENSITIVE_FIELD.test(k) ? "[redacted]" : walk(x),
            ]),
          );
        }
        return v;
      };
      return JSON.stringify(walk(parsed));
    } catch (error) {
      if (error instanceof RangeError) return "[omitted: unsupported JSON]";
      // fall through to form handling
    }
  }
  if (/x-www-form-urlencoded/i.test(contentType ?? "") || /^[^\s=&]+=[^\s]*$/.test(body)) {
    const params = new URLSearchParams(body);
    const out = new URLSearchParams();
    for (const [k, v] of params) out.append(k, SENSITIVE_FIELD.test(k) ? "[redacted]" : v);
    return out.toString();
  }
  return body;
}

/** Strip credentials from request headers; report cookie names, auth scheme and cookie-copied headers. */
export function sanitiseHeaders(headers: Record<string, string>): {
  requestHeaders: Record<string, string>;
  cookieNames: string[];
  authScheme?: string;
  headersFromCookies: Record<string, string>;
} {
  const cookies = parseCookieHeader(headers.cookie);
  const requestHeaders: Record<string, string> = {};
  const headersFromCookies: Record<string, string> = {};
  let authScheme: string | undefined;
  for (const [rawName, value] of Object.entries(headers)) {
    const name = rawName.toLowerCase();
    if (name === "cookie" || name === "proxy-authorization") continue;
    if (name === "authorization") {
      authScheme = /^(\S+)/.exec(value)?.[1];
      continue;
    }
    const fromCookie = value.length >= 8 ? cookies.find(([, v]) => v === value)?.[0] : undefined;
    if (fromCookie) headersFromCookies[name] = fromCookie;
    requestHeaders[name] = fromCookie || SENSITIVE_HEADER.test(name) ? "[redacted]" : value;
  }
  const out: ReturnType<typeof sanitiseHeaders> = {
    requestHeaders,
    cookieNames: cookies.map(([n]) => n),
    headersFromCookies,
  };
  if (authScheme) out.authScheme = authScheme;
  return out;
}

/** The one sign-in submission that may leave the browser. */
export interface LoginGrant {
  /** The frame that the form is in. */
  frame: Frame;
  url: string;
  /** What else the form submits to say what it does, such as `action=login`. */
  fixed: { name: string; value: string }[];
  username: { name: string; value: string };
  password: { name: string; value: string };
}

const USERNAME_KEY = /user|e-?mail|login|account|name|identifier/i;
const PASSWORD_KEY = /pass|pwd|^pw$|secret/i;

/**
 * Whether a POST body is the form's submission: its fields with the credentials and everything that
 * the form fixes, or a JSON object with both credentials under names that say so.
 */
function submitsCredentials(grant: LoginGrant, body: string | null, contentType: string): boolean {
  if (!body || body.length > BODY_LIMIT) return false;
  const fields = formFields(body, contentType);
  if (fields)
    return [grant.username, grant.password, ...grant.fixed].every(({ name, value }) => {
      const sent = fields.filter(([k]) => k === name);
      return sent.length > 0 && sent.every(([, v]) => v === value);
    });
  if (!/json/i.test(contentType)) return false;
  const has = (entries: [string, unknown][], field: LoginGrant["username"], named: RegExp) =>
    entries.some(([k, v]) => v === field.value && (k === field.name || named.test(k)));
  let found = false;
  const open = [tryJson(body)];
  while (open.length) {
    const value = open.pop();
    if (value === null || typeof value !== "object") continue;
    const entries = Object.entries(value);
    // A name that the form fixes may not say something else.
    if (grant.fixed.some(({ name, value: v }) => entries.some(([k, x]) => k === name && x !== v)))
      return false;
    found ||=
      !Array.isArray(value) &&
      has(entries, grant.username, USERNAME_KEY) &&
      has(entries, grant.password, PASSWORD_KEY);
    for (const [, member] of entries) open.push(member);
  }
  return found;
}

export class Recorder {
  phase: Phase = "crawl";
  /** The longest wait for responses that are still open, such as an event stream. */
  flushTimeoutMs = 5_000;
  /** Set just before the password form is submitted; the first matching POST uses it up. */
  loginGrant: LoginGrant | undefined;
  demonstration: string | undefined;
  readonly trace: RecordedRequest[] = [];
  /** Explicit credentials from evidence-only bodies and replay preparation; never returned. */
  readonly secrets = new Set<string>();
  private readonly concreteSecrets = new Set<string>();
  private readonly selectorSecrets = new Map<string, Set<string>>();
  private seq = 0;
  private readonly contextKey = randomBytes(32);
  private readonly pending = new Set<Promise<void>>();
  private readonly entries = new Map<Request, RecordedRequest>();
  private readonly blocked = new WeakSet<Request>();
  private readonly loginRequests = new WeakSet<Request>();
  /** Requests whose answer the guard took, with what the browser got instead. */
  private readonly guardAnswered = new WeakSet<Request>();
  /** The next address of a page that the guard sent on, by the request that led there. */
  private readonly sentOn = new Map<string, RecordedRequest>();
  private site: SiteGuard | undefined;

  constructor(
    readonly siteOrigin: string,
    private readonly onCookie?: (cookie: SecretCookie, loginResponse: boolean) => void,
  ) {}

  /** Opaque within this profiling run, with a random key preventing guesses of short credentials. */
  authenticationContext(
    headers: Record<string, string>,
    cookies?: readonly SecretCookie[],
  ): string {
    const h = new Headers(headers);
    const cookiePairs = cookies
      ? cookies.map((cookie) => [cookie.name, cookie.value])
      : parseCookieHeader(h.get("cookie") ?? undefined);
    const credentials = [...h].filter(
      ([name]) =>
        name === "authorization" ||
        name === "proxy-authorization" ||
        (SENSITIVE_HEADER.test(name) && !/csrf|xsrf|form.?key/i.test(name)),
    );
    return createHmac("sha256", this.contextKey)
      .update(JSON.stringify([cookiePairs.sort(), credentials.sort()]))
      .digest("hex");
  }

  /** Register raw cookie intake without retaining it in the returned trace. */
  rememberCookies(cookies: readonly SecretCookie[]): void {
    for (const cookie of cookies) this.onCookie?.(cookie, false);
  }

  rememberSecret(value: string): void {
    registerSecret(this.secrets, value);
    registerSecret(this.concreteSecrets, value);
  }

  /** Remember the credentials an address carries, before anything is learned from it. */
  rememberUrl(url: string): void {
    for (const value of urlCredentials(url)) this.rememberSecret(value);
  }

  /** Other origins that the browser was kept from. */
  get otherOrigins(): ReadonlySet<string> {
    return this.site?.origins ?? new Set();
  }

  /** Redirects within the site that were not followed because they may change something. */
  get refusedRedirects(): ReadonlySet<string> {
    return this.site?.refusedRedirects ?? new Set();
  }

  /** Where the page's failed navigation was redirected to when the guard stopped it. */
  stoppedNavigation(page: Page): string | undefined {
    return this.site?.takeStoppedNavigation(page);
  }

  /** Resolve possible selector credentials against the final page witnesses. Actual
   * credential values always remain secrets, even if they also name a valid selector. */
  finalSecrets(pages: Array<{ url: string; html: string }>): Set<string> {
    const candidates: RecordedRequest = {
      seq: -1,
      phase: this.phase,
      method: "GET",
      url: this.siteOrigin,
      resourceType: "credential-candidates",
      requestHeaders: {},
      cookieNames: [],
      contentType: "application/json",
      bodySample: JSON.stringify(
        [...this.selectorSecrets.keys()].map((value) => ({ tokenSelector: value })),
      ),
    };
    const resolved = discoverCredentialSources(
      pages,
      [],
      [...this.trace.filter((r) => /html/i.test(r.contentType ?? "")), candidates],
    ).secrets;
    return new Set([
      ...this.concreteSecrets,
      ...resolved,
      ...[...this.selectorSecrets].flatMap(([value, spellings]) =>
        resolved.has(value) ? [...spellings] : [],
      ),
    ]);
  }

  /** Every body passes here before sampling or evidence use. Retain discoveries only.
   * Oversized bodies still supply their bounded prefix for credential discovery. */
  responseBody(
    body: string | Uint8Array,
    metadata: Pick<RecordedRequest, "url" | "contentType" | "resourceType">,
  ): string {
    const bytes =
      typeof body === "string"
        ? Buffer.from(body)
        : Buffer.from(body.buffer, body.byteOffset, body.byteLength);
    const prefix = bytes.subarray(0, VERIFICATION_EVIDENCE_LIMIT).toString("utf8");
    const contentType = /^\s*</.test(prefix)
      ? "text/html"
      : /^\s*[[{]/.test(prefix)
        ? "application/json"
        : metadata.contentType;
    const source: RecordedRequest = {
      seq: -1,
      phase: this.phase,
      method: "GET",
      requestHeaders: {},
      cookieNames: [],
      ...metadata,
      contentType,
      bodySample: prefix,
    };
    const discovered = discoverCredentialSources([], [], [source], {}, (value, sourceSpelling) => {
      const spellings = this.selectorSecrets.get(value) ?? new Set<string>();
      registerSecret(spellings, value);
      if (sourceSpelling !== undefined) registerSecret(spellings, sourceSpelling);
      if (spellings.size) this.selectorSecrets.set(value, spellings);
      for (const spelling of spellings) registerSecret(this.secrets, spelling);
    });
    for (const secret of discovered.secrets) this.rememberSecret(secret);
    // Addresses that nobody visits can still be learned from.
    for (const secret of linkedCredentials(prefix)) this.rememberSecret(secret);
    if (bytes.byteLength > VERIFICATION_EVIDENCE_LIMIT)
      throw new Error("Profiler response byte limit exceeded");
    return prefix;
  }

  /** Bound Fetch streams; Playwright has already buffered its response body. Failed
   * streams supply credential discoveries from their prefix, never partial evidence. */
  async readResponseBody(
    response: globalThis.Response | { body(): Promise<Buffer> },
    metadata: Pick<RecordedRequest, "url" | "contentType" | "resourceType">,
  ): Promise<string> {
    if (typeof response.body === "function")
      return this.responseBody(await response.body(), metadata);
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          // One extra byte distinguishes an oversized body without retaining it.
          const prefix = value.subarray(0, VERIFICATION_EVIDENCE_LIMIT + 1 - size);
          chunks.push(prefix);
          size += prefix.byteLength;
          if (size > VERIFICATION_EVIDENCE_LIMIT)
            throw new Error("Profiler response byte limit exceeded");
        }
      }
      const body = this.responseBody(Buffer.concat(chunks), metadata);
      const headers = (response as globalThis.Response).headers;
      const length = headers.get("content-length");
      if (
        !headers.has("content-encoding") &&
        length !== null &&
        /^\d+$/.test(length) &&
        size !== Number(length)
      )
        throw new Error("Profiler response ended early");
      return body;
    } catch (error) {
      // Discover even when the stream is oversized or failed before completion.
      try {
        this.responseBody(Buffer.concat(chunks), metadata);
      } catch {
        // The bounded prefix was scanned before rejecting the oversized body.
      }
      await reader?.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader?.releaseLock();
    }
  }

  rememberSetCookies(lines: readonly string[], url: string, loginResponse = false): void {
    for (const line of lines) {
      const cookie = parseSetCookie(line, new URL(url), new Date());
      if (cookie) this.onCookie?.(cookie, loginResponse);
    }
  }

  /** True while any request to the site may leave the browser. */
  writesAllowed(): boolean {
    return this.phase === "demonstration";
  }

  /** Whether a request, first or from a redirect, could change something and must stay here. */
  private refuses({ method, url, resourceType }: Hop): boolean {
    if (this.writesAllowed()) return false;
    return (
      !SAFE_METHODS.has(method.toUpperCase()) ||
      (method === "GET" &&
        ["document", "xhr", "fetch"].includes(resourceType) &&
        !isStatic(url, resourceType) &&
        isDangerousLink(url))
    );
  }

  /** Use the login grant up when this request is the sign-in submission it was given for. */
  private takeLoginGrant(req: Request): boolean {
    const grant = this.loginGrant;
    if (
      this.phase !== "login" ||
      !grant ||
      req.method() !== "POST" ||
      req.url().replace(/#.*$/, "") !== grant.url.replace(/#.*$/, "") ||
      req.frame() !== grant.frame ||
      !submitsCredentials(grant, req.postData(), req.headers()["content-type"] ?? "")
    )
      return false;
    this.loginGrant = undefined;
    this.loginRequests.add(req);
    return true;
  }

  async attach(context: BrowserContext): Promise<void> {
    const site = new SiteGuard(context, this.siteOrigin, (hop) => this.refuses(hop));
    this.site = site;
    await site.attach();
    await context.route("**/*", async (route) => {
      const req = route.request();
      try {
        if (site.leaves(req.url())) {
          await route.abort("blockedbyclient");
          return;
        }
        const hop = { method: req.method(), url: req.url(), resourceType: req.resourceType() };
        if (this.refuses(hop) && !this.takeLoginGrant(req)) {
          this.blocked.add(req);
          const entry = this.entries.get(req);
          if (entry) entry.blocked = true;
          await route.abort("blockedbyclient");
          return;
        }
        await site.continue(
          route,
          (answer) => {
            if (this.guardAnswered.has(req)) this.answeredLater(req, answer);
            else this.answered(req, answer);
            this.guardAnswered.add(req);
          },
          () => {
            this.guardAnswered.add(req);
            this.forget(req);
          },
        );
      } catch {
        // A request that failed or could not be judged, or whose page is gone.
        await route.abort("blockedbyclient").catch(() => undefined);
      }
    });
    context.on("request", (req) => this.track(this.onRequest(req)));
    context.on("response", (res) => this.track(this.onResponse(res)));
    context.on("requestfinished", (req) => this.complete(this.entries.get(req)));
    context.on("requestfailed", (req) => {
      const entry = this.entries.get(req);
      this.complete(entry);
      if (!entry) return;
      if (this.blocked.has(req)) {
        entry.blocked = true;
        return;
      }
      // The site did answer a request whose redirect was stopped.
      const answer = site.takeStopped(req);
      if (answer) this.answered(req, answer);
      else if (!this.guardAnswered.has(req)) {
        // Headers without a complete body are no answer to learn from.
        entry.failed = true;
        delete entry.status;
      }
    });
  }

  private track(p: Promise<void>): void {
    this.pending.add(p);
    p.finally(() => this.pending.delete(p)).catch(() => undefined);
  }

  /** Wait for the in-flight requests and response bodies to be recorded, up to a limit. */
  async flush(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<true>((resolve) => {
      timer = setTimeout(() => resolve(true), this.flushTimeoutMs);
    });
    while (this.pending.size)
      if ((await Promise.race([late, Promise.allSettled([...this.pending])])) === true) break;
    clearTimeout(timer);
  }

  private stamp(): Pick<RecordedRequest, "seq" | "phase" | "demonstration"> {
    const base: Pick<RecordedRequest, "seq" | "phase" | "demonstration"> = {
      seq: this.seq++,
      phase: this.phase,
    };
    if (this.phase === "demonstration" && this.demonstration)
      base.demonstration = this.demonstration;
    return base;
  }

  /** Leave out a request that the site never saw. */
  private forget(req: Request): void {
    const entry = this.entries.get(req);
    if (!entry) return;
    this.entries.delete(req);
    this.trace.splice(this.trace.indexOf(entry), 1);
  }

  private async onRequest(req: Request): Promise<void> {
    if (req.url() === this.site?.holdUrl) return;
    let origin: string;
    try {
      origin = new URL(req.url()).origin;
    } catch {
      return;
    }
    if (origin !== this.siteOrigin) return;
    this.rememberUrl(req.url());
    const entry: RecordedRequest = {
      ...this.stamp(),
      method: req.method().toUpperCase(),
      url: req.url(),
      resourceType: req.resourceType(),
      requestHeaders: {},
      cookieNames: [],
    };
    if (this.blocked.has(req)) entry.blocked = true;
    const previous = req.redirectedFrom();
    const page = req.resourceType() === "document" ? this.sentOn.get(req.url()) : undefined;
    if (page) this.sentOn.delete(req.url());
    const parent = previous ? this.entries.get(previous) : page;
    if (parent) entry.redirectedFrom = parent.seq;
    this.entries.set(req, entry);
    this.trace.push(entry);
    const headers = await req.allHeaders().catch(() => req.headers());
    for (const [name, value] of parseCookieHeader(headers.cookie))
      this.onCookie?.({ name, value }, false);
    const clean = sanitiseHeaders(headers);
    entry.authenticationContext = this.authenticationContext(headers);
    entry.requestHeaders = clean.requestHeaders;
    entry.cookieNames = clean.cookieNames;
    if (clean.authScheme) entry.authScheme = clean.authScheme;
    if (Object.keys(clean.headersFromCookies).length)
      entry.headersFromCookies = clean.headersFromCookies;
    const post = req.postData();
    if (post !== null) {
      if (Buffer.byteLength(post) > BODY_LIMIT) {
        entry.postDataTruncated = true;
      } else {
        const type = headers["content-type"] ?? "";
        const fields = formFields(post, type);
        if (/multipart\/form-data/i.test(type) && !fields) entry.postDataUnsupported = true;
        const bodyFromCookies: Record<string, string> = {};
        for (const [key, value] of fields ?? []) {
          if (!isCsrfFieldName(key)) continue;
          const cookie = parseCookieHeader(headers.cookie).find(
            ([, v]) => v === value && value !== "",
          );
          if (cookie) bodyFromCookies[key] = cookie[0];
        }
        if (Object.keys(bodyFromCookies).length) entry.bodyFromCookies = bodyFromCookies;
        const redacted = redactBody(post, type);
        if (redacted !== undefined) entry.postData = redacted;
      }
    }
  }

  /** Record an answer that the browser itself didn't see completely. */
  private answered(req: Request, answer: SiteAnswer): void {
    const entry = this.entries.get(req);
    if (!entry) return;
    entry.status = answer.status;
    if (answer.contentType) entry.contentType = answer.contentType;
    if (answer.location) {
      this.redirected(entry, answer.location);
      if (entry.resourceType === "document" && entry.redirectedTo)
        this.sentOn.set(entry.redirectedTo, entry);
    }
    this.receivedCookies(entry, answer.setCookies, this.loginRequests.has(req));
  }

  /** A later hop of a request: its entry keeps the site's answer to its own address. */
  private answeredLater(req: Request, answer: SiteAnswer): void {
    this.rememberSetCookies(answer.setCookies, req.url(), this.loginRequests.has(req));
    if (answer.location) this.rememberUrl(new URL(answer.location, req.url()).href);
  }

  private redirected(entry: RecordedRequest, location: string): void {
    entry.redirectedTo = new URL(location, entry.url).toString();
    this.rememberUrl(entry.redirectedTo);
  }

  private receivedCookies(entry: RecordedRequest, lines: string[], loginResponse: boolean): void {
    this.rememberSetCookies(lines, entry.url, loginResponse);
    const names = lines.map((line) => line.split("=")[0]?.trim() ?? "").filter(Boolean);
    if (names.length) entry.setCookieNames = names;
  }

  /** Note on the request clock when a response body ended, before any asynchronous work. */
  private complete(entry: RecordedRequest | undefined): void {
    if (entry && entry.completedAt === undefined) entry.completedAt = this.seq;
  }

  private async onResponse(res: Response): Promise<void> {
    const entry = this.entries.get(res.request());
    if (!entry || entry.failed) return;
    // The guard recorded where this request was sent on to; the browser got a stand-in.
    if (this.guardAnswered.has(res.request()) && entry.redirectedTo) return;
    entry.status = res.status();
    const headers = await res.allHeaders().catch(() => res.headers());
    const authenticationFailure =
      headers["www-authenticate"] !== undefined || headers["proxy-authenticate"] !== undefined;
    const stale = staleVerificationResponse(headers);
    if (authenticationFailure || stale) entry.responsePageFailure = true;
    if (headers["content-type"]) entry.contentType = headers["content-type"];
    if (headers.location) this.redirected(entry, headers.location);
    this.receivedCookies(
      entry,
      (await res.headersArray().catch(() => []))
        .filter((h) => h.name.toLowerCase() === "set-cookie")
        .map((h) => h.value),
      this.loginRequests.has(res.request()),
    );
    // An event stream never ends, and nothing is learned from it.
    if (/event-stream/i.test(entry.contentType ?? "")) return;
    try {
      const body = await this.readResponseBody(res, entry);
      if (entry.status === undefined || (entry.status >= 300 && entry.status < 400)) return;
      if (!TEXT_TYPES.test(entry.contentType ?? "")) return;
      if (entry.phase === "demonstration" && /html|json/i.test(entry.contentType ?? "")) {
        // A neutral success notice is a flash, not a page error. Creation still
        // rejects every flash via the complete inventory when learning policies.
        entry.responsePageError = responsePageError(body, entry.contentType, false);
        entry.responsePageFailure =
          authenticationFailure || stale || responsePageError(body, entry.contentType, false);
        entry.responseFlash = responseFlash(body, entry.contentType);
        captureVerificationEvidence(entry, body);
      }
      const t = truncate(body, BODY_LIMIT);
      entry.bodySample = t.text;
      if (t.truncated) entry.bodyTruncated = true;
    } catch {
      entry.responsePageFailure = true;
      // Bodies of pages that navigated away are not always available; the request still counts.
    }
  }

  /** Record a request the profiler made itself (probe or verification replay). */
  recordReplay(
    entry: Omit<RecordedRequest, "seq" | "phase" | "requestHeaders" | "cookieNames"> & {
      cookieNames?: string[];
      requestHeaders?: Record<string, string>;
    },
  ): RecordedRequest {
    this.rememberUrl(entry.url);
    if (entry.redirectedTo) this.rememberUrl(entry.redirectedTo);
    const stamp = this.stamp();
    const full: RecordedRequest = {
      ...stamp,
      // A profiler replay is recorded after its response arrived.
      completedAt: stamp.seq + 1,
      cookieNames: entry.cookieNames ?? [],
      ...entry,
      requestHeaders: sanitiseHeaders(entry.requestHeaders ?? {}).requestHeaders,
    };
    if (full.bodySample !== undefined) {
      try {
        const body = this.responseBody(full.bodySample, full);
        const t = truncate(body, BODY_LIMIT);
        full.bodySample = t.text;
        if (t.truncated) full.bodyTruncated = true;
      } catch {
        delete full.bodySample;
        delete full.verificationEvidence;
        delete full.notFoundEvidence;
        delete full.formState;
        delete full.responseFlash;
        full.bodyTruncated = true;
        full.responsePageFailure = true;
      }
    }
    this.trace.push(full);
    return full;
  }
}
