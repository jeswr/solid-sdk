// AUTHORED-BY Claude Fable 5
/**
 * The authenticated-caller pod-route boundary, ported from the reviewed
 * reference implementation's route-security suite against
 * `createPodRouteGuard`. Route-level tests against REAL fixtures: real DPoP-bound Solid-OIDC tokens
 * from loopback dev issuers, real in-memory sparq pods, real profile reads —
 * no mocked verification and no mocked binding decision anywhere.
 *
 * The acceptance criteria, verbatim:
 *   - anonymous ⇒ 401 BEFORE param validation;
 *   - caller-supplied pod/webid parameters ⇒ 400;
 *   - binding failure ⇒ 403 (cross-pod substitution: no pod acknowledgment);
 *   - unconfigured service/issuer ⇒ 503;
 *   - zero-or-multiple allowlisted `pim:storage` claims ⇒ 403 (NEVER pick-first).
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  type AuthenticatedPodCaller,
  createPodRouteGuard,
  PodAccessError,
  type PodGuardConfig,
  type PodRouteGuard,
  resolveAuthorizedPod,
} from "../src/index.js";
import { assertAllowedPodBase } from "../src/pod.js";
import { type DevOidcIssuer, startDevOidcIssuer } from "./dev-issuer.js";
import { type SolidTestServer, startSolidServer } from "./harness.js";
import { seedPod, storageRootFetch } from "./seed.js";

const APP_ORIGIN = "http://127.0.0.1";
const PIM_STORAGE = "http://www.w3.org/ns/pim/space#storage";

/** The pod-side owner acknowledgment: `<webid> pim:storage <pod>` (L2.3). */
function ackCard(webid: string, podBase: string): string {
  return `<${webid}> <${PIM_STORAGE}> <${podBase}> .\n`;
}

function apiUrl(path: string): string {
  return `${APP_ORIGIN}/api${path}`;
}

/** An authenticated Request: fresh single-use DPoP proof per call. */
async function authedRequest(
  issuer: DevOidcIssuer,
  method: string,
  path: string,
  options: { query?: string; body?: string } = {},
): Promise<Request> {
  // RFC 9449: `htu` binds scheme/authority/path only — never the query.
  const headers: Record<string, string> = await issuer.authHeaders(method, apiUrl(path));
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`${apiUrl(path)}${options.query ?? ""}`, {
    method,
    headers,
    ...(options.body !== undefined ? { body: options.body } : {}),
  });
}

/** The guarded app handler: echoes exactly what the pipeline derived. */
async function echoHandler(
  caller: AuthenticatedPodCaller,
  body: Record<string, unknown>,
): Promise<Response> {
  return Response.json({ webid: caller.webid, podBase: caller.podBase, body });
}

let pods: SolidTestServer;
let podBase = "";
let borrower: DevOidcIssuer; // profile claims the borrower pod; pod acknowledges back
let attacker: DevOidcIssuer; // profile claims the borrower pod; pod does NOT acknowledge
let unbound: DevOidcIssuer; // profile claims no storage at all
let config: PodGuardConfig;
let guard: PodRouteGuard;

function configWith(extra: {
  issuers?: readonly string[];
  origins?: readonly string[];
}): PodGuardConfig {
  return {
    ...config,
    trustedOidcIssuers: [...config.trustedOidcIssuers, ...(extra.issuers ?? [])],
    allowedPodOrigins: [...config.allowedPodOrigins, ...(extra.origins ?? [])],
  };
}

beforeAll(async () => {
  pods = await startSolidServer({});
  podBase = `${pods.baseUrl}/`;
  borrower = await startDevOidcIssuer({ storage: podBase });
  attacker = await startDevOidcIssuer({ storage: podBase });
  unbound = await startDevOidcIssuer();

  // The pod-side acknowledgment card (L2.3) names the borrower.
  await seedPod(pods.baseUrl, [{ path: "/profile/card", body: ackCard(borrower.webid, podBase) }]);

  config = {
    trustedOidcIssuers: [borrower.issuer, attacker.issuer, unbound.issuer],
    allowedPodOrigins: [pods.baseUrl],
    allowInsecureLoopback: true,
    trustForwardedHeaders: false,
  };
  guard = createPodRouteGuard({ ownerSeams: { podFetch: storageRootFetch }, config });
}, 120_000);

afterAll(async () => {
  await pods?.stop();
  await borrower?.stop();
  await attacker?.stop();
  await unbound?.stop();
});

describe("anonymous callers (L1)", () => {
  test.each([
    ["GET", () => guard.handle(new Request(apiUrl("/pod")), echoHandler)],
    ["POST", () => guard.handle(new Request(apiUrl("/pod"), { method: "POST" }), echoHandler)],
  ])("an anonymous %s is rejected with 401 + WWW-Authenticate", async (_method, run) => {
    const response = await run();
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).not.toBeNull();
  });

  test("an unconfigured issuer allowlist fails the rail closed (503)", async () => {
    const unconfigured = createPodRouteGuard({
      ownerSeams: { podFetch: storageRootFetch },
      config: { ...config, trustedOidcIssuers: [] },
    });
    const response = await unconfigured.handle(new Request(apiUrl("/pod")), echoHandler);
    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("not_configured");
  });
});

describe("the fail-closed order is fixed: authenticate BEFORE param validation", () => {
  test("an ANONYMOUS caller with override params is still 401 (identity before validation)", async () => {
    const response = await guard.handle(
      new Request(`${apiUrl("/pod")}?pod=${encodeURIComponent(podBase)}`),
      echoHandler,
    );
    expect(response.status).toBe(401);
  });

  test("an ANONYMOUS caller with a malformed body is still 401", async () => {
    const response = await guard.handle(
      new Request(apiUrl("/pod"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
      echoHandler,
    );
    expect(response.status).toBe(401);
  });
});

describe("param overrides are rejected loudly (L2.4)", () => {
  test("a query pod= is rejected 400 even for an authenticated caller", async () => {
    const request = await authedRequest(borrower, "GET", "/pod", {
      query: `?pod=${encodeURIComponent(podBase)}`,
    });
    const response = await guard.handle(request, echoHandler);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("param_rejected");
  });

  test("a query webid= is rejected 400", async () => {
    const request = await authedRequest(borrower, "GET", "/pod", {
      query: `?webid=${encodeURIComponent(borrower.webid)}`,
    });
    const response = await guard.handle(request, echoHandler);
    expect(response.status).toBe(400);
  });

  test("a body pod/webid is rejected 400", async () => {
    const request = await authedRequest(borrower, "POST", "/pod", {
      body: JSON.stringify({ pod: podBase, webid: borrower.webid }),
    });
    const response = await guard.handle(request, echoHandler);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("param_rejected");
  });

  test("query overrides are rejected BEFORE the body is validated", async () => {
    const request = await authedRequest(borrower, "POST", "/pod", {
      query: `?pod=${encodeURIComponent(podBase)}`,
      body: "{not json",
    });
    const response = await guard.handle(request, echoHandler);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; detail: string };
    expect(body.error).toBe("param_rejected");
    expect(body.detail).toContain("query");
  });

  test.each([
    ["not JSON", "{not json", "body must be JSON"],
    ["a JSON array", "[1,2]", "body must be a JSON object"],
  ])("a malformed body (%s) is 400 BEFORE any pod IO (binding never runs)", async (_label, raw, detail) => {
    let profileFetches = 0;
    const counting = createPodRouteGuard({
      config,
      ownerSeams: {
        podFetch: storageRootFetch,
        profileFetch: (input, init) => {
          profileFetches += 1;
          return fetch(input, { ...init, redirect: "error" });
        },
      },
    });
    const request = await authedRequest(borrower, "POST", "/pod", { body: raw });
    const response = await counting.handle(request, echoHandler);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; detail: string };
    expect(body.error).toBe("malformed_request");
    expect(body.detail).toBe(detail);
    expect(profileFetches).toBe(0);
  });

  test.each([
    ["nested in an object", { options: { pod: "https://victim.example/" } }],
    ["nested in an array", { list: [{ webid: "https://victim.example/profile#me" }] }],
    ["deeply nested", { a: { b: [{ c: { pod: "https://victim.example/" } }] } }],
  ])("a body override %s is rejected 400 (recursive scan)", async (_label, payload) => {
    const request = await authedRequest(borrower, "POST", "/pod", {
      body: JSON.stringify(payload),
    });
    const response = await guard.handle(request, echoHandler);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string };
    expect(body.error).toBe("param_rejected");
  });

  test("a pathologically nested body (30k deep, under the size cap) is rejected 400 — no crash", async () => {
    // The 64 KiB size cap bounds representable nesting at ~32k levels, so
    // 30k-deep is the pathological case the cap still admits — the ITERATIVE
    // override scan must reject it on its depth budget in a controlled 400,
    // never blow the call stack into a 500.
    const depth = 30_000;
    const raw = `{"a":${"[".repeat(depth)}${"]".repeat(depth)}}`;
    expect(raw.length).toBeLessThan(64 * 1024);
    const request = await authedRequest(borrower, "POST", "/pod", { body: raw });
    const response = await guard.handle(request, echoHandler);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; detail: string };
    expect(body.error).toBe("param_rejected");
    expect(body.detail).toContain("nesting/node budget");
  });
});

describe("body DoS containment (size cap enforced while the stream is consumed)", () => {
  test("an oversized body is rejected 413 BEFORE any pod IO", async () => {
    let profileFetches = 0;
    const counting = createPodRouteGuard({
      config,
      ownerSeams: {
        podFetch: storageRootFetch,
        profileFetch: (input, init) => {
          profileFetches += 1;
          return fetch(input, { ...init, redirect: "error" });
        },
      },
    });
    const request = await authedRequest(borrower, "POST", "/pod", {
      body: JSON.stringify({ pad: "a".repeat(70_000) }),
    });
    const response = await counting.handle(request, echoHandler);
    expect(response.status).toBe(413);
    expect(((await response.json()) as { error: string }).error).toBe("body_too_large");
    expect(profileFetches).toBe(0);
  });

  test("an oversized CHUNKED body (no content-length) is rejected 413 while streaming", async () => {
    // The Content-Length precheck cannot be the only control: a chunked body
    // omits the header, so the cap must trip while the stream is consumed.
    const headers: Record<string, string> = await borrower.authHeaders("POST", apiUrl("/pod"));
    headers["content-type"] = "application/json";
    const chunk = new Uint8Array(16 * 1024).fill(0x61);
    let pushed = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pushed >= 8) {
          controller.close();
          return;
        }
        pushed += 1;
        controller.enqueue(chunk);
      },
    });
    const request = new Request(apiUrl("/pod"), {
      method: "POST",
      headers,
      body: stream,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    expect(request.headers.get("content-length")).toBeNull();
    const response = await guard.handle(request, echoHandler);
    expect(response.status).toBe(413);
    expect(((await response.json()) as { error: string }).error).toBe("body_too_large");
  });

  test("a source whose cancel NEVER SETTLES still gets a prompt 413 (no hang)", async () => {
    // The reject path must not await the stream's cancellation algorithm — a
    // malicious source can make cancel() pend forever, and that must never
    // hold the 413 hostage past the read deadline.
    const headers: Record<string, string> = await borrower.authHeaders("POST", apiUrl("/pod"));
    headers["content-type"] = "application/json";
    const chunk = new Uint8Array(16 * 1024).fill(0x61);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel() {
        return new Promise<void>(() => {}); // cancellation never settles
      },
    });
    const request = new Request(apiUrl("/pod"), {
      method: "POST",
      headers,
      body: stream,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
    const started = Date.now();
    const response = await guard.handle(request, echoHandler);
    expect(response.status).toBe(413);
    expect(((await response.json()) as { error: string }).error).toBe("body_too_large");
    // Prompt: well inside the 10 s read deadline, not gated on cancel settling.
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe("pod base URLs never carry a query or fragment (profile-card confusion)", () => {
  const allowConfig: PodGuardConfig = {
    trustedOidcIssuers: [],
    allowedPodOrigins: ["https://pods.example"],
  };

  function rejectionOf(pod: string): PodAccessError {
    try {
      assertAllowedPodBase(pod, allowConfig);
    } catch (error) {
      return error as PodAccessError;
    }
    throw new Error(`expected ${pod} to be rejected`);
  }

  test.each([
    ["a query", "https://pods.example/alex?x=1"],
    ["a bare query separator", "https://pods.example/alex?"],
    ["a fragment", "https://pods.example/alex#x"],
    ["a bare fragment separator", "https://pods.example/alex#"],
    ["a fragment mimicking the card path", "https://pods.example/alex#y/profile/card"],
  ])("a pod base carrying %s is rejected 400", (_label, pod) => {
    const rejection = rejectionOf(pod);
    expect(rejection).toBeInstanceOf(PodAccessError);
    expect(rejection.status).toBe(400);
    expect(rejection.message).toBe("pod URL must not carry a query or fragment");
  });

  test("a validated base composes the profile-card IRI as exactly <base>profile/card", () => {
    const base = assertAllowedPodBase("https://pods.example/alex", allowConfig);
    expect(base).toBe("https://pods.example/alex/");
    expect(`${base}profile/card`).toBe("https://pods.example/alex/profile/card");
  });

  test("a forward claim with a fragment on an ALLOWLISTED origin can never bind (403)", async () => {
    // Without the query/fragment rejection this claim would validate (same
    // origin), and the composed `<base>profile/card` would dereference — with
    // the fragment stripped on the wire — to a resource that is NOT the
    // owner-only-writable profile card. It must never become a candidate.
    const confused = await startDevOidcIssuer({ storage: `${podBase}#attack` });
    try {
      const scoped = createPodRouteGuard({
        ownerSeams: { podFetch: storageRootFetch },
        config: configWith({ issuers: [confused.issuer] }),
      });
      const response = await scoped.handle(
        await authedRequest(confused, "GET", "/pod"),
        echoHandler,
      );
      expect(response.status).toBe(403);
      const body = (await response.json()) as { detail: string };
      expect(body.detail).toContain(
        "no pim:storage claimed by the caller's WebID is in the pod allowlist",
      );
    } finally {
      await confused.stop();
    }
  });
});

describe("cross-pod substitution is rejected (L2)", () => {
  test("a WebID whose profile claims SOMEONE ELSE'S pod is refused 403 (no pod acknowledgment)", async () => {
    // The attacker's own profile claims the borrower's pod (the forward claim
    // is attacker-authored), and the pod origin IS allowlisted — only the
    // pod-side acknowledgment stops this.
    const response = await guard.handle(await authedRequest(attacker, "GET", "/pod"), echoHandler);
    expect(response.status).toBe(403);
    const body = (await response.json()) as { detail: string };
    expect(body.detail).toContain("does not acknowledge");
  });

  test("a WebID claiming no pim:storage at all is refused 403", async () => {
    const response = await guard.handle(await authedRequest(unbound, "GET", "/pod"), echoHandler);
    expect(response.status).toBe(403);
    const body = (await response.json()) as { detail: string };
    expect(body.detail).toContain("no pim:storage");
  });

  test("a claimed pod whose profile card is missing is refused 403", async () => {
    const bare = await pods.provisionAccount();
    const bareBase = `${bare.baseUrl}/`;
    const bareIssuer = await startDevOidcIssuer({ storage: bareBase });
    try {
      const scoped = createPodRouteGuard({
        ownerSeams: { podFetch: storageRootFetch },
        config: configWith({ issuers: [bareIssuer.issuer], origins: [bare.baseUrl] }),
      });
      const response = await scoped.handle(
        await authedRequest(bareIssuer, "GET", "/pod"),
        echoHandler,
      );
      expect(response.status).toBe(403);
      const body = (await response.json()) as { detail: string };
      expect(body.detail).toContain("no profile card");
    } finally {
      await bareIssuer.stop();
    }
  }, 60_000);

  test("ZERO allowlisted claims: a claimed pod outside the allowlist is refused 403", async () => {
    const outside = await startDevOidcIssuer({ storage: "https://evil.example/" });
    try {
      const scoped = createPodRouteGuard({
        ownerSeams: { podFetch: storageRootFetch },
        config: configWith({ issuers: [outside.issuer] }),
      });
      const response = await scoped.handle(
        await authedRequest(outside, "GET", "/pod"),
        echoHandler,
      );
      expect(response.status).toBe(403);
      const body = (await response.json()) as { detail: string };
      expect(body.detail).toContain(
        "no pim:storage claimed by the caller's WebID is in the pod allowlist",
      );
    } finally {
      await outside.stop();
    }
  });

  test("MULTIPLE allowlisted claims are refused 403 — NEVER pick-first", async () => {
    // Two live, allowlisted pods; the caller's profile claims BOTH. There is no
    // safe way to guess, so the binding fails closed even though either pod on
    // its own would have been a plausible candidate.
    const second = await pods.provisionAccount();
    const secondBase = `${second.baseUrl}/`;
    const greedy = await startDevOidcIssuer({ storage: [podBase, secondBase] });
    try {
      const scoped = createPodRouteGuard({
        ownerSeams: { podFetch: storageRootFetch },
        config: configWith({ issuers: [greedy.issuer], origins: [second.baseUrl] }),
      });
      const response = await scoped.handle(await authedRequest(greedy, "GET", "/pod"), echoHandler);
      expect(response.status).toBe(403);
      const body = (await response.json()) as { detail: string };
      expect(body.detail).toContain("refusing to guess");
    } finally {
      await greedy.stop();
    }
  }, 60_000);

  test("an unconfigured pod allowlist fails the rail closed (503) even for a verified caller", async () => {
    const scoped = createPodRouteGuard({
      ownerSeams: { podFetch: storageRootFetch },
      config: { ...config, allowedPodOrigins: [] },
    });
    const response = await scoped.handle(await authedRequest(borrower, "GET", "/pod"), echoHandler);
    expect(response.status).toBe(503);
    const body = (await response.json()) as { detail: string };
    expect(body.detail).toContain("allowedPodOrigins");
  });
});

describe("the authenticated happy path derives everything from the token", () => {
  test("GET: 200, webid = token WebID, podBase = the acknowledged pod, empty body passthrough", async () => {
    const response = await guard.handle(await authedRequest(borrower, "GET", "/pod"), echoHandler);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      webid: string;
      podBase: string;
      body: Record<string, unknown>;
    };
    expect(body.webid).toBe(borrower.webid);
    expect(body.podBase).toBe(podBase);
    expect(body.body).toEqual({});
  }, 60_000);

  test("POST: the validated JSON body reaches the handler", async () => {
    const response = await guard.handle(
      await authedRequest(borrower, "POST", "/pod", { body: JSON.stringify({ note: "hi" }) }),
      echoHandler,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { body: Record<string, unknown> };
    expect(body.body).toEqual({ note: "hi" });
  }, 60_000);

  test("a handler PodAccessError is lowered to its status; details never leak on 500", async () => {
    const conflicted = await guard.handle(
      await authedRequest(borrower, "GET", "/pod"),
      async () => {
        throw new PodAccessError(409, "document changed underneath");
      },
    );
    expect(conflicted.status).toBe(409);
    expect(((await conflicted.json()) as { error: string }).error).toBe("pod_access");

    const crashed = await guard.handle(await authedRequest(borrower, "GET", "/pod"), async () => {
      throw new Error("secret internal detail");
    });
    expect(crashed.status).toBe(500);
    const crashBody = (await crashed.json()) as { error: string; detail?: string };
    expect(crashBody.error).toBe("internal_error");
    expect(JSON.stringify(crashBody)).not.toContain("secret internal detail");
  }, 60_000);
});

describe("the address a proof is checked against (L1)", () => {
  const PublicOrigin = "http://localhost:4321";

  /** A request as a server behind a proxy sees it, with a proof made for `htu`. */
  async function proxied(htu: string, headers: Record<string, string> = {}): Promise<Request> {
    return new Request(apiUrl("/pod"), {
      headers: { ...(await borrower.authHeaders("GET", htu)), ...headers },
    });
  }
  const guardWith = (extra: Partial<PodGuardConfig>) =>
    createPodRouteGuard({
      ownerSeams: { podFetch: storageRootFetch },
      config: { ...config, ...extra },
      // As in Next.js, the handler's request has lost the app's base path.
      publicRequestUrl: (request) => request.url.replace("/api/", "/shop/api/"),
    });

  test("a proof for the configured origin passes whatever the forwarded headers say", async () => {
    const configured = guardWith({ publicOrigin: PublicOrigin, trustForwardedHeaders: true });
    for (const host of [
      undefined,
      "localhost:4321",
      "other.example",
      "other.example, localhost:4321",
    ]) {
      const request = await proxied(
        `${PublicOrigin}/shop/api/pod`,
        host === undefined ? {} : { "x-forwarded-host": host, "x-forwarded-proto": "https" },
      );
      const response = await configured.handle(request, echoHandler);
      expect(response.status).toBe(200);
      expect(((await response.json()) as { webid: string }).webid).toBe(borrower.webid);
    }
  });

  test("a proof for another origin is 401, with one forwarded host or several", async () => {
    const configured = guardWith({ publicOrigin: PublicOrigin, trustForwardedHeaders: true });
    for (const host of ["other.example", "other.example, localhost:4321"]) {
      const request = await proxied("https://other.example/shop/api/pod", {
        "x-forwarded-host": host,
        "x-forwarded-proto": "https",
      });
      expect((await configured.handle(request, echoHandler)).status).toBe(401);
    }
  });

  test("without a configured origin, one forwarded host is used and several are 401", async () => {
    const trusting = guardWith({ trustForwardedHeaders: true });
    const send = async (host: string) =>
      trusting.handle(
        await proxied("https://app.example/shop/api/pod", {
          "x-forwarded-host": host,
          "x-forwarded-proto": "https",
        }),
        echoHandler,
      );
    expect((await send("app.example")).status).toBe(200);
    expect((await send("app.example, proxy.example")).status).toBe(401);
  });
});

describe("resolveAuthorizedPod over real pod HTTP (L2)", () => {
  test("pod-rooted WebIDs: the owner-controlled card serves forward claim AND acknowledgment", async () => {
    const account = await pods.provisionAccount();
    const base = `${account.baseUrl}/`;
    const webid = `${base}profile/card#me`;
    await seedPod(account.baseUrl, [{ path: "/profile/card", body: ackCard(webid, base) }]);
    const scoped = configWith({ origins: [account.baseUrl] });
    await expect(resolveAuthorizedPod(webid, scoped, { podFetch: storageRootFetch })).resolves.toBe(
      base,
    );
  }, 60_000);

  test("an unreachable WebID profile document is 502 (never an open pass)", async () => {
    await expect(
      resolveAuthorizedPod("http://127.0.0.1:1/profile/card#me", config),
    ).rejects.toMatchObject({ status: 502 });
  });
});
