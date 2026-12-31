// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// Step 8: login route. Signs in once with the credentials the user gave (the only non-GET the
// profiler sends outside a demonstration), notes which cookies the site set, and finds a probe URL
// that answers 200 only when signed in. Bearer token endpoints found in scripts become refresh info.

import type { LoginRoute } from "@jeswr/site-model";
import type { BrowserContext, Cookie } from "playwright";
import { isCsrfFieldName, parseForms, signInSignature } from "./forms.js";
import { attr, descendants, parseHtml, text } from "./html.js";
import type { Recorder } from "./recorder.js";
import type { EndpointCandidate, FormInfo } from "./types.js";
import { urlCredentials } from "./url-credentials.js";
import { normaliseUrl, sameOrigin } from "./util.js";

/** How long a page may take to show its password form after it loaded. */
const FORM_WAIT_MS = 3_000;

export interface LoginObservation {
  success: boolean;
  loginPageUrl: string;
  form?: FormInfo;
  /** Page the browser landed on after submitting. */
  landedOn?: string;
  /** Every cookie set or changed by the login response. */
  sessionCookies: string[];
  error?: string;
}

/** The link on a page most likely to lead to a sign-in form. */
export function findLoginLink(html: string, pageUrl: string): string | undefined {
  const doc = parseHtml(html);
  for (const a of descendants(doc)) {
    if (a.name !== "a") continue;
    const href = attr(a, "href") ?? "";
    if (/sign\s?in|log\s?in/i.test(text(a)) || /\/(login|log-in|signin|sign-in)\b/i.test(href)) {
      const url = normaliseUrl(href, pageUrl);
      if (url && sameOrigin(url, pageUrl)) return url;
    }
  }
  return undefined;
}

/** Treat a non-root start path as the application base, including after redirects. */
export function loginFallbackUrl(startUrl: string): string {
  const base = new URL(startUrl);
  base.search = "";
  base.hash = "";
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return new URL("login", base).href;
}

/** The username field of a password form: an email/text field named like a user, else the first visible text field. */
export function usernameField(form: FormInfo): string | undefined {
  const visible = form.fields.filter((f) => !f.hidden && ["text", "email", "tel"].includes(f.type));
  return (visible.find((f) => /user|email|login|account|name/i.test(f.name)) ?? visible[0])?.name;
}

function cssString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function changedCookies(before: Cookie[], after: Cookie[]): Cookie[] {
  return after.filter(
    (c) => !before.some((b) => b.name === c.name && b.value === c.value && b.domain === c.domain),
  );
}

export async function performLogin(
  context: BrowserContext,
  recorder: Recorder,
  startUrl: string,
  credentials: { username: string; password: string },
): Promise<LoginObservation> {
  const page = await context.newPage();
  const prevPhase = recorder.phase;
  recorder.phase = "login";
  const pageBody = async () =>
    recorder.responseBody(await page.content(), {
      url: page.url(),
      contentType: "text/html",
      resourceType: "document",
    });
  /** Load a page; a page that can't be loaded, or leaves the site, is a failed sign-in. */
  const open = async (url: string): Promise<LoginObservation | undefined> => {
    let error: string | undefined;
    try {
      await page.goto(url, { waitUntil: "load" });
      if (!sameOrigin(page.url(), startUrl)) error = "sign-in page leaves the site";
    } catch (err) {
      error = `could not load the sign-in page: ${(err as Error).message.split("\n")[0]}`;
    }
    return error ? { success: false, loginPageUrl: url, sessionCookies: [], error } : undefined;
  };

  /** The page with its password form. A script may add the form a little after the page loads. */
  const readPage = async (waits: (html: string) => boolean) => {
    let html = await pageBody();
    const find = () => parseForms(html, page.url()).find((f) => f.hasPassword);
    if (!find() && waits(html)) {
      // The same field as `parseForms` counts: a page may enable its form a little later too.
      const field = page
        .locator('form input[type="password" i][name]:not([name=""]):enabled')
        .first();
      await field.waitFor({ state: "attached", timeout: FORM_WAIT_MS }).catch(() => undefined);
      html = await pageBody();
    }
    return { html, form: find() };
  };

  try {
    const opened = await open(startUrl);
    if (opened) return opened;
    let loginPageUrl = page.url();
    // A link to the sign-in page leads there at once.
    const start = await readPage((html) => !findLoginLink(html, loginPageUrl));
    let form = start.form;
    if (!form) {
      const { html } = start;
      const target = findLoginLink(html, loginPageUrl) ?? loginFallbackUrl(loginPageUrl);
      const failed = await open(target);
      if (failed) return failed;
      loginPageUrl = page.url();
      form = (await readPage(() => true)).form;
    }
    if (!form)
      return { success: false, loginPageUrl, sessionCookies: [], error: "no password form found" };
    if (!sameOrigin(form.action, startUrl))
      return {
        success: false,
        loginPageUrl,
        sessionCookies: [],
        error: "password form leaves the site",
      };
    const user = usernameField(form);
    const pass = form.fields.find((f) => f.type === "password")?.name;
    if (!user || !pass)
      return { success: false, loginPageUrl, form, sessionCookies: [], error: "no username field" };
    // The page may have moved on by itself since it was read.
    if (!sameOrigin(page.url(), startUrl))
      return {
        success: false,
        loginPageUrl,
        sessionCookies: [],
        error: "sign-in page leaves the site",
      };
    const scope = page.locator(form.selector).first();
    recorder.signingIn = { password: credentials.password, action: form.action };
    await scope.locator(`[name=${cssString(user)}]`).fill(credentials.username);
    await scope.locator(`[name=${cssString(pass)}]`).fill(credentials.password);
    const before = await context.cookies(loginPageUrl);
    const refusedBefore = new Set(recorder.refusedRedirects);
    const navigated = page
      .waitForEvent("framenavigated", { predicate: (f) => f === page.mainFrame(), timeout: 15_000 })
      .catch(() => undefined);
    const changedForm = {
      success: false,
      loginPageUrl,
      form,
      sessionCookies: [],
      error: "the sign-in form changed while it was filled in",
    };
    const element = await scope.elementHandle({ timeout: 1_000 }).catch(() => null);
    if (!element) return changedForm;
    // The form's own buttons, wherever they stand. One may be enabled a little after the fields.
    const chosen = await page
      .waitForFunction(
        (node) => {
          const controls = (node.getRootNode() as Document).querySelectorAll("button, input");
          const buttons = [...controls].filter(
            (el): el is HTMLButtonElement | HTMLInputElement =>
              (el as HTMLButtonElement).form === node &&
              ["submit", "image"].includes((el as HTMLButtonElement).type),
          );
          // Nobody can click another one, and an image sends coordinates that nothing here checks.
          return buttons.find(
            (el) =>
              el.type === "submit" &&
              !el.matches(":disabled") &&
              el.getBoundingClientRect().width > 0 &&
              el.getBoundingClientRect().height > 0 &&
              getComputedStyle(el).visibility === "visible",
          );
        },
        element,
        { timeout: 1_000 },
      )
      .catch(() => undefined);
    // A form without any button is sent as a script would send it, once it had time to get one.
    const buttonless =
      !chosen &&
      (await element
        .evaluate((node) => {
          const controls = (node.getRootNode() as Document).querySelectorAll("button, input");
          return ![...controls].some(
            (el) =>
              (el as HTMLButtonElement).form === node &&
              ["submit", "image"].includes((el as HTMLButtonElement).type),
          );
        })
        .catch(() => false));
    if (!chosen && !buttonless)
      return {
        ...changedForm,
        error: "the sign-in form has no visible, enabled button to send it with",
      };
    const button = chosen?.asElement() ?? null;
    const { fixed, absent, shown } = await element.evaluate((node, clicked) => {
      const inputs = [...(node as HTMLFormElement).elements].filter(
        (el): el is HTMLInputElement =>
          // Also when it is a fieldset around it that is disabled.
          "value" in el && "name" in el && !!el.name && !el.matches(":disabled"),
      );
      const submits = (el: HTMLInputElement) => el.type === "submit";
      return {
        fixed: inputs
          .filter((el) => el.type === "hidden" || (submits(el) && el.isSameNode(clicked)))
          .map(({ name, value }) => ({ name, value })),
        absent: inputs.filter((el) => submits(el) && !el.isSameNode(clicked)).map((el) => el.name),
        // Controls elsewhere on the page belong to the form too.
        shown: [node, ...inputs.filter((el) => !node.contains(el))]
          .map((el) => (el as Element).outerHTML)
          .join(""),
      };
    }, button);
    // What the form is now counts: a script may have changed it since the page was read.
    const live = parseForms(shown, page.url())[0];
    if (!live || live.method !== form.method || live.action !== form.action) return changedForm;
    const signature = signInSignature(live);
    const other = (name: string) => name !== user && name !== pass;
    recorder.loginAnswered = false;
    recorder.loginGrant = {
      frame: page.mainFrame(),
      fixed: fixed.filter(({ name }) => other(name) && !isCsrfFieldName(name)),
      absent: absent.filter((name) => other(name) && !fixed.some((f) => f.name === name)),
      url: form.action,
      username: { name: user, value: credentials.username },
      password: { name: pass, value: credentials.password },
    };
    if (button) await button.click();
    else await element.evaluate((f) => (f as HTMLFormElement).requestSubmit());
    await navigated;
    await page.waitForLoadState("load").catch(() => undefined);
    await recorder.flush();
    const sent = recorder.loginGrant === undefined;
    const answered = recorder.loginAnswered;
    const after = await context.cookies(page.url());
    const changed = changedCookies(before, after);
    const stillForm = parseForms(await pageBody(), page.url()).some((f) => f.hasPassword);
    const success = answered && changed.length > 0 && !stillForm;
    if (success) recorder.signedInWith(signature);
    const obs: LoginObservation = {
      success,
      loginPageUrl,
      form,
      landedOn: page.url(),
      sessionCookies: [
        ...new Set([
          ...changed.map((c) => c.name),
          ...recorder.trace
            .filter((r) => r.phase === "login" && r.method === "POST" && !r.blocked)
            .flatMap((r) => r.setCookieNames ?? []),
        ]),
      ],
    };
    if (!success) {
      const refused = [...recorder.refusedRedirects].filter((r) => !refusedBefore.has(r));
      obs.error = !sent
        ? "the page's sign-in was not sent, because it did not carry the given credentials as its form does"
        : refused.length
          ? `the sign-in was redirected to an address that may change something (${refused[0]})`
          : answered
            ? "the site did not accept the sign-in"
            : "the site did not answer the sign-in";
    }
    return obs;
  } finally {
    recorder.phase = prevPhase;
    recorder.loginGrant = undefined;
    await page.close();
    recorder.signingIn = undefined;
  }
}

/** Probe URL candidates: where the login landed, then account-like pages seen in the crawl. */
export function probeCandidates(
  obs: LoginObservation | undefined,
  pageUrls: string[],
  verifiedSignedInReads: string[] = [],
): string[] {
  const out: string[] = [];
  const add = (u: string | undefined) => {
    if (!u) return;
    const clean = u.replace(/#.*$/, "");
    if (new URL(clean).pathname === "/" || out.includes(clean)) return;
    // An address that holds a credential is no address to come back to.
    if (urlCredentials(u).length) return;
    out.push(clean);
  };
  add(obs?.landedOn);
  for (const u of pageUrls)
    if (
      /\/(account|profile|me|dashboard|settings|my|preferences|notifications|messages|inbox|compose|submit)(\/|$|\?)/i.test(
        u,
      )
    )
      add(u);
  for (const url of verifiedSignedInReads) add(url);
  return out;
}

/**
 * Bearer token refresh info from candidates: an endpoint taking refresh_token. Pointers default to
 * the RFC 6749 names, or follow a sampled response's keys when there is one. A token must not go
 * to an endpoint that only looks right, so two of them give no refresh.
 */
export function refreshInfo(candidates: EndpointCandidate[]): LoginRoute["refresh"] | undefined {
  const found = candidates.filter(
    (x) => x.method === "POST" && x.params.some((p) => /^refresh_?token$/i.test(p.name)),
  );
  const c = found.find((x) => x.samples.some((s) => s.bodySample)) ?? found[0];
  if (!c || found.some((x) => x.urlTemplate !== c.urlTemplate)) return undefined;
  let tokenPointer = "/access_token";
  let expiresInPointer = "/expires_in";
  const sample = c.samples.find((s) => s.bodySample)?.bodySample;
  if (sample) {
    try {
      const parsed = JSON.parse(sample) as Record<string, unknown>;
      const tk = Object.keys(parsed).find((k) => /^access_?token$/i.test(k));
      const ex = Object.keys(parsed).find((k) => /^expires_?in$/i.test(k));
      if (tk) tokenPointer = `/${tk}`;
      if (ex) expiresInPointer = `/${ex}`;
    } catch {
      // keep defaults
    }
  }
  return { urlTemplate: c.urlTemplate, tokenPointer, expiresInPointer };
}
