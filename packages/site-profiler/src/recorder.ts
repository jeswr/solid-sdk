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
import { type Hop, SiteGuard } from "./site-guard.js";
import type { Phase, RecordedRequest, SignInForm } from "./types.js";
import { linkedCredentials, urlCredentials, withoutUnreadableScripts } from "./url-credentials.js";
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
  /** Fields that the form submits only when it does something else, such as another button's. */
  absent: string[];
  username: { name: string; value: string };
  password: { name: string; value: string };
}

const USERNAME_KEY = /user|e-?mail|login|account|name|identifier/i;
const PASSWORD_KEY = /pass|pwd|^pw$|secret/i;

interface JsonObject {
  entries: [string, unknown][];
  /** It stands in a list. */
  listed: boolean;
}

/** Every object in a JSON document. */
function objectsIn(document: unknown): JsonObject[] {
  const out: JsonObject[] = [];
  const open = [{ value: document, listed: false }];
  for (let next = open.pop(); next; next = open.pop()) {
    const { value, listed } = next;
    if (value === null || typeof value !== "object") continue;
    const list = Array.isArray(value);
    const entries = Object.entries(value);
    if (!list) out.push({ entries, listed });
    for (const [, member] of entries) open.push({ value: member, listed: listed || list });
  }
  return out;
}

/**
 * Whether a POST body is the form's submission: its fields with the credentials and everything that
 * the form fixes. In JSON, one object outside every list holds both credentials under names that
 * say so and every fixed field. None of these names occurs a second time, wherever it stands, and
 * the form's own names never hold another value.
 */
function submitsCredentials(grant: LoginGrant, body: string | null, contentType: string): boolean {
  if (!body || body.length > BODY_LIMIT) return false;
  const fields = formFields(body, contentType);
  if (fields)
    return (
      !fields.some(([k]) => grant.absent.includes(k)) &&
      [grant.username, grant.password, ...grant.fixed].every(({ name }) => {
        const values = (from: [string, string][]) =>
          from.filter(([k]) => k === name).map(([, v]) => v);
        const wanted = [grant.username, grant.password, ...grant.fixed]
          .filter((f) => f.name === name)
          .map((f) => f.value);
        return JSON.stringify(values(fields).sort()) === JSON.stringify(wanted.sort());
      })
    );
  if (!/json/i.test(contentType)) return false;
  const document = tryJson(body);
  try {
    // A text that names a member twice may mean something else to the site.
    if (document === undefined || JSON.stringify(document) !== body) return false;
  } catch {
    return false; // Nested too deeply.
  }
  const objects = objectsIn(document);
  const names = grant.fixed.map(({ name }) => name);
  const all = objects.flatMap(({ entries }) => entries);
  const isPassword = ([k, v]: [string, unknown]) =>
    v === grant.password.value && (k === grant.password.name || PASSWORD_KEY.test(k));
  const isUsername = (entry: [string, unknown]) =>
    entry[1] === grant.username.value &&
    !isPassword(entry) &&
    (entry[0] === grant.username.name || USERNAME_KEY.test(entry[0]));
  // One entry holds the value, and no other entry has its name.
  const once = (test: (entry: [string, unknown]) => boolean) => {
    const [entry, ...more] = all.filter(test);
    return !!entry && !more.length && all.filter(([k]) => k === entry[0]).length === 1;
  };
  return (
    new Set(names).size === names.length &&
    !all.some(([k]) => grant.absent.includes(k)) &&
    [grant.username, grant.password].every(({ name, value }) =>
      all.every(([k, v]) => k !== name || v === value),
    ) &&
    once(isPassword) &&
    once(isUsername) &&
    names.every((name) => once(([k]) => k === name)) &&
    objects.some(
      ({ entries, listed }) =>
        !listed &&
        entries.some(isPassword) &&
        entries.some(isUsername) &&
        grant.fixed.every(({ name, value }) => entries.some(([k, v]) => k === name && v === value)),
    )
  );
}

/** Whether an address names an action. The name of a file may hold such a word, its query not. */
function changesSomething(url: string): boolean {
  if (!isStatic(url)) return isDangerousLink(url);
  const query = new URL(url);
  query.pathname = "/";
  return isDangerousLink(query.href);
}

const isEventStream = (contentType = "") => /event-stream/i.test(contentType);

function belongsTo(req: Request, page: Page): boolean {
  try {
    return req.frame().page() === page;
  } catch {
    return false;
  }
}

export class Recorder {
  phase: Phase = "crawl";
  /** The longest wait for responses that are still open, such as an event stream. */
  flushTimeoutMs = 5_000;
  /** Set just before the password form is submitted; the first matching POST uses it up. */
  loginGrant: LoginGrant | undefined;
  /** While signing in: the password, and the one address that may be like it, the form's own. */
  signingIn: { password: string; action: string } | undefined;
  /** True once the site answered the sign-in submission. */
  loginAnswered = false;
  /** True when a wait for open requests ran out, so that the trace lacks answers. */
  incomplete = false;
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
  /** Ends the wait for a request that is still on its way. */
  private readonly open = new Map<Request, () => void>();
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

  /** How many pages the site opened itself; they are closed and not recorded. */
  get popups(): number {
    return this.site?.popups ?? 0;
  }
  /** How many dedicated workers were seen on the recorded pages, also ones that failed to start. */
  get workers(): number {
    return this.site?.workers ?? 0;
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
    for (const secret of linkedCredentials(prefix, metadata.url)) this.rememberSecret(secret);
    if (bytes.byteLength > VERIFICATION_EVIDENCE_LIMIT)
      throw new Error("Profiler response byte limit exceeded");
    return withoutUnreadableScripts(
      prefix,
      metadata.resourceType === "script" || /(?:java|ecma)script/i.test(contentType ?? ""),
    );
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

  /** Whether an address holds the password, however it is written. */
  private carriesPassword(url: string): boolean {
    if (!this.signingIn?.password) return false;
    const { password, action } = this.signingIn;
    if (url.replace(/#.*$/, "") === action.replace(/#.*$/, "")) return false;
    const seen = new Set<string>();
    let texts = [url];
    // An address may hold another one, which is then encoded again, so decode until nothing changes.
    for (let depth = 0; depth < 8; depth++) {
      // A plus is a space in a form's query, and itself elsewhere, whatever it was decoded from.
      const read = [...new Set(texts.flatMap((text) => [text, text.replaceAll("+", " ")]))].filter(
        (text) => !seen.has(text),
      );
      if (!read.length) return false;
      if (seen.size + read.length > 512) return true;
      if (read.some((text) => text.includes(password))) return true;
      for (const text of read) seen.add(text);
      texts = read.flatMap((text) =>
        (["utf8", "latin1"] as const).map((encoding) =>
          text.replace(/(?:%[0-9a-f]{2})+/gi, (bytes) =>
            Buffer.from(bytes.replaceAll("%", ""), "hex").toString(encoding),
          ),
        ),
      );
    }
    // Nobody encodes an address that often to say something harmless.
    return true;
  }

  /**
   * Whether a request that the profiler makes itself could change something. It is never for a
   * file that a page needs, so the whole address counts, whatever it ends with.
   */
  refusesOwn(url: string): boolean {
    return isDangerousLink(url) || this.refuses({ method: "GET", url });
  }

  /**
   * Whether a request could change something and must not be sent. Every request passes here with
   * its final address: the browser's, one from a redirect and one that the profiler makes itself.
   */
  refuses({ method, url }: Hop): boolean {
    if (this.carriesPassword(url)) return true;
    if (this.writesAllowed()) return false;
    return (
      !SAFE_METHODS.has(method.toUpperCase()) ||
      // Whatever asks for it: an image can end a session too.
      (method !== "OPTIONS" && changesSomething(url))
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
    const site = new SiteGuard(context, this.siteOrigin, {
      refuses: (hop) => this.refuses(hop),
      redirected: (url) => this.rememberUrl(url),
    });
    this.site = site;
    await site.attach();
    await context.route("**/*", async (route) => {
      const req = route.request();
      try {
        const hop = { method: req.method(), url: req.url() };
        if (site.leaves(hop.url)) {
          await route.abort("blockedbyclient");
        } else if (!(await site.covers(req)) || (this.refuses(hop) && !this.takeLoginGrant(req))) {
          this.blocked.add(req);
          const entry = this.entries.get(req);
          if (entry) entry.blocked = true;
          await route.abort("blockedbyclient");
        } else await route.continue();
      } catch {
        // A request that failed or could not be judged, or whose page is gone.
        await route.abort("blockedbyclient").catch(() => undefined);
      }
    });
    context.on("request", (req) => this.track(this.onRequest(req)));
    const headersArrived = new WeakSet<Request>();
    context.on("response", (res) => {
      headersArrived.add(res.request());
      // An event stream never ends, so its headers are the answer, also when it breaks off later.
      if (this.loginRequests.has(res.request()) && isEventStream(res.headers()["content-type"]))
        this.loginAnswered = true;
      this.track(this.onResponse(res));
    });
    context.on("requestfinished", (req) => {
      // An answer that breaks off after its headers is none.
      if (this.loginRequests.has(req) && !this.entries.get(req)?.failed) this.loginAnswered = true;
      this.complete(req);
    });
    context.on("requestfailed", (req) => {
      this.complete(req);
      const entry = this.entries.get(req);
      // Once the wait for a request ended, a late answer doesn't change its entry.
      if (!entry || entry.failed) return;
      if (this.blocked.has(req)) {
        entry.blocked = true;
        return;
      }
      // The site did answer a request whose redirect was stopped.
      const answer = site.stoppedAnswer(req);
      if (!answer) {
        // A page that has seen the headers may move on without reading the rest.
        const movedOn = headersArrived.has(req) && req.failure()?.errorText === "net::ERR_ABORTED";
        if (movedOn && this.loginRequests.has(req)) this.loginAnswered = true;
        this.brokeOff(entry);
        return;
      }
      if (this.loginRequests.has(req)) this.loginAnswered = true;
      entry.status = answer.status;
      if (answer.contentType) entry.contentType = answer.contentType;
      this.redirected(entry, answer.location);
      this.receivedCookies(entry, answer.setCookies, this.loginRequests.has(req));
    });
    context.on("page", (page) => {
      // Not every request that a page takes with it is reported as failed.
      page.on("close", () => {
        for (const req of [...this.open.keys()])
          if (belongsTo(req, page)) {
            this.settle(req);
            this.brokeOff(this.entries.get(req));
          }
      });
    });
  }

  /** Whether an entry broke off, also while something was awaited. */
  private hasFailed(entry: RecordedRequest): boolean {
    return entry.failed === true;
  }

  /**
   * Keep what the form that signed in looks like with its request, to recognise it again. This is
   * what the profiler saw on the page, not what the site answered, so it stands beside an answer
   * that broke off, such as an event stream's.
   */
  signedInWith(form: SignInForm): void {
    for (const [req, entry] of this.entries)
      if (this.loginRequests.has(req)) entry.signInForm = form;
  }

  /** Headers without a complete body are no answer to learn from. */
  private brokeOff(entry: RecordedRequest | undefined): void {
    if (!entry || entry.blocked) return;
    entry.failed = true;
    delete entry.status;
    delete entry.bodySample;
  }

  private track(p: Promise<void>): void {
    this.pending.add(p);
    p.finally(() => this.pending.delete(p)).catch(() => undefined);
  }

  /**
   * Wait for the requests on their way and their response bodies to be recorded, up to a limit.
   * A request that is still open then counts as broken off.
   */
  async flush(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<true>((resolve) => {
      timer = setTimeout(() => resolve(true), this.flushTimeoutMs);
    });
    while (this.pending.size)
      if ((await Promise.race([late, Promise.allSettled([...this.pending])])) === true) {
        if (this.open.size) this.incomplete = true;
        for (const [req, settle] of this.open) {
          settle();
          // Nobody saw it end, so it has no time of completion.
          this.brokeOff(this.entries.get(req));
        }
        this.open.clear();
        break;
      }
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

  private async onRequest(req: Request): Promise<void> {
    let origin: string;
    try {
      origin = new URL(req.url()).origin;
    } catch {
      return;
    }
    if (origin !== this.siteOrigin) return;
    this.rememberUrl(req.url());
    // Stopped, and counted once with its page.
    if (this.site?.fromPopup(req)) return;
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
    const parent = previous ? this.entries.get(previous) : undefined;
    if (parent) entry.redirectedFrom = parent.seq;
    this.entries.set(req, entry);
    this.track(new Promise((resolve) => this.open.set(req, resolve)));
    this.trace.push(entry);
    const headers = await req.allHeaders().catch(() => req.headers());
    for (const [name, value] of parseCookieHeader(headers.cookie))
      this.onCookie?.({ name, value }, false);
    // A late answer about the request doesn't change an entry that broke off.
    if (this.hasFailed(entry)) return;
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

  private redirected(entry: RecordedRequest, location: string): void {
    entry.redirectedTo = new URL(location, entry.url).toString();
    this.rememberUrl(entry.redirectedTo);
  }

  private receivedCookies(entry: RecordedRequest, lines: string[], loginResponse: boolean): void {
    this.rememberSetCookies(lines, entry.url, loginResponse);
    const names = lines.map((line) => line.split("=")[0]?.trim() ?? "").filter(Boolean);
    if (names.length) entry.setCookieNames = names;
  }

  /** Stop waiting for a request. */
  private settle(req: Request): void {
    this.open.get(req)?.();
    this.open.delete(req);
  }

  /** Note on the request clock when a response body ended, before any asynchronous work. */
  private complete(req: Request): void {
    this.settle(req);
    const entry = this.entries.get(req);
    if (entry && !this.hasFailed(entry)) entry.completedAt ??= this.seq;
  }

  private async onResponse(res: Response): Promise<void> {
    const entry = this.entries.get(res.request());
    if (!entry || entry.failed) return;
    const headers = await res.allHeaders().catch(() => res.headers());
    const cookies = (await res.headersArray().catch(() => []))
      .filter((h) => h.name.toLowerCase() === "set-cookie")
      .map((h) => h.value);
    this.rememberSetCookies(cookies, entry.url, this.loginRequests.has(res.request()));
    if (this.hasFailed(entry)) return;
    entry.status = res.status();
    const authenticationFailure =
      headers["www-authenticate"] !== undefined || headers["proxy-authenticate"] !== undefined;
    const stale = staleVerificationResponse(headers);
    if (authenticationFailure || stale) entry.responsePageFailure = true;
    if (headers["content-type"]) entry.contentType = headers["content-type"];
    if (headers.location) this.redirected(entry, headers.location);
    this.receivedCookies(entry, cookies, this.loginRequests.has(res.request()));
    // Nothing is learned from an event stream.
    if (isEventStream(entry.contentType)) {
      this.settle(res.request());
      this.brokeOff(entry);
      return;
    }
    try {
      const body = await this.readResponseBody(res, entry);
      if (entry.failed || entry.status === undefined || (entry.status >= 300 && entry.status < 400))
        return;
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
      // A script that can't be read was left out.
      if (!body && entry.resourceType === "script" && (await res.body()).byteLength)
        entry.bodyTruncated = true;
    } catch {
      if (this.hasFailed(entry)) return;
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
