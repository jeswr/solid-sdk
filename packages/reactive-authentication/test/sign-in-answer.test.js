// AUTHORED-BY Claude Opus 5.6
import assert from "node:assert/strict";
import * as oauth from "oauth4webapi";
import { test } from "vitest";
import { challengeContext } from "../src/challenge.js";
import {
  authorizationCodeGrant,
  ClientCredentialsTokenProvider,
  createServerOidcClient,
  OAuthCodeSource,
  OidcSession,
  ProviderNotIdentifiedError,
  ReactiveAuthenticationError,
  SessionFence,
  UnboundTokenError,
} from "../src/mod.js";

const client = { client_id: "https://app.example/id", token_endpoint_auth_method: "none" };
const redirectUri = "https://app.example/callback";
const listed = "https://datapod.igrant.io";

const segment = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const jwt = (payload) => `${segment({ alg: "ES256" })}.${segment(payload)}.signature`;

/** A provider reduced to what the checks read: its metadata, its answer and its token response. */
async function provider(issuer, options = {}) {
  const base = new URL(issuer).origin;
  const keys = await oauth.generateKeyPair("ES256");
  const dpop = oauth.DPoP(client, keys);
  const tokenRequests = [];
  const prompts = [];
  const as = {
    issuer,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    ...options.metadata,
  };
  const http = {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const form = new URLSearchParams(await request.text());
      tokenRequests.push(form);
      const token = { access_token: "access", token_type: "DPoP", ...options.token };
      const jkt = await dpop.calculateThumbprint();
      if (typeof token.access_token === "function") token.access_token = token.access_token(jkt);
      return Response.json(token);
    },
  };
  const codeProvider = {
    async getCode(url) {
      prompts.push(url.searchParams.get("prompt"));
      const answer = new URL(redirectUri);
      const parameters = { state: url.searchParams.get("state"), code: "code", iss: issuer };
      const changed = options.answer?.(parameters, prompts.length) ?? parameters;
      for (const [name, value] of Object.entries(changed))
        for (const each of [value].flat())
          if (each !== undefined) answer.searchParams.append(name, each);
      return { value: answer.href, [Symbol.dispose]() {} };
    },
  };
  const grant = (extra = {}) =>
    authorizationCodeGrant({
      authorizationServer: as,
      client,
      redirectUri,
      codeProvider,
      scopes: ["webid"],
      signal: new AbortController().signal,
      silentFirst: false,
      dpop,
      http,
      ...extra,
    });
  return { as, dpop, keys, http, codeProvider, tokenRequests, prompts, grant };
}

const without = ({ iss: _, ...rest }) => rest;
const refusedAs = (reason, issuer) => (error) => {
  assert.ok(error instanceof ProviderNotIdentifiedError);
  assert.ok(error instanceof ReactiveAuthenticationError);
  assert.equal(error.name, "ProviderNotIdentifiedError");
  assert.equal(error.reason, reason);
  assert.equal(error.issuer, issuer);
  return true;
};

test("a code is redeemed when the provider names itself", async () => {
  const op = await provider("https://op.example/");
  assert.equal((await op.grant()).access_token, "access");
  assert.equal(op.tokenRequests.length, 1);
});

test("a code without iss never reaches the token endpoint", async () => {
  const op = await provider("https://op.example/", { answer: without });
  await assert.rejects(op.grant(), (error) => {
    assert.match(error.message, /^op\.example did not confirm/);
    assert.match(error.message, /another sign-in provider/);
    return refusedAs("missing", "https://op.example/")(error);
  });
  assert.equal(op.tokenRequests.length, 0);
});

test.each([
  ["another issuer", { iss: "https://other.example/" }],
  ["an empty issuer", { iss: "" }],
  ["the issuer without its trailing slash", { iss: "https://op.example" }],
  ["the issuer twice", { iss: ["https://op.example/", "https://op.example/"] }],
  ["the issuer and another one", { iss: ["https://op.example/", "https://other.example/"] }],
  ["an error from another issuer", { iss: "https://other.example/", error: "access_denied" }],
])("an answer that names %s is refused", async (_, change) => {
  const op = await provider("https://op.example/", {
    answer: (parameters) => ({ ...parameters, ...change }),
  });
  await assert.rejects(op.grant(), (error) => {
    assert.match(error.message, /different provider answered/);
    return refusedAs("different", "https://op.example/")(error);
  });
  assert.equal(op.tokenRequests.length, 0);
});

test.each([
  listed,
  `${listed}/`,
])("a reviewed issuer without iss still signs in (%s)", async (issuer) => {
  const op = await provider(issuer, { answer: without });
  assert.equal((await op.grant()).access_token, "access");
});

test("the reviewed list drops only the missing-iss check", async () => {
  const wrong = await provider(listed, {
    answer: (parameters) => ({ ...parameters, iss: "https://other.example/" }),
  });
  await assert.rejects(wrong.grant(), refusedAs("different", listed));

  const announced = await provider(listed, {
    answer: without,
    metadata: { authorization_response_iss_parameter_supported: true },
  });
  await assert.rejects(announced.grant(), refusedAs("missing", listed));

  const strict = await provider(listed, { answer: without });
  await assert.rejects(strict.grant({ serverQuirks: false }), refusedAs("missing", listed));

  for (const op of [wrong, announced, strict]) assert.equal(op.tokenRequests.length, 0);
});

test.each([
  "https://solidweb.org",
  "https://login.inrupt.com",
  "https://solidcommunity.net/",
  "https://datapod.igrant.io.other.example",
  "https://datapod.igrant.io/tenant",
  "https://datapod.igrant.io:8443",
  "https://alice.datapod.igrant.io",
])("%s is not on the reviewed list", async (issuer) => {
  const op = await provider(issuer, { answer: without });
  await assert.rejects(op.grant(), refusedAs("missing", issuer));
  assert.equal(op.tokenRequests.length, 0);
});

test("an answer to another sign-in is reported as such, not as a missing iss", async () => {
  const op = await provider("https://op.example/", {
    answer: (parameters) => ({ ...without(parameters), state: "other" }),
  });
  await assert.rejects(op.grant(), /unexpected "state"/);
  assert.equal(op.tokenRequests.length, 0);
});

test("an empty error does not stand in for the issuer", async () => {
  const op = await provider("https://op.example/", {
    answer: (parameters) => ({ ...without(parameters), error: "" }),
  });
  await assert.rejects(op.grant(), refusedAs("missing", "https://op.example/"));
});

test("a silent refusal without iss still leads to the interactive attempt", async () => {
  const op = await provider("https://op.example/", {
    answer: (parameters, attempt) =>
      attempt === 1 ? { state: parameters.state, error: "login_required" } : parameters,
  });
  assert.equal((await op.grant({ silentFirst: true })).access_token, "access");
  assert.deepEqual(op.prompts, ["none", null]);
});

test("one authorization server named by the application may leave iss out", async () => {
  const op = await provider("https://as.example/", { answer: without });
  assert.equal((await op.grant({ fixedAuthorizationServer: true })).access_token, "access");

  const announced = await provider("https://as.example/", {
    answer: without,
    metadata: { authorization_response_iss_parameter_supported: true },
  });
  await assert.rejects(
    announced.grant({ fixedAuthorizationServer: true }),
    refusedAs("missing", "https://as.example/"),
  );
  const wrong = await provider("https://as.example/", {
    answer: (parameters) => ({ ...parameters, iss: "https://other.example/" }),
  });
  await assert.rejects(
    wrong.grant({ fixedAuthorizationServer: true }),
    refusedAs("different", "https://as.example/"),
  );
});

test("OAuthCodeSource signs in at its configured server without iss", async () => {
  const op = await provider("https://as.example/", {
    answer: without,
    token: { token_type: "Bearer" },
  });
  const source = new OAuthCodeSource({
    authorizationServer: op.as,
    clientId: "app",
    redirectUri,
    scopes: ["read"],
    codeProvider: op.codeProvider,
    http: op.http,
  });
  assert.deepEqual(await source.authorize(), { token: "access" });
});

test("a server login broker refuses a callback without iss", async () => {
  const issuer = "https://op.example/";
  const tokenRequests = [];
  const broker = await createServerOidcClient({
    issuer,
    clientId: client.client_id,
    redirectUri,
    verifyWebId: false,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST") tokenRequests.push(request.url);
      return Response.json({
        issuer,
        authorization_endpoint: `${issuer}authorize`,
        token_endpoint: `${issuer}token`,
      });
    },
  });
  const { state } = await broker.authorizationUrl();
  const callback = (iss) => {
    const url = new URL(redirectUri);
    url.searchParams.set("code", "code");
    url.searchParams.set("state", state.state);
    if (iss !== undefined) url.searchParams.set("iss", iss);
    return broker.handleCallback({ url: url.href }, state);
  };
  await assert.rejects(callback(), refusedAs("missing", issuer));
  await assert.rejects(callback("https://other.example/"), refusedAs("different", issuer));
  assert.deepEqual(tokenRequests, []);
});

const notBound = (issuer) => (error) => {
  assert.ok(error instanceof UnboundTokenError);
  assert.ok(error instanceof ReactiveAuthenticationError);
  assert.equal(error.name, "UnboundTokenError");
  assert.equal(error.issuer, issuer);
  assert.match(error.message, /another sign-in provider/);
  return true;
};

test.each(["DPoP", "dpop", "DPOP"])("a %s access token is accepted", async (tokenType) => {
  const op = await provider("https://op.example/", { token: { token_type: tokenType } });
  assert.equal((await op.grant()).access_token, "access");
});

test("a Bearer access token is refused when DPoP was asked for", async () => {
  const op = await provider("https://op.example/", { token: { token_type: "Bearer" } });
  await assert.rejects(op.grant(), notBound("https://op.example/"));

  // Only reviewed issuers may mislabel a bound token.
  const bound = await provider("https://op.example/", {
    token: { token_type: "Bearer", access_token: (jkt) => jwt({ cnf: { jkt } }) },
  });
  await assert.rejects(bound.grant(), notBound("https://op.example/"));
});

test("a Bearer access token is accepted when DPoP was not asked for", async () => {
  const op = await provider("https://op.example/", { token: { token_type: "Bearer" } });
  assert.equal((await op.grant({ dpop: undefined })).token_type, "bearer");
});

test.each([
  "https://datapod.igrant.io",
  "https://solidweb.org",
  "https://login.inrupt.com",
])("a token that %s bound to the key is accepted under a Bearer label", async (issuer) => {
  const token = { token_type: "Bearer", access_token: (jkt) => jwt({ cnf: { jkt } }) };
  const op = await provider(issuer, { token });
  assert.ok((await op.grant()).access_token);
  await assert.rejects(op.grant({ serverQuirks: false }), notBound(issuer));
});

test.each([
  ["an opaque token", () => "opaque"],
  ["a token without a binding", () => jwt({ sub: "alice" })],
  ["a token bound to another key", () => jwt({ cnf: { jkt: "other" } })],
  ["a token with an empty binding", () => jwt({ cnf: {} })],
  ["a token whose payload is not an object", () => jwt(null)],
  ["a token whose payload is not JSON", () => "a.b!.c"],
])("a reviewed issuer's Bearer label does not excuse %s", async (_, accessToken) => {
  const op = await provider("https://solidweb.org", {
    token: { token_type: "Bearer", access_token: accessToken },
  });
  await assert.rejects(op.grant(), notBound("https://solidweb.org"));
});

test("a refresh that answers with a Bearer token ends without using it", async () => {
  const token = { refresh_token: "refresh-1", expires_in: 300 };
  const op = await provider("https://op.example/", { token });
  const session = new OidcSession(
    redirectUri,
    op.codeProvider,
    { getClient: async () => client },
    { scopes: ["webid"], silentFirst: false, http: op.http },
  );
  const get = (usable) => session.get(op.as, "", new AbortController().signal, usable, false);
  const first = await session.get(op.as, "", new AbortController().signal, () => true);
  assert.equal(first.tokenResult.token_type, "dpop");

  token.token_type = "Bearer";
  await assert.rejects(
    get((_, justIssued) => justIssued),
    notBound("https://op.example/"),
  );
  assert.equal(op.tokenRequests.at(-1).get("grant_type"), "refresh_token");
  assert.equal(await get(() => true), undefined);
});

test.each([
  ["DPoP", true],
  ["Bearer", false],
])("a client credentials grant answered with %s is usable: %s", async (tokenType, usable) => {
  const op = await provider("https://op.example/", { token: { token_type: tokenType } });
  const credentials = new ClientCredentialsTokenProvider(
    { getAuthorizationServer: async () => op.as },
    "bot",
    "secret",
    { http: op.http, fence: new SessionFence(crypto.randomUUID(), { broadcast: false }) },
  );
  const upgraded = credentials.upgrade(
    new Request("https://pod.example/data"),
    challengeContext(new Response(null, { status: 401 })),
  );
  if (usable) assert.equal((await upgraded).headers.get("authorization"), "DPoP access");
  else await assert.rejects(upgraded, notBound("https://op.example/"));
});
