// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { ProviderNotIdentifiedError, validateSignInAnswer } from "../src/auth/sign-in-answer.js";

const issuer = "https://op.example/";
const as = { issuer };
const client = { client_id: "https://app.example/id" };

function answer(parameters: Record<string, string | string[]>): URL {
  const url = new URL("https://app.example/callback");
  for (const [name, value] of Object.entries(parameters)) {
    for (const each of [value].flat()) url.searchParams.append(name, each);
  }
  return url;
}
const validate = (parameters: Record<string, string | string[]>, metadata = {}) =>
  validateSignInAnswer({ ...as, ...metadata }, client, answer(parameters), "s");

describe("validateSignInAnswer", () => {
  it("returns the code when the provider names itself", () => {
    expect(validate({ code: "c", state: "s", iss: issuer }).get("code")).toBe("c");
  });

  it.each([
    {},
    { authorization_response_iss_parameter_supported: false },
    { authorization_response_iss_parameter_supported: true },
  ])("refuses a code without iss whatever the metadata says: %j", (metadata) => {
    let thrown: unknown;
    try {
      validate({ code: "c", state: "s" }, metadata);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ProviderNotIdentifiedError);
    expect(thrown).toMatchObject({ name: "ProviderNotIdentifiedError", issuer, reason: "missing" });
    expect(String(thrown)).toMatch(/Choose another sign-in provider/);
  });

  it.each([
    ["another issuer", "https://other.example/"],
    ["an empty issuer", ""],
    ["the issuer without its slash", "https://op.example"],
    ["the issuer twice", [issuer, issuer]],
    ["two issuers", [issuer, "https://other.example/"]],
  ])("refuses an answer that names %s", (_, iss) => {
    expect(() => validate({ code: "c", state: "s", iss })).toThrow(
      expect.objectContaining({ name: "ProviderNotIdentifiedError", reason: "different" }),
    );
    expect(() => validate({ error: "access_denied", state: "s", iss })).toThrow(
      /different provider answered/,
    );
  });

  it("does not let an empty error stand in for the issuer", () => {
    expect(() => validate({ code: "c", state: "s", error: "" })).toThrow(
      ProviderNotIdentifiedError,
    );
  });

  it("reports an error answer as the provider's error, with or without iss", () => {
    const issuers: Record<string, string>[] = [{}, { iss: issuer }];
    for (const iss of issuers) {
      expect(() => validate({ error: "login_required", state: "s", ...iss })).toThrow(
        expect.objectContaining({ error: "login_required" }),
      );
    }
  });

  it("reports an answer to another sign-in as such", () => {
    expect(() => validate({ code: "c", state: "other" })).toThrow(/unexpected "state"/);
    expect(() => validate({ code: "c" })).toThrow(/"state" missing/);
  });
});
