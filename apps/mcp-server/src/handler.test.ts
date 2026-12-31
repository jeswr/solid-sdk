// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol

import { createHash } from "node:crypto";
import { parseConnectionRecord, revokeConnectionRecord } from "@jeswr/mcp-connections";
import { createSessionVault, MemoryVaultStore, type PodSessionProvider } from "@jeswr/mcp-oauth";
import { describe, expect, it, vi } from "vitest";
import { connectionPod } from "../test/connection-pod.js";
import { navigation } from "../test/navigation.js";
import { CHANGES_VERSION } from "./consent.js";
import { createApp } from "./handler.js";

const ORIGIN = "https://mcp.example";
const CLIENT_ORIGIN = "https://client.example";
const publicOAuthRoutes = [
  ["/.well-known/oauth-authorization-server/auth", "GET"],
  ["/.well-known/oauth-protected-resource/mcp", "GET"],
  ["/auth/jwks", "GET"],
  ["/auth/register", "POST"],
  ["/auth/token", "POST"],
  ["/auth/revoke", "POST"],
] as const;
const verifier = "v".repeat(43);
const csrf = (html: string) => {
  const value = html.match(/name="csrf" value="([^"]+)"/)?.[1];
  if (!value) throw new Error("Missing CSRF input");
  return value;
};
const request = (path: string, init?: RequestInit) => new Request(new URL(path, ORIGIN), init);
const post = (path: string, cookie: string, fields: Record<string, string>, origin = ORIGIN) =>
  request(path, {
    method: "POST",
    headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });

async function fixture(
  upstreamFetch?: typeof fetch,
  allowedOrigins: readonly string[] = [],
  metadataFetch?: typeof fetch,
  settings: { readOnly?: boolean } = {},
) {
  let now = Math.floor(Date.now() / 1000);
  const pod = connectionPod();
  const vault = createSessionVault({
    key: Buffer.alloc(32, 8).toString("base64"),
    store: new MemoryVaultStore(),
  });
  const active = new Set<string>();
  const sessions: PodSessionProvider = {
    begin: vi.fn(async () => ({
      state: "upstream-state",
      authorizeUrl: "https://pod.example/authorize?state=upstream-state",
    })),
    complete: vi.fn(async () => {
      active.add("pod-session");
      return { id: "pod-session", webId: "https://pod.example/profile/card#me" };
    }),
    fetchFor: vi.fn(async () => pod.fetch),
    revoke: vi.fn(async (id) => {
      active.delete(id);
    }),
    isActive: async (id) => active.has(id),
  };
  const options = {
    publicOrigin: ORIGIN,
    vault,
    podSessions: sessions,
    now: () => now,
    upstreamFetch: upstreamFetch ?? pod.fetch,
    metadataFetch,
    allowedOrigins,
    ...settings,
  };
  const app = await createApp(options);
  const registration = await app(
    request("/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: '<script>alert("x")</script>',
        redirect_uris: ["http://127.0.0.1:4321/callback"],
        token_endpoint_auth_method: "none",
      }),
    }),
  );
  const { client_id: clientId } = await registration.json();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: "http://127.0.0.1:4321/callback",
    response_type: "code",
    resource: `${ORIGIN}/mcp`,
    state: "mcp-state",
    scope: "mcp",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  async function start(changes: Record<string, string> = {}) {
    const query = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) query.set(key, value);
    const response = await app(request(`/auth/authorize?${query}`));
    return {
      cookie: response.headers.getSetCookie()[0]?.split(";")[0] as string,
      csrf: csrf(await response.text()),
      response,
    };
  }
  async function consent(changes: Record<string, string> = {}) {
    const login = await start(changes);
    expect(
      (
        await app(
          post("/auth/login", login.cookie, { csrf: login.csrf, webid: "https://pod.example/" }),
        )
      ).status,
    ).toBe(200);
    const response = await app(
      request("/auth/callback?code=pod-code&state=upstream-state", {
        headers: { cookie: login.cookie },
      }),
    );
    expect(response.status).toBe(200);
    const html = await response.text();
    return { cookie: login.cookie, csrf: csrf(html), html, response };
  }
  async function token(code: string, extra: Record<string, string> = {}) {
    return app(
      post("/auth/token", "", {
        grant_type: "authorization_code",
        client_id: clientId,
        resource: `${ORIGIN}/mcp`,
        redirect_uri: params.get("redirect_uri") as string,
        code_verifier: verifier,
        code,
        ...extra,
      }),
    );
  }
  return {
    app,
    start,
    consent,
    token,
    sessions,
    options,
    clientId,
    pod,
    advance: (seconds = 601) => {
      now += seconds;
    },
  };
}

describe("OAuth composition", () => {
  it("preserves the browser deadline through login, consent and consumption", async () => {
    const f = await fixture();
    const cas = vi.spyOn(f.options.vault, "compareAndSwap");
    const retire = vi.spyOn(f.options.vault, "delete");
    const login = await f.start();
    f.advance(120);
    await f.app(
      post("/auth/login", login.cookie, { csrf: login.csrf, webid: "https://pod.example/" }),
    );
    const response = await f.app(
      request("/auth/callback?code=pod-code&state=upstream-state", {
        headers: { cookie: login.cookie },
      }),
    );
    const html = await response.text();
    await f.app(post("/auth/consent", login.cookie, { csrf: csrf(html), decision: "deny" }));
    const calls = cas.mock.calls.filter(([key]) => key.startsWith("browser:"));
    expect(calls[0]?.[3]).toBe(600);
    for (const call of calls.slice(1)) expect(call[3]).toBe(480);
    expect(retire.mock.calls.find(([key]) => key.startsWith("browser:"))?.[1]).toBe(480);
  });

  it("marks phishing DCR names unverified and shows the exact selected redirect and host", async () => {
    const f = await fixture();
    const redirect = 'https://evil.example:8443/cb?x=<img>&q="quoted"';
    const registration = await f.app(
      request("/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Claude",
          redirect_uris: ["https://safe.example/cb", redirect],
        }),
      }),
    );
    const client = await registration.json();
    const consent = await f.consent({ client_id: client.client_id, redirect_uri: redirect });
    expect(consent.html).toContain("<bdi>Claude</bdi> (unverified (self-declared))");
    expect(consent.html).toContain("Redirect host: <strong><bdi>evil.example:8443</bdi></strong>");
    expect(consent.html).toContain(
      "https://evil.example:8443/cb?x=&lt;img&gt;&amp;q=&quot;quoted&quot;",
    );
    expect(consent.html).not.toContain("safe.example");
    expect(consent.html).not.toContain("<img>");
  });

  it("identifies a metadata-document client by its URL host and escapes its self-declared name", async () => {
    const id = "https://identity.example:8443/client.json";
    const f = await fixture(undefined, [], async () =>
      Response.json({
        client_id: id,
        client_name: "<b>Claude</b>",
        redirect_uris: ["http://127.0.0.1:4321/callback"],
      }),
    );
    const consent = await f.consent({ client_id: id });
    expect(consent.html).toContain("Client: <strong><bdi>identity.example:8443</bdi></strong>");
    expect(consent.html).toContain("&lt;b&gt;Claude&lt;/b&gt;");
    expect(consent.html).toContain("Redirect host: <strong><bdi>127.0.0.1:4321</bdi></strong>");
    expect(consent.html).toContain(id);
    expect(consent.html).not.toContain("<b>Claude</b>");
  });

  it("shows IDN identity and redirect hosts in punycode with isolated untrusted fields", async () => {
    const id = "https://bücher.example/client.json";
    const redirect = "https://éxample.example/callback";
    const f = await fixture(undefined, [], async () =>
      Response.json({ client_id: id, client_name: "Book app", redirect_uris: [redirect] }),
    );
    const consent = await f.consent({ client_id: id, redirect_uri: redirect });
    expect(consent.html).toContain("Client: <strong><bdi>xn--bcher-kva.example</bdi></strong>");
    expect(consent.html).toContain(
      "Redirect host: <strong><bdi>xn--xample-9ua.example</bdi></strong>",
    );
    expect(consent.html).toContain(`<bdi>${redirect}</bdi>`);
    expect(consent.html).toContain("<bdi>Book app</bdi>");
    expect(consent.html).toContain("<bdi>https://pod.example/profile/card#me</bdi>");
    expect(consent.html).toContain("<bdi>mcp</bdi>");
  });

  it("gives abandoned browser records a bounded TTL", async () => {
    const f = await fixture();
    const cas = vi.spyOn(f.options.vault, "compareAndSwap");
    await f.start();
    const call = cas.mock.calls.find(([id]) => id.startsWith("browser:"));
    expect(call?.[3]).toBe(600);
  });

  it.each(
    publicOAuthRoutes,
  )("allows browser preflight and responses on %s", async (path, method) => {
    const { app } = await fixture(undefined, [CLIENT_ORIGIN]);
    const preflight = await app(
      request(path, {
        method: "OPTIONS",
        headers: {
          origin: CLIENT_ORIGIN,
          "access-control-request-method": method,
          "access-control-request-headers": "content-type, mcp-protocol-version",
        },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(await preflight.text()).toBe("");
    expect(preflight.headers.get("access-control-allow-methods")).toBe(`${method}, OPTIONS`);
    expect(preflight.headers.get("access-control-allow-headers")?.toLowerCase()).toBe(
      "content-type, mcp-protocol-version",
    );
    const response = await app(request(path, { method, headers: { origin: CLIENT_ORIGIN } }));
    // Invalid POST bodies still return readable OAuth errors to the allowed browser.
    expect(response.status).toBe(method === "GET" ? 200 : 415);
    for (const result of [preflight, response]) {
      expect(result.headers.get("access-control-allow-origin")).toBe(CLIENT_ORIGIN);
      expect(result.headers.get("vary")).toBe("Origin");
      expect(result.headers.get("access-control-allow-credentials")).toBeNull();
      expect(result.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("completes registration, PKCE token exchange and revocation for an allowed browser", async () => {
    const f = await fixture(undefined, [CLIENT_ORIGIN]);
    const registration = await f.app(
      request("/auth/register", {
        method: "POST",
        headers: { origin: CLIENT_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({
          redirect_uris: ["http://127.0.0.1:4321/callback"],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    expect(registration.status).toBe(201);
    expect(registration.headers.get("access-control-allow-origin")).toBe(CLIENT_ORIGIN);
    const { client_id: clientId } = await registration.json();
    const login = await f.start({ client_id: clientId });
    await f.app(
      post("/auth/login", login.cookie, { csrf: login.csrf, webid: "https://pod.example/" }),
    );
    const consent = await f.app(
      request("/auth/callback?code=pod-code&state=upstream-state", {
        headers: { cookie: login.cookie },
      }),
    );
    const approved = await f.app(
      post("/auth/consent", login.cookie, { csrf: csrf(await consent.text()), decision: "allow" }),
    );
    const token = await f.app(
      post(
        "/auth/token",
        "",
        {
          grant_type: "authorization_code",
          client_id: clientId,
          redirect_uri: "http://127.0.0.1:4321/callback",
          resource: `${ORIGIN}/mcp`,
          code_verifier: verifier,
          code: (await navigation(approved)).searchParams.get("code") as string,
        },
        CLIENT_ORIGIN,
      ),
    );
    expect(token.status).toBe(200);
    expect(token.headers.get("access-control-allow-origin")).toBe(CLIENT_ORIGIN);
    const tokens = await token.json();
    const revoked = await f.app(
      post("/auth/revoke", "", { token: tokens.refresh_token, client_id: clientId }, CLIENT_ORIGIN),
    );
    expect(revoked.status).toBe(200);
    expect(revoked.headers.get("access-control-allow-origin")).toBe(CLIENT_ORIGIN);
    expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
  });

  it("rejects unlisted origins and invalid preflight methods without widening browser form access", async () => {
    const f = await fixture(undefined, [CLIENT_ORIGIN]);
    for (const [path, method] of publicOAuthRoutes) {
      for (const origin of ["https://evil.example", `${CLIENT_ORIGIN}.evil.example`, "null"]) {
        for (const init of [
          { method, headers: { origin } },
          { method: "OPTIONS", headers: { origin, "access-control-request-method": method } },
        ]) {
          const response = await f.app(request(path, init));
          expect(response.status).toBe(403);
          expect(response.headers.get("access-control-allow-origin")).toBeNull();
        }
      }
      const preflight = await f.app(
        request(path, {
          method: "OPTIONS",
          headers: { origin: CLIENT_ORIGIN, "access-control-request-method": "DELETE" },
        }),
      );
      expect(preflight.status).toBe(405);
      expect(preflight.headers.get("access-control-allow-methods")).toBeNull();
      for (const headers of [{}, { origin: ORIGIN }]) {
        const response = await f.app(request(path, { method, headers }));
        expect(response.status).toBe(method === "GET" ? 200 : 415);
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
      }
      const noOrigin = await f.app(
        request(path, { method: "OPTIONS", headers: { "access-control-request-method": method } }),
      );
      expect(noOrigin.status).toBe(405);
      expect(noOrigin.headers.get("access-control-allow-origin")).toBeNull();
    }
    const login = await f.start();
    const consent = await f.consent();
    for (const [path, cookie, fields] of [
      ["/auth/login", login.cookie, { csrf: login.csrf, webid: "https://pod.example/" }],
      ["/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "allow" }],
    ] as const) {
      const response = await f.app(post(path, cookie, fields, CLIENT_ORIGIN));
      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      const preflight = await f.app(
        request(path, {
          method: "OPTIONS",
          headers: { origin: CLIENT_ORIGIN, "access-control-request-method": "POST" },
        }),
      );
      expect(preflight.status).toBe(405);
      expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
    }
    expect(f.sessions.begin).toHaveBeenCalledOnce();
  });

  it("keeps public OAuth browser access disabled without an allowlist", async () => {
    const { app } = await fixture();
    for (const [path, method] of publicOAuthRoutes) {
      const response = await app(request(path, { method, headers: { origin: CLIENT_ORIGIN } }));
      expect(response.status).toBe(403);
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("serves health, exact Client ID Document, metadata and security headers", async () => {
    const { app } = await fixture();
    for (const path of [
      "/healthz",
      "/client-id.jsonld",
      "/.well-known/oauth-authorization-server/auth",
      "/.well-known/oauth-protected-resource/mcp",
      "/missing",
    ]) {
      const response = await app(request(path));
      expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    const response = await app(request("/client-id.jsonld"));
    expect(response.headers.get("content-type")).toBe("application/ld+json");
    expect(await response.json()).toMatchObject({
      client_id: `${ORIGIN}/client-id.jsonld`,
      redirect_uris: [`${ORIGIN}/auth/callback`],
      scope: "openid webid offline_access",
      token_endpoint_auth_method: "none",
    });
    expect((await app(request("/healthz", { headers: { host: "attacker.example" } }))).status).toBe(
      403,
    );
    expect((await app(request("/mcp"))).headers.get("www-authenticate")).toContain(
      `${ORIGIN}/.well-known/oauth-protected-resource/mcp`,
    );
    expect(
      (await app(request("/mcp", { headers: { origin: "https://attacker.example" } }))).status,
    ).toBe(403);
  });

  it("requires explicit approval, escapes metadata, issues only MCP tokens and persists across workers", async () => {
    const f = await fixture();
    const consent = await f.consent();
    expect(consent.html).not.toContain("<script>");
    expect(consent.html).toContain("&lt;script&gt;");
    expect(consent.html).toContain("Read your calendar, tasks, contacts, notes and saved links");
    expect(consent.html).toContain(
      "Add, change or remove your events, tasks, contacts, notes, links or files",
    );
    expect(consent.html).not.toContain("Add calendar events");
    expect(consent.html).not.toContain("pod-code");
    const second = await createApp(f.options);
    const response = await second(
      post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "allow" }),
    );
    const redirect = await navigation(response);
    expect(redirect.searchParams.get("state")).toBe("mcp-state");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    const tokenResponse = await f.token(redirect.searchParams.get("code") as string);
    expect(tokenResponse.status).toBe(200);
    const tokens = await tokenResponse.json();
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 600 });
    expect(JSON.stringify(tokens)).not.toContain("pod-code");
    const keys = await (await second(request("/auth/jwks"))).json();
    expect(keys).toEqual(await (await f.app(request("/auth/jwks"))).json());
    // Verification on another worker reaches its pod factory, rather than failing auth.
    expect(
      (
        await second(
          request("/mcp", {
            method: "POST",
            headers: { authorization: `Bearer ${tokens.access_token}` },
            body: "{}",
          }),
        )
      ).status,
    ).toBe(406);
    expect(f.sessions.fetchFor).toHaveBeenCalledWith("pod-session");
    expect(
      (
        await f.app(
          post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "allow" }),
        )
      ).status,
    ).toBe(400);
    await f.app(post("/auth/revoke", "", { token: tokens.refresh_token, client_id: f.clientId }));
    expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
    expect(
      (
        await second(
          request("/mcp", { headers: { authorization: `Bearer ${tokens.access_token}` } }),
        )
      ).status,
    ).toBe(401);
  });

  it("denies consent and destroys the upstream session", async () => {
    const f = await fixture();
    const consent = await f.consent();
    const response = await f.app(
      post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "deny" }),
    );
    expect((await navigation(response)).searchParams.get("error")).toBe("access_denied");
    expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
  });

  describe("a login address that doesn't work", () => {
    const Wrong = "That address didn't work.";
    async function submit(
      f: Awaited<ReturnType<typeof fixture>>,
      login: { cookie: string; csrf: string },
      webid: string,
    ) {
      const response = await f.app(post("/auth/login", login.cookie, { csrf: login.csrf, webid }));
      return { response, html: await response.text() };
    }
    const refuse = (f: Awaited<ReturnType<typeof fixture>>) =>
      vi.mocked(f.sessions.begin).mockRejectedValueOnce(new Error("secret upstream detail"));

    it("shows the form again with a plain message, then signs in with the right one", async () => {
      const f = await fixture();
      const login = await f.start();
      refuse(f);
      const { response, html } = await submit(f, login, "https://typo.example/");
      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(html).toContain("<h1>Connect your pod</h1>");
      expect(html).toMatch(/<p id="webid-error" role="alert">That address didn't work\./);
      expect(html).toMatch(/<input id="webid"[^>]*aria-invalid="true"/);
      expect(html).toMatch(/<input id="webid"[^>]*aria-describedby="webid-error webid-help"/);
      expect(html).toContain('value="https://typo.example/"');
      expect(html).not.toMatch(/secret upstream detail|invalid_request|server_error/);
      const retry = { cookie: login.cookie, csrf: csrf(html) };
      const second = await submit(f, retry, "https://pod.example/");
      expect(second.response.status).toBe(200);
      expect(second.html).toContain("Continue to sign in");
      const callback = await f.app(
        request("/auth/callback?code=pod-code&state=upstream-state", {
          headers: { cookie: login.cookie },
        }),
      );
      expect(await callback.text()).toContain("Allow this assistant to use your pod?");
    });

    it.each([
      "",
      "not an address",
      "javascript:alert(1)",
      "http://pod.example/",
    ])("asks again for %j without contacting anything", async (webid) => {
      const upstream = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
      const f = await fixture(upstream);
      vi.mocked(f.sessions.begin).mockImplementation(async (address) => {
        throw new Error(`refused ${address}`);
      });
      const { response, html } = await submit(f, await f.start(), webid);
      expect(response.status).toBe(400);
      expect(html).toContain(Wrong);
      expect(html).not.toMatch(/href=/);
      expect(upstream).not.toHaveBeenCalled();
    });

    it("gives one answer whatever went wrong, so it can't be used to probe other servers", async () => {
      const seen = new Set<string>();
      const answers: (() => Promise<Response>)[] = [
        async () => new Response(null, { status: 404 }),
        async () => new Response("internal", { status: 500 }),
        async () => new Response("<a> <b> <c>.", { headers: { "content-type": "text/turtle" } }),
        async () => {
          throw new Error("ECONNREFUSED 10.0.0.1");
        },
      ];
      for (const answer of answers) {
        const f = await fixture(answer);
        vi.mocked(f.sessions.begin).mockRejectedValue(new Error("no issuer"));
        const login = await f.start();
        const { response, html } = await submit(f, login, "https://target.example/card#me");
        seen.add(`${response.status} ${html.replaceAll(login.csrf, "")}`);
      }
      expect(seen.size).toBe(1);
    });

    it("returns the typed address as inert text", async () => {
      const f = await fixture();
      refuse(f);
      const { html } = await submit(
        f,
        await f.start(),
        'https://x.example/"><script>alert(1)</script>',
      );
      expect(html).toContain(Wrong);
      expect(html).not.toContain("<script");
      expect(html).toContain("&quot;&gt;&lt;script&gt;");
    });

    it("still refuses another site, a wrong token and a missing cookie after a failed try", async () => {
      const f = await fixture();
      const login = await f.start();
      refuse(f);
      await submit(f, login, "https://typo.example/");
      const right = { csrf: login.csrf, webid: "https://pod.example/" };
      const refused = [
        post("/auth/login", login.cookie, right, "https://evil.example"),
        post("/auth/login", login.cookie, { ...right, csrf: "wrong" }),
        post("/auth/login", "", right),
      ];
      for (const attempt of refused) {
        const response = await f.app(attempt);
        expect(response.status).toBeGreaterThanOrEqual(400);
        expect(response.headers.get("content-type")).toContain("application/json");
      }
      expect(f.sessions.begin).toHaveBeenCalledTimes(1);
    });

    it("does not extend the time allowed, and lets only one of two attempts through", async () => {
      const f = await fixture();
      const login = await f.start();
      refuse(f);
      await submit(f, login, "https://typo.example/");
      const both = await Promise.all([
        submit(f, login, "https://pod.example/"),
        submit(f, login, "https://pod.example/"),
      ]);
      expect(both.map(({ response }) => response.status).sort()).toEqual([200, 400]);
      const late = await f.start();
      f.advance(590);
      refuse(f);
      expect((await submit(f, late, "https://typo.example/")).html).toContain(Wrong);
      f.advance(20);
      const expired = await submit(f, late, "https://pod.example/");
      expect(expired.response.status).toBe(400);
      expect(expired.html).not.toContain("Continue to sign in");
    });

    it("sends a faulty request from the assistant back to it, not to the form", async () => {
      const f = await fixture();
      const login = await f.start({ scope: "everything" });
      const { html } = await submit(f, login, "https://pod.example/");
      expect(html).not.toContain(Wrong);
      expect(html).toContain("error=invalid_scope");
      expect(f.sessions.begin).not.toHaveBeenCalled();
    });
  });

  it("resolves fragment WebIDs before discovery and rejects a different verified owner", async () => {
    const f = await fixture(
      async () =>
        new Response(
          "<https://pod.example/profile/card#other> <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://pod.example/>.",
          { headers: { "content-type": "text/turtle" } },
        ),
    );
    const login = await f.start();
    expect(
      (
        await f.app(
          post("/auth/login", login.cookie, {
            csrf: login.csrf,
            webid: "https://pod.example/profile/card#other",
          }),
        )
      ).status,
    ).toBe(200);
    expect(f.sessions.begin).toHaveBeenCalledWith(
      "https://pod.example/",
      `${ORIGIN}/auth/callback`,
    );
    const response = await f.app(
      request("/auth/callback?code=x&state=upstream-state", { headers: { cookie: login.cookie } }),
    );
    expect(new URL(response.headers.get("location") as string).searchParams.get("error")).toBe(
      "access_denied",
    );
    expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
  });

  it("rejects PKCE mismatch without consuming the code, and retires the session on code reuse", async () => {
    const f = await fixture();
    const consent = await f.consent();
    const approved = await f.app(
      post("/auth/consent", consent.cookie, {
        csrf: consent.csrf,
        decision: "allow",
        sessionId: "attacker-selected",
      }),
    );
    const code = (await navigation(approved)).searchParams.get("code") as string;
    expect((await f.token(code, { code_verifier: "x".repeat(43) })).status).toBe(400);
    expect((await f.token(code)).status).toBe(200);
    expect((await f.token(code)).status).toBe(400);
    expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
    expect(f.sessions.revoke).not.toHaveBeenCalledWith("attacker-selected");
  });

  it("rejects consent CSRF and callback replay while preserving a valid approval", async () => {
    const f = await fixture();
    const consent = await f.consent();
    expect(
      (await f.app(post("/auth/consent", consent.cookie, { csrf: "wrong", decision: "allow" })))
        .status,
    ).toBe(403);
    expect(
      (
        await f.app(
          post(
            "/auth/consent",
            consent.cookie,
            { csrf: consent.csrf, decision: "allow" },
            "https://evil.example",
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await f.app(
          request("/auth/callback?code=x&state=upstream-state", {
            headers: { cookie: consent.cookie },
          }),
        )
      ).status,
    ).toBe(400);
    expect(f.sessions.complete).toHaveBeenCalledOnce();
    expect(
      (
        await f.app(
          post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "allow" }),
        )
      ).status,
    ).toBe(200);
  });

  it("rejects missing cookies, wrong state, foreign origins and CSRF before broker completion", async () => {
    const f = await fixture();
    const login = await f.start();
    expect(login.response.headers.get("set-cookie")).toContain("Secure");
    expect(login.response.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Lax");
    for (const [cookie, token, origin] of [
      ["", login.csrf, ORIGIN],
      [login.cookie, "wrong", ORIGIN],
      [login.cookie, login.csrf, "https://evil.example"],
    ]) {
      expect(
        (
          await f.app(
            post(
              "/auth/login",
              cookie as string,
              { csrf: token as string, webid: "https://pod.example/" },
              origin,
            ),
          )
        ).status,
      ).toBeGreaterThanOrEqual(400);
    }
    expect(f.sessions.begin).not.toHaveBeenCalled();
    await f.app(
      post("/auth/login", login.cookie, { csrf: login.csrf, webid: "https://pod.example/" }),
    );
    for (const [query, cookie] of [
      ["state=wrong", login.cookie],
      ["state=upstream-state", ""],
      ["state=upstream-state&state=upstream-state", login.cookie],
    ]) {
      expect(
        (
          await f.app(
            request(`/auth/callback?code=x&${query}`, { headers: { cookie: cookie as string } }),
          )
        ).status,
      ).toBe(400);
    }
    expect(f.sessions.complete).not.toHaveBeenCalled();
  });

  it("consumes consent exactly once during concurrent approval and rejects expiry", async () => {
    const f = await fixture();
    const consent = await f.consent();
    const responses = await Promise.all(
      [1, 2].map(() =>
        f.app(post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "allow" })),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([200, 400]);
    const other = await fixture();
    const expired = await other.consent();
    other.advance();
    expect(
      (
        await other.app(
          post("/auth/consent", expired.cookie, { csrf: expired.csrf, decision: "allow" }),
        )
      ).status,
    ).toBe(400);
    expect(other.sessions.revoke).toHaveBeenCalled();
  });

  it.each([
    { code_challenge_method: "plain" },
    { resource: "https://evil.example/mcp" },
    { redirect_uri: "https://evil.example/callback" },
  ])("rejects invalid OAuth parameters before contacting the pod: %j", async (changes) => {
    const f = await fixture();
    const login = await f.start(changes);
    const response = await f.app(
      post("/auth/login", login.cookie, { csrf: login.csrf, webid: "https://pod.example/" }),
    );
    expect(response.status === 400 || (await navigation(response)).searchParams.has("error")).toBe(
      true,
    );
    expect(f.sessions.begin).not.toHaveBeenCalled();
  });
});

async function connectedFixture(settings: { readOnly?: boolean } = {}) {
  const f = await fixture(undefined, [], undefined, settings);
  const consent = await f.consent();
  const approved = await f.app(
    post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "allow" }),
  );
  const code = (await navigation(approved)).searchParams.get("code") as string;
  const response = await f.token(code);
  expect(response.status).toBe(200);
  const tokens = await response.json();
  const url = f.pod
    .snapshot()
    .resources.map(([url]) => url)
    .find((url) => /\/clients\/[a-f0-9]{32}\.ttl$/.test(url));
  if (!url) throw new Error("Missing persisted connection");
  const mcp = () =>
    f.app(request("/mcp", { headers: { authorization: `Bearer ${tokens.access_token}` } }));
  return { ...f, tokens, url, mcp };
}
it("asks again before a server that now allows changes serves a connection approved without them", async () => {
  const f = await connectedFixture();
  expect((await f.mcp()).status).toBe(405);
  const writable = await createApp({ ...f.options, readOnly: false });
  const authorization = `Bearer ${f.tokens.access_token}`;
  expect((await writable(request("/mcp", { headers: { authorization } }))).status).toBe(401);
  // Without a new approval there is no new token either.
  const refresh = await writable(
    post("/auth/token", "", {
      grant_type: "refresh_token",
      client_id: f.clientId,
      resource: `${ORIGIN}/mcp`,
      refresh_token: f.tokens.refresh_token,
    }),
  );
  expect(refresh.status).toBe(400);
});
it.each([
  undefined,
  1,
  2,
])("asks again when changes were approved under list %s", async (version) => {
  const f = await connectedFixture({ readOnly: false });
  expect((await f.mcp()).status).toBe(405);
  const get = f.options.vault.get;
  vi.spyOn(f.options.vault, "get").mockImplementation(async (id) =>
    id.startsWith("approval:")
      ? version === undefined
        ? undefined
        : Buffer.from(String(version))
      : get(id),
  );
  expect((await f.mcp()).status).toBe(401);
});
const approvals = (f: Awaited<ReturnType<typeof connectedFixture>>, stored: string) => {
  const get = f.options.vault.get;
  vi.spyOn(f.options.vault, "get").mockImplementation(async (id) =>
    id.startsWith("approval:") ? Buffer.from(stored) : get(id),
  );
};
it.each([
  [String(CHANGES_VERSION + 1), 405],
  [`"${CHANGES_VERSION}"`, 401],
  ["true", 401],
  ["null", 401],
])("serves changes approved under this list or a later one only: %s", async (stored, status) => {
  const f = await connectedFixture({ readOnly: false });
  approvals(f, stored);
  expect((await f.mcp()).status).toBe(status);
});
it("asks to try again later, and ends nothing, when the vault can't say what was approved", async () => {
  const f = await connectedFixture({ readOnly: false });
  const get = f.options.vault.get;
  const broken = vi.spyOn(f.options.vault, "get").mockImplementation(async (id) => {
    if (id.startsWith("approval:")) throw new Error("private vault detail");
    return get(id);
  });
  const response = await f.mcp();
  expect(response.status).toBe(503);
  expect(response.headers.get("retry-after")).toBe("5");
  expect(await response.text()).not.toContain("vault");
  expect(f.sessions.revoke).not.toHaveBeenCalled();
  broken.mockImplementation(get);
  expect((await f.mcp()).status).toBe(405);
});
describe("a connection that ends because its approval is out of date", () => {
  const record = async (f: Awaited<ReturnType<typeof connectedFixture>>) =>
    parseConnectionRecord(await (await f.pod.fetch(f.url)).text(), "text/turtle", f.url);
  it("is marked as ended in the person's own list", async () => {
    const f = await connectedFixture({ readOnly: false });
    approvals(f, "1");
    expect((await record(f)).revokedAt).toBeUndefined();
    expect((await f.mcp()).status).toBe(401);
    expect((await record(f)).revokedAt).toBeInstanceOf(Date);
    expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
  });
  it("is marked over a newer version of the record, never over one that was not read", async () => {
    const f = await connectedFixture({ readOnly: false });
    approvals(f, "1");
    const conditions: (string | null)[] = [];
    vi.mocked(f.sessions.fetchFor).mockResolvedValue(async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "PUT" && request.url === f.url) {
        conditions.push(request.headers.get("if-match"));
        if (conditions.length === 1) return new Response(null, { status: 412 });
      }
      return f.pod.fetch(request);
    });
    expect((await f.mcp()).status).toBe(401);
    expect(conditions).toEqual([expect.stringMatching(/^"/), expect.stringMatching(/^"/)]);
    expect((await record(f)).revokedAt).toBeInstanceOf(Date);
  });
  it.each([
    ["the pod is down", async () => new Response(null, { status: 503 })],
    [
      "the record holds something else",
      async () => new Response("<#a> <#b> <#c>.", { headers: { etag: '"1"' } }),
    ],
    [
      "the record has no version",
      async () => new Response("", { headers: { "content-type": "text/turtle" } }),
    ],
  ])("ends all the same when %s", async (_what, answer) => {
    const f = await connectedFixture({ readOnly: false });
    approvals(f, "1");
    const methods: string[] = [];
    vi.mocked(f.sessions.fetchFor).mockResolvedValue(async (input, init) => {
      methods.push(new Request(input, init).method);
      return answer();
    });
    expect((await f.mcp()).status).toBe(401);
    expect(methods).not.toContain("PUT");
    expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
  });
});
describe("a consent page approved on a server with other permissions", () => {
  it.each([
    [undefined, false],
    [false, undefined],
  ])("allows nothing (readOnly %s, then %s)", async (shown, present) => {
    const f = await fixture(undefined, [], undefined, { readOnly: shown });
    const consent = await f.consent();
    const put = vi.spyOn(f.options.vault, "put");
    const other = await createApp({ ...f.options, readOnly: present });
    const allow = () =>
      post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "allow" });
    const response = await other(allow());
    expect(response.status).toBe(400);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    const html = await response.text();
    expect(html).toContain("connect it again");
    expect(html).not.toContain("href");
    expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
    expect(put.mock.calls.filter(([key]) => key.startsWith("approval:"))).toEqual([]);
    expect(f.pod.snapshot().resources.some(([url]) => url.includes("/clients/"))).toBe(false);
    // The page is spent, on the server that showed it too.
    expect((await f.app(allow())).status).toBe(400);
  });
  it("can still be declined", async () => {
    const f = await fixture();
    const consent = await f.consent();
    const other = await createApp({ ...f.options, readOnly: false });
    const response = await other(
      post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "deny" }),
    );
    expect((await navigation(response)).searchParams.get("error")).toBe("access_denied");
  });
});
it("retires a verified grant irreversibly after owner revocation even if the record is recreated", async () => {
  const f = await connectedFixture();
  expect((await f.mcp()).status).toBe(405);
  const original = await (await f.pod.fetch(f.url)).text();
  const body = await revokeConnectionRecord(original, "text/turtle", f.url, new Date());
  await f.pod.fetch(f.url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  expect((await f.mcp()).status).toBe(401);
  expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
  await f.pod.fetch(f.url, { method: "DELETE" });
  await f.pod.fetch(f.url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: original,
  });
  expect((await f.mcp()).status).toBe(401);
  const refresh = await f.app(
    post("/auth/token", "", {
      grant_type: "refresh_token",
      client_id: f.clientId,
      resource: `${ORIGIN}/mcp`,
      refresh_token: f.tokens.refresh_token,
    }),
  );
  expect(refresh.status).toBe(400);
  expect(await refresh.json()).toMatchObject({ error: "invalid_grant" });
});
it("returns retryable 503 without revoking the grant on pod outages", async () => {
  const f = await connectedFixture();
  vi.mocked(f.sessions.fetchFor).mockResolvedValue(async () => new Response(null, { status: 503 }));
  const unavailable = await f.mcp();
  expect(unavailable.status).toBe(503);
  expect(unavailable.headers.get("retry-after")).toBe("5");
  expect(f.sessions.revoke).not.toHaveBeenCalled();
  vi.mocked(f.sessions.fetchFor).mockResolvedValue(f.pod.fetch);
  expect((await f.mcp()).status).toBe(405);
});
it("denies missing records with the same generic 401 even when revocation cleanup fails", async () => {
  const f = await connectedFixture();
  await f.pod.fetch(f.url, { method: "DELETE" });
  vi.mocked(f.sessions.revoke).mockRejectedValue(new Error("private cleanup failure"));
  const response = await f.mcp();
  expect(response.status).toBe(401);
  expect(await response.text()).not.toContain("cleanup");
  expect((await f.mcp()).status).toBe(401);
});
it.each([
  false,
  true,
])("failed consent record persistence issues server_error even if cleanup fails (%s)", async (cleanupFails) => {
  const f = await fixture();
  const consent = await f.consent();
  if (cleanupFails)
    vi.mocked(f.sessions.revoke).mockRejectedValue(new Error("private cleanup failed"));
  const failedWrites: string[] = [];
  vi.mocked(f.sessions.fetchFor).mockResolvedValue(async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "PUT" && /\/clients\/[a-f0-9]{32}\.ttl$/.test(request.url)) {
      failedWrites.push(request.url);
      return new Response(null, { status: 503 });
    }
    return f.pod.fetch(request);
  });
  const approval = await f.app(
    post("/auth/consent", consent.cookie, { csrf: consent.csrf, decision: "allow" }),
  );
  const destination = await navigation(approval);
  expect(destination.searchParams.get("error")).toBe("server_error");
  expect(destination.searchParams.has("code")).toBe(false);
  expect(destination.searchParams.get("state")).toBe("mcp-state");
  expect(f.sessions.revoke).toHaveBeenCalledWith("pod-session");
  if (!cleanupFails) expect(await f.sessions.isActive?.("pod-session")).toBe(false);
  expect(failedWrites).toHaveLength(1);
});
