// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { forwardableHash, isOidcCallback, OIDC_CALLBACK_KEYS } from "@/lib/oidc-callback";

describe("isOidcCallback (sst-qff9, sst-0dnv)", () => {
  it("recognises every authorization-response key in the query", () => {
    for (const key of OIDC_CALLBACK_KEYS) {
      expect(isOidcCallback(`?${key}=x`, "")).toBe(true);
      expect(isOidcCallback(`${key}=x`, "")).toBe(true);
    }
  });

  it("recognises a fragment-mode response", () => {
    expect(isOidcCallback("", "#code=1&state=2")).toBe(true);
    expect(isOidcCallback("", "#access_token=t")).toBe(true);
    expect(isOidcCallback("?tracker=x", "error=access_denied")).toBe(true);
  });

  it("recognises router-style fragments that carry a response (dec16 L5)", () => {
    expect(isOidcCallback("", "#/cb?code=abc")).toBe(true);
    expect(isOidcCallback("", "#?id_token=t")).toBe(true);
    expect(isOidcCallback("", "#/cb?refresh_token=r&x=1")).toBe(true);
    expect(isOidcCallback("", "#/issues?view=board")).toBe(false);
  });

  it("ignores ordinary queries and fragments", () => {
    expect(isOidcCallback("", "")).toBe(false);
    expect(isOidcCallback("?tracker=https://a.example/t.ttl", "#issue-4")).toBe(false);
    expect(isOidcCallback("?codes=1", "#stately")).toBe(false);
  });
});

describe("forwardableHash (dec16 L5)", () => {
  it("forwards a plain anchor only", () => {
    expect(forwardableHash("#issue-4")).toBe("#issue-4");
    expect(forwardableHash("#a.b_c~d")).toBe("#a.b_c~d");
    expect(forwardableHash("")).toBe("");
    expect(forwardableHash("#")).toBe("");
    expect(forwardableHash("#/cb?x=1")).toBe("");
    expect(forwardableHash("#view=board")).toBe("");
    expect(forwardableHash(`#${"a".repeat(129)}`)).toBe("");
  });
});
