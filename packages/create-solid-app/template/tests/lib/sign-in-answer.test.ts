// AUTHORED-BY Claude Opus 5.6
// The checks on a provider's sign-in answer, against the real oauth4webapi.
import * as oauth from "oauth4webapi";
import { describe, expect, it } from "vitest";
import {
  assertTokenBound,
  ProviderNotIdentifiedError,
  UnboundTokenError,
  validateSignInAnswer,
} from "@/lib/solid/sign-in-answer";

const issuer = "https://login.example/";
const listed = "https://datapod.igrant.io";
const client = { client_id: "https://app.example/id" };

function validate(
  parameters: Record<string, string | string[]>,
  as: Partial<oauth.AuthorizationServer> = {},
) {
  const callback = new URL("https://app.example/callback");
  for (const [name, value] of Object.entries(parameters)) {
    for (const each of [value].flat()) callback.searchParams.append(name, each);
  }
  return validateSignInAnswer({ issuer, ...as }, client, callback, "s");
}

describe("validateSignInAnswer", () => {
  it.each([undefined, false, true])("accepts the issuer's name (announced: %s)", (announced) => {
    const params = validate(
      { code: "c", state: "s", iss: issuer },
      { authorization_response_iss_parameter_supported: announced },
    );
    expect(params.get("code")).toBe("c");
  });

  it.each([undefined, false, true])("refuses an answer without a name (announced: %s)", (announced) => {
    const as = { authorization_response_iss_parameter_supported: announced };
    expect(() => validate({ code: "c", state: "s" }, as)).toThrow(
      expect.objectContaining({ name: "ProviderNotIdentifiedError", reason: "missing", issuer }),
    );
  });

  it.each([
    ["another issuer", "https://other.example/"],
    ["a different spelling", "https://login.example"],
    ["an empty value", ""],
    ["two values", [issuer, issuer]],
  ])("refuses %s, for a code and for an error", (_name, iss) => {
    const kinds: Record<string, string>[] = [{ code: "c" }, { error: "access_denied" }];
    for (const kind of kinds) {
      expect(() => validate({ ...kind, state: "s", iss })).toThrow(
        expect.objectContaining({ reason: "different" }),
      );
    }
  });

  it("lets a listed issuer omit its name, unless its metadata announces it", () => {
    const answer = { code: "c", state: "s" };
    expect(validate(answer, { issuer: listed }).get("code")).toBe("c");
    expect(validate(answer, { issuer: `${listed}/` }).get("code")).toBe("c");
    expect(() =>
      validate(answer, { issuer: listed, authorization_response_iss_parameter_supported: true }),
    ).toThrow(ProviderNotIdentifiedError);
    expect(() => validate({ ...answer, iss: issuer }, { issuer: listed })).toThrow(
      ProviderNotIdentifiedError,
    );
  });

  it.each([
    "https://datapod.igrant.io/tenant",
    "http://datapod.igrant.io",
    "https://datapod.igrant.io:8443",
    "https://datapod.igrant.io.example",
    "https://solidweb.org",
    "https://login.inrupt.com",
  ])("does not extend the exception to %s", (other) => {
    expect(() => validate({ code: "c", state: "s" }, { issuer: other })).toThrow(
      ProviderNotIdentifiedError,
    );
  });

  it("passes an error answer on, with or without a name, but not an empty one", () => {
    const issuers: Record<string, string>[] = [{}, { iss: issuer }];
    for (const iss of issuers) {
      expect(() => validate({ error: "login_required", state: "s", ...iss })).toThrow(
        expect.objectContaining({ error: "login_required" }),
      );
    }
    expect(() => validate({ code: "c", error: "", state: "s" })).toThrow(ProviderNotIdentifiedError);
  });

  it("reports an answer to another sign-in as such", () => {
    expect(() => validate({ code: "c", state: "other" })).toThrow(/unexpected "state"/);
  });

  it("says what to do", () => {
    expect(new ProviderNotIdentifiedError(issuer, "missing").message).toMatch(
      /Choose another sign-in provider/,
    );
    expect(new ProviderNotIdentifiedError(issuer, "different").message).toMatch(
      /Check the provider's address/,
    );
    expect(new UnboundTokenError(issuer).message).toMatch(/Choose another sign-in provider/);
  });
});

describe("assertTokenBound", () => {
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const jwt = (payload: unknown) => `${segment({ alg: "ES256" })}.${segment(payload)}.signature`;
  const check = async (
    from: string,
    token_type: string,
    access_token: string | ((jkt: string) => string) = "opaque",
  ) => {
    const dpop = oauth.DPoP({}, await oauth.generateKeyPair("ES256"));
    const token =
      typeof access_token === "string" ? access_token : access_token(await dpop.calculateThumbprint());
    return assertTokenBound(
      from,
      { access_token: token, token_type } as unknown as oauth.TokenEndpointResponse,
      dpop,
    );
  };

  it.each(["DPoP", "dpop", "DPOP"])("accepts %s", async (type) => {
    await expect(check(issuer, type)).resolves.toBeUndefined();
  });

  it.each(["Bearer", "bearer", "mac", ""])("refuses %s, even when the token names the key", async (type) => {
    await expect(check(issuer, type, (jkt) => jwt({ cnf: { jkt } }))).rejects.toThrow(UnboundTokenError);
  });

  it.each([listed, "https://solidweb.org", "https://login.inrupt.com"])(
    "accepts a mislabelled token from %s only when it names the key",
    async (from) => {
      await expect(check(from, "bearer", (jkt) => jwt({ cnf: { jkt } }))).resolves.toBeUndefined();
      for (const other of ["opaque", "a.b.c", jwt({}), jwt({ cnf: { jkt: "another-key" } })]) {
        await expect(check(from, "bearer", other)).rejects.toThrow(UnboundTokenError);
      }
    },
  );
});
