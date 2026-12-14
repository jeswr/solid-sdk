// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import type { PodAuth } from "@jeswr/pod-auth";

// Small structural subset of Playwright. The hosts own their runner and browser.
// Only status and header classifications reach assertions, never credentials.
export interface BrowserResponse {
  request(): { method(): string; url(): string; allHeaders(): Promise<Record<string, string>> };
  status(): number;
  headerValue(name: string): Promise<string | null>;
}

export function observeTraffic(issuer: string, resource: string) {
  const origin = new URL(issuer).origin;
  const anonymous = { status: 401, challenged: true, authorization: "none", proof: false };
  const retry = { status: 200, challenged: false, authorization: "DPoP", proof: true };
  const reads: Promise<typeof anonymous>[] = [];
  const grants: string[] = [];
  let registrations = 0;
  const drain = () => Promise.all(reads.splice(0));
  return {
    request(request: { url(): string; method(): string; postData(): string | null }) {
      const url = new URL(request.url());
      if (url.origin !== origin || request.method() !== "POST") return;
      if (url.pathname === "/.oidc/reg") registrations++;
      if (url.pathname === "/.oidc/token") {
        const grant = new URLSearchParams(request.postData() ?? "").get("grant_type");
        grants.push(grant === "authorization_code" || grant === "refresh_token" ? grant : "other");
      }
    },
    response(response: BrowserResponse) {
      const request = response.request();
      if (request.url() !== resource || request.method() !== "GET") return;
      // Queue before awaiting headers to preserve the wire order.
      reads.push(
        Promise.all([request.allHeaders(), response.headerValue("www-authenticate")]).then(
          ([{ authorization, dpop }, challenge]) => ({
            status: response.status(),
            challenged: !!challenge,
            authorization: !authorization
              ? "none"
              : /^DPoP .+/.test(authorization)
                ? "DPoP"
                : "other",
            proof: !!dpop,
          }),
        ),
      );
    },
    // A normal CSS read has no nonce challenge. Each document load gets exactly
    // one anonymous challenge then one authenticated retry, regardless of row count.
    async expectRead() {
      assert.deepEqual(await drain(), [anonymous, retry]);
    },
    async expectDenied() {
      assert.deepEqual(await drain(), [anonymous]);
    },
    async expectIdle() {
      assert.deepEqual(await drain(), []);
    },
    expectGrants(expected: string[], expectedRegistrations: number) {
      assert.equal(registrations, expectedRegistrations);
      assert.deepEqual(grants, expected);
    },
  };
}

// Executed via page.evaluate in the Vite development hosts only. Import the
// actual page-lifetime getter, without exporting a test hook in the shipped app.
export async function sessionState() {
  const module = "/src/auth/pod-auth.ts";
  const core: PodAuth = await (await import(module)).getPodAuth();
  return {
    webId: (await core.identity())?.webId ?? null,
    remembered: (await core.remembered()).map((identity) => identity.webId),
  };
}

export async function signedOutRead(url: string) {
  const module = "/src/auth/pod-auth.ts";
  const core: PodAuth = await (await import(module)).getPodAuth();
  return (await core.nonInteractiveFetch(url, { cache: "no-store" })).status;
}

export async function ambientRead(url: string) {
  return (await fetch(url, { cache: "no-store" })).status;
}
