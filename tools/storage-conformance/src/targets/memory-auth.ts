// AUTHORED-BY Claude Fable 5.2
import { createPodAuth } from "@jeswr/pod-auth";
import { createMemoryStore, createMockLwsAs, createMockOp } from "@jeswr/pod-auth/testing";
import type { AuthFixture, AuthProfile } from "../types.js";

const FOREIGN = "https://foreign.example/";

/**
 * SC-AUTH for the reference target (ADR-009 D4: mock OP for Solid, an authorization server for
 * LWS). pod-auth's own mocks verify PKCE, DPoP binding, replay and token exchange; nothing here
 * re-implements the protocol. A Solid read that passes the mock's credential check is then served
 * by the memory storage, so a successful retry returns the real resource, not a canned body.
 */
export function memoryAuthFixture(
  protocol: "solid" | "lws",
  root: string,
  storageFetch: typeof fetch,
  protectedUrl: string,
): AuthFixture {
  const op = createMockOp({
    refreshTokens: true,
    revocation: true,
    ...(protocol === "solid" ? { storages: [root], protectedUrls: [root] } : {}),
  });
  const as =
    protocol === "lws"
      ? createMockLwsAs({
          challenge: "resource_metadata",
          subject: {
            issuer: op.issuer,
            subject: op.subject,
            clientId: op.clientId,
            publicKey: op.publicKey,
            tokenType: "id_token",
          },
        })
      : undefined;
  const credentialed = new Map<string, number>();
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (request.headers.has("authorization") || request.headers.has("dpop"))
      credentialed.set(url.origin, (credentialed.get(url.origin) ?? 0) + 1);
    // A foreign host that challenges exactly like the pod: credentials must still never follow.
    if (url.origin === new URL(FOREIGN).origin)
      return new Response(null, {
        status: 401,
        headers: { "www-authenticate": 'DPoP algs="ES256"' },
      });
    if (as && url.origin === new URL(as.issuer).origin) return as.fetch(request);
    if (protocol === "solid" && request.url.startsWith(root)) {
      const checked = await op.fetch(request.clone());
      if (!checked.ok) return checked;
      await checked.body?.cancel();
      return storageFetch(request.url, { method: request.method });
    }
    return op.fetch(request);
  };
  const target = as ? `${as.root}private` : protectedUrl;
  return {
    protectedUrl: target,
    foreignUrl: `${FOREIGN}private`,
    expected: { webId: op.webId as string, protocol: as ? "lws" : "solid-oidc" },
    // pod-auth's mock OP issues no ID token on refresh, so the LWS exchange re-authorizes once.
    reauthorizesAfterRestore: as !== undefined,
    install() {
      // pod-auth captures the pristine global transport when an instance is created.
      const previous = globalThis.fetch;
      globalThis.fetch = transport;
      return () => {
        globalThis.fetch = previous;
      };
    },
    anonymous: transport,
    credentialed: (origin) => credentialed.get(origin) ?? 0,
    profile(): AuthProfile {
      const storage = { sessions: createMemoryStore(), caches: createMemoryStore() };
      let interactions = 0;
      return {
        interactions: () => interactions,
        open: () =>
          createPodAuth({
            clientId: op.clientId,
            redirectUri: op.redirectUri,
            storage,
            boundary: { roots: [as ? as.root : root], automatic: false },
            ...(as ? { lws: { subject: "oidc-id-token" as const } } : {}),
            ui: {
              getWebId: async () => op.webId as string,
              getCode: async (url, signal) => {
                interactions++;
                return op.getCode(url, signal);
              },
            },
          }),
      };
    },
  };
}
