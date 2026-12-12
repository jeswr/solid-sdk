// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it } from "vitest";
import { observeTraffic } from "./traffic.js";

const issuer = "http://localhost:3000/";
const resource = `${issuer}alice/private.ttl`;
const challenge = { status: 401, challenge: true };
const success = { status: 200, authorization: "DPoP test", dpop: "proof" };

function watch(
  steps: { status: number; challenge?: boolean; authorization?: string; dpop?: string }[],
) {
  const traffic = observeTraffic(issuer, resource);
  for (const step of steps) {
    const request = {
      url: () => resource,
      method: () => "GET",
      allHeaders: async () => ({ authorization: step.authorization ?? "", dpop: step.dpop ?? "" }),
    };
    traffic.response({
      request: () => request,
      status: () => step.status,
      headerValue: async (name) =>
        name === "www-authenticate" && step.challenge ? 'Bearer scope="openid webid"' : null,
    });
  }
  return traffic;
}

describe("standalone private document reads", () => {
  it("consumes each challenge and its authenticated retry exactly once", async () => {
    const traffic = watch([challenge, success]);
    await traffic.expectRead();
    await traffic.expectIdle();
    await expect(traffic.expectRead()).rejects.toThrow();
    await watch([challenge]).expectDenied();
  });

  it.each([
    { steps: [], reason: "no request" },
    { steps: [success], reason: "preemptive credentials" },
    { steps: [challenge, challenge, success], reason: "repeated challenge" },
    { steps: [{ status: 401 }, success], reason: "missing WWW-Authenticate" },
    { steps: [challenge, { ...success, dpop: "" }], reason: "missing proof" },
    { steps: [challenge, { ...success, authorization: "Bearer test" }], reason: "wrong scheme" },
    { steps: [challenge, success, success], reason: "extra retry" },
    { steps: [challenge, { ...success, status: 401 }], reason: "failed retry" },
  ])("rejects $reason", async ({ steps }) => {
    await expect(watch(steps).expectRead()).rejects.toThrow();
  });

  it("rejects a signed-out read or even a denied probe carrying credentials", async () => {
    await expect(watch([challenge]).expectIdle()).rejects.toThrow();
    await expect(watch([success]).expectDenied()).rejects.toThrow();
    await expect(watch([{ ...challenge, dpop: "proof" }]).expectDenied()).rejects.toThrow();
    await expect(
      watch([{ ...challenge, authorization: "Bearer test" }]).expectDenied(),
    ).rejects.toThrow();
  });
});

it("observes dynamic registration and refresh separately from the initial exchange", () => {
  const traffic = observeTraffic(issuer, resource);
  const post = (path: string, grant = "") =>
    traffic.request({
      method: () => "POST",
      url: () => new URL(path, issuer).href,
      postData: () => `grant_type=${grant}`,
    });
  post("/.oidc/reg");
  post("/.oidc/token", "authorization_code");
  traffic.expectGrants(["authorization_code"], 1);
  expect(() => traffic.expectGrants(["authorization_code"], 0)).toThrow();
  post("/.oidc/token", "refresh_token");
  traffic.expectGrants(["authorization_code", "refresh_token"], 1);
  post("/.oidc/token", "refresh_token");
  expect(() => traffic.expectGrants(["authorization_code", "refresh_token"], 1)).toThrow();
});
