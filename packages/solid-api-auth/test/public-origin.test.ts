// AUTHORED-BY Claude Opus 5.6
// @vitest-environment node
// Which address a proof's `htu` and the request's Origin are compared with, for an app behind a proxy.
import { describe, expect, it } from "vitest";
import {
  ApiAuthError,
  assertSameOrigin,
  type DpopApiVerifierOptions,
  optionsFromEnv,
  reconstructRequestUrl,
  verifyRequest,
} from "../src/index.js";
import { createHarness, OWNER } from "./harness.js";

/** What a self-hosted server sees as its own address behind a proxy. */
const INTERNAL = "http://localhost:3000/shop/api/pod/example";
const PUBLIC_ORIGIN = "https://app.example";
const PUBLIC = `${PUBLIC_ORIGIN}/shop/api/pod/example`;
const ELSEWHERE = "https://other.example/shop/api/pod/example";

async function send(
  options: Partial<DpopApiVerifierOptions>,
  htu: string,
  headers: Record<string, string> = {},
  sameOrigin = false,
) {
  const harness = await createHarness();
  const token = await harness.mintAccessToken();
  const dpop = await harness.mintProof({ accessToken: token, htu, htm: "POST" });
  return verifyRequest(
    { authorization: `DPoP ${token}`, dpop, ...headers },
    "POST",
    `${INTERNAL}?page=1`,
    { verifier: harness.makeVerifier(options), assertSameOrigin: sameOrigin },
  );
}

const forwarded = (host: string, proto = "https") => ({
  "x-forwarded-host": host,
  "x-forwarded-proto": proto,
});

describe("a configured public origin", () => {
  it.each([
    ["no forwarded headers", {}],
    ["the public host forwarded", forwarded("app.example")],
    ["another host forwarded", forwarded("other.example", "http")],
    ["several hosts forwarded", forwarded("other.example, app.example")],
    ["another Host", { host: "other.example" }],
  ])("accepts a proof for that origin with %s", async (_name, headers) => {
    for (const trustForwardedHeaders of [false, true]) {
      const options = { publicOrigin: PUBLIC_ORIGIN, trustForwardedHeaders };
      await expect(send(options, PUBLIC, headers)).resolves.toMatchObject({ webId: OWNER });
    }
  });

  it.each([
    ["another origin", ELSEWHERE, forwarded("other.example")],
    ["another origin, first of several hosts", ELSEWHERE, forwarded("other.example, app.example")],
    ["the internal address", INTERNAL, {}],
    ["another path", `${PUBLIC_ORIGIN}/shop/api/pod/other`, {}],
    ["the http address", PUBLIC.replace("https:", "http:"), forwarded("app.example", "http")],
  ])("refuses a proof for %s", async (_name, htu, headers) => {
    const options = { publicOrigin: PUBLIC_ORIGIN, trustForwardedHeaders: true };
    await expect(send(options, htu, headers)).rejects.toMatchObject({
      statusCode: 401,
      message: "DPoP proof htu mismatch.",
    });
  });

  it("is what the same-origin check compares with", async () => {
    const options = { publicOrigin: PUBLIC_ORIGIN, trustForwardedHeaders: true };
    await expect(
      send(options, PUBLIC, { ...forwarded("other.example"), origin: PUBLIC_ORIGIN }, true),
    ).resolves.toMatchObject({ webId: OWNER });
    await expect(
      send(
        options,
        PUBLIC,
        { ...forwarded("other.example"), origin: "https://other.example" },
        true,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("keeps a port, and ignores a trailing slash and letter case", async () => {
    await expect(
      send(
        { publicOrigin: "https://APP.example:8443/" },
        PUBLIC.replace(".example/", ".example:8443/"),
      ),
    ).resolves.toMatchObject({ webId: OWNER });
  });

  it.each([
    "",
    "app.example",
    "not a url",
    "http://app.example",
    "https://app.example/shop",
    "https://app.example/?a=1",
    "https://app.example/#a",
    "https://user:pass@app.example",
    "ftp://app.example",
    "https://a.example, https://b.example",
  ])("must be a plain https origin: %j is refused at construction", async (publicOrigin) => {
    const harness = await createHarness();
    expect(() => harness.makeVerifier({ publicOrigin })).toThrow(/publicOrigin/);
  });

  it("may be loopback http only with the development flag", async () => {
    const harness = await createHarness();
    const publicOrigin = "http://localhost:3000";
    expect(() => harness.makeVerifier({ publicOrigin })).toThrow(/publicOrigin/);
    expect(harness.makeVerifier({ publicOrigin, allowInsecureLoopback: true }).publicOrigin).toBe(
      publicOrigin,
    );
    expect(() =>
      harness.makeVerifier({ publicOrigin: "http://app.example", allowInsecureLoopback: true }),
    ).toThrow(/publicOrigin/);
  });

  it("is read from PSS_PUBLIC_ORIGIN; blank means not configured", () => {
    const env = { PSS_TRUSTED_ISSUERS: "https://idp.example" };
    expect(optionsFromEnv({ ...env, PSS_PUBLIC_ORIGIN: ` ${PUBLIC_ORIGIN} ` }).publicOrigin).toBe(
      PUBLIC_ORIGIN,
    );
    expect(optionsFromEnv({ ...env, PSS_PUBLIC_ORIGIN: " " })).not.toHaveProperty("publicOrigin");
    expect(optionsFromEnv(env)).not.toHaveProperty("publicOrigin");
  });
});

describe("without a configured public origin", () => {
  it("does not read forwarded headers unless they are trusted", async () => {
    await expect(send({}, PUBLIC, forwarded("app.example"))).rejects.toMatchObject({
      statusCode: 401,
    });
    await expect(send({}, INTERNAL, forwarded("app.example"))).resolves.toMatchObject({
      webId: OWNER,
    });
  });

  it("uses the one forwarded host of a platform that sets the header itself", async () => {
    await expect(
      send({ trustForwardedHeaders: true }, PUBLIC, forwarded("app.example")),
    ).resolves.toMatchObject({ webId: OWNER });
  });

  it("accepts a chain of schemes, taking the outermost", async () => {
    await expect(
      send({ trustForwardedHeaders: true }, PUBLIC, forwarded("app.example", "https, http")),
    ).resolves.toMatchObject({ webId: OWNER });
  });

  it.each([
    "other.example, app.example",
    "app.example, other.example",
    "app.example,app.example",
    "app.example,",
    ",app.example",
    "::::",
  ])("refuses the forwarded host %j, whichever address the proof is for", async (host) => {
    for (const htu of [PUBLIC, ELSEWHERE, INTERNAL]) {
      await expect(
        send({ trustForwardedHeaders: true }, htu, forwarded(host)),
      ).rejects.toMatchObject({
        statusCode: 401,
        message: expect.stringMatching(/public origin/),
        wwwAuthenticate: expect.stringMatching(/^DPoP /),
      });
    }
  });

  it("applies the same rule in the exported helpers", () => {
    const request = {
      headers: { ...forwarded("other.example, app.example"), origin: "https://other.example" },
      method: "POST",
      url: INTERNAL,
    };
    expect(() => reconstructRequestUrl(request, { trustForwardedHeaders: true })).toThrow(
      ApiAuthError,
    );
    expect(() => assertSameOrigin(request, { trustForwardedHeaders: true })).toThrow(ApiAuthError);
    expect(
      reconstructRequestUrl(request, { trustForwardedHeaders: true, publicOrigin: PUBLIC_ORIGIN }),
    ).toBe(PUBLIC);
    expect(reconstructRequestUrl(request)).toBe(INTERNAL);
  });
});
