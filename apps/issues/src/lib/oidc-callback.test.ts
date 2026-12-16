// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { isOidcCallback, OIDC_CALLBACK_KEYS } from "@/lib/oidc-callback";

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

  it("ignores ordinary queries and fragments", () => {
    expect(isOidcCallback("", "")).toBe(false);
    expect(isOidcCallback("?tracker=https://a.example/t.ttl", "#issue-4")).toBe(false);
    expect(isOidcCallback("?codes=1", "#stately")).toBe(false);
  });
});
