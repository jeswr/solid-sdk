// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, test } from "@playwright/test";
import { createAccount } from "../../../../../packages/app-session/test/standalone/account";
import { signIn } from "../../../../../packages/app-session/test/standalone/browser";

test("built Money signs in with its own HTTPS client document and popup callback", async ({
  page,
  context,
  request,
  baseURL,
}, info) => {
  const issuer: string = info.config.metadata.issuer;
  const clientId = `${baseURL}/clientid.jsonld`;
  const redirect = `${baseURL}/callback.html`;
  const account = await createAccount(request, issuer, "Alice Money");
  const discovery = await request.get(new URL(".well-known/openid-configuration", issuer).href);
  expect(discovery.ok()).toBe(true);
  const { authorization_endpoint, registration_endpoint, token_endpoint } = await discovery.json();
  expect(registration_endpoint).toBe(new URL(".oidc/reg", issuer).href);

  const origins = new Set([baseURL, new URL(issuer).origin]);
  let reportRegistration: () => void;
  const registration = new Promise<void>((resolve) => {
    reportRegistration = resolve;
  });
  let registrations = 0;
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin + url.pathname === registration_endpoint) {
      registrations++;
      reportRegistration();
      return route.abort();
    }
    return origins.has(url.origin) ? route.continue() : route.abort();
  });

  // The callback closes immediately. Observe it at context level, before
  // initiating login. Keep state and authorization codes out of diagnostics.
  let state: string | null = null;
  const authorizations: { client: string | null; redirect: string | null }[] = [];
  let callbacks = 0;
  let tokenExchanges = 0;
  context.on("request", (req) => {
    const url = new URL(req.url());
    if (url.origin + url.pathname === authorization_endpoint && req.isNavigationRequest()) {
      state = url.searchParams.get("state");
      authorizations.push({
        client: url.searchParams.get("client_id"),
        redirect: url.searchParams.get("redirect_uri"),
      });
    }
    if (req.url() === token_endpoint && req.method() === "POST") {
      const grant = new URLSearchParams(req.postData() ?? "");
      if (
        grant.get("grant_type") === "authorization_code" &&
        grant.get("client_id") === clientId &&
        grant.get("redirect_uri") === redirect
      ) {
        tokenExchanges++;
      }
    }
  });
  context.on("response", (response) => {
    const url = new URL(response.url());
    if (
      url.origin + url.pathname === redirect &&
      response.request().isNavigationRequest() &&
      response.status() === 200 &&
      state &&
      url.searchParams.get("state") === state &&
      url.searchParams.get("code") &&
      !url.searchParams.has("error")
    )
      callbacks++;
  });

  await page.goto("/");
  const document = page.waitForResponse(
    (res) => res.url() === clientId && res.request().method() === "GET",
  );
  try {
    // A registration attempt can prevent the popup from ever opening.
    const result = await Promise.race([
      Promise.all([document, signIn(page, account)]),
      registration,
    ]);
    if (!result) throw new Error("Production attempted dynamic registration");
    const [response] = result;
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toMatch(/^application\/ld\+json\b/i);
    expect(await response.json()).toMatchObject({
      client_id: clientId,
      client_name: "Pod Money",
      client_uri: `${baseURL}/`,
      redirect_uris: [redirect],
      scope: "openid webid offline_access",
      token_endpoint_auth_method: "none",
    });
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.getByRole("menu").getByText(account.webId, { exact: true })).toBeVisible();
    expect(authorizations).toEqual([{ client: clientId, redirect }]);
    expect(callbacks).toBe(1);
    expect(tokenExchanges).toBe(1);
    // The client preflight alone cannot satisfy this assertion.
    const status = await request.get("/fixture-status");
    expect((await status.json()).cssReads).toBeGreaterThan(0);
  } finally {
    expect(registrations, "production must never attempt dynamic registration").toBe(0);
  }
});
