// AUTHORED-BY Claude Opus 5.5

import { RdfFetchError } from "@jeswr/fetch-rdf";
import { IssuerNotAuthorizedError } from "@jeswr/pod-auth";
import { UnknownAccountError } from "@jeswr/pod-auth/accounts";
import { CapabilitiesError } from "@jeswr/storage-capabilities";
import { StorageError, type StorageErrorCode } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyError, type ErrorCategory, SessionExpiredError } from "./errors.js";

const storage = (code: StorageErrorCode) =>
  new StorageError(code, { url: "https://alice.pod/x", method: "GET" });

/** One row per StorageErrorCode; the Record type makes a missing code a type error. */
const expected: Record<StorageErrorCode, ErrorCategory> = {
  unauthenticated: "reauth",
  forbidden: "forbidden",
  "not-found": "not-found",
  conflict: "name-taken",
  "precondition-failed": "conflict",
  "precondition-required": "unknown",
  "unsupported-media-type": "unsupported",
  "method-not-allowed": "unsupported",
  "payload-too-large": "too-large",
  "insufficient-storage": "quota",
  "rate-limited": "unreachable",
  "bad-request": "unknown",
  server: "unreachable",
  network: "unreachable",
  "invalid-response": "unknown",
  "not-rdf": "unknown",
  unsupported: "unsupported",
  scope: "unknown",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("classifyError", () => {
  it.each(Object.entries(expected))("maps StorageError %s to %s", (code, category) => {
    expect(classifyError(storage(code as StorageErrorCode), true)).toBe(category);
  });

  it("maps a network failure while offline to offline", () => {
    expect(classifyError(storage("network"), false)).toBe("offline");
    expect(classifyError(storage("server"), false)).toBe("unreachable");
  });

  it("defaults connectivity to navigator.onLine", () => {
    vi.stubGlobal("navigator", { onLine: false });
    expect(classifyError(storage("network"))).toBe("offline");
    vi.stubGlobal("navigator", { onLine: true });
    expect(classifyError(storage("network"))).toBe("unreachable");
    vi.stubGlobal("navigator", undefined);
    expect(classifyError(storage("network"))).toBe("unreachable");
  });

  it.each([
    [new CapabilitiesError("network", "https://alice.pod/"), true, "unreachable"],
    [new CapabilitiesError("network", "https://alice.pod/"), false, "offline"],
    [new CapabilitiesError("description-unreachable", "https://alice.pod/"), true, "unreachable"],
    [new CapabilitiesError("description-unreachable", "u", "m", 401), true, "reauth"],
    [new CapabilitiesError("description-unreachable", "u", "m", 403), true, "forbidden"],
    [new CapabilitiesError("description-unreachable", "u", "m", 404), true, "unreachable"],
    [new CapabilitiesError("description-unreachable", "u", "m", 503), true, "unreachable"],
    [new CapabilitiesError("no-storage-link", "https://alice.pod/"), true, "unknown"],
    [new CapabilitiesError("description-invalid", "https://alice.pod/"), true, "unknown"],
    [new CapabilitiesError("root-mismatch", "https://alice.pod/"), true, "unknown"],
  ] as const)("maps CapabilitiesError %# to its category", (error, online, category) => {
    expect(classifyError(error, online)).toBe(category);
  });

  it("asks for sign-in on pod-auth identity errors", () => {
    expect(classifyError(new IssuerNotAuthorizedError("https://a/#me", "https://idp/"))).toBe(
      "reauth",
    );
    expect(classifyError(new UnknownAccountError("https://a/#me"))).toBe("reauth");
  });

  it("classifies structural errors by storage code, then by HTTP status", () => {
    expect(classifyError({ code: "precondition-failed" }, true)).toBe("conflict");
    expect(classifyError({ code: "not-a-code", status: 404 }, true)).toBe("not-found");
    expect(classifyError({ status: 409 }, true)).toBe("name-taken");
    expect(classifyError({ status: 507 }, true)).toBe("quota");
    expect(classifyError({ status: 0 }, false)).toBe("offline");
    expect(classifyError({ status: 0 }, true)).toBe("unreachable");
    expect(classifyError({ status: 502 }, true)).toBe("unreachable");
    expect(classifyError({ status: 418 }, true)).toBe("unknown");
    expect(classifyError({ code: "toString" }, true)).toBe("unknown");
  });

  it.each([
    null,
    undefined,
    "boom",
    42,
    new Error("plain"),
    new TypeError("x is not a function"),
  ])("treats %s as unknown", (value) => {
    expect(classifyError(value, true)).toBe("unknown");
  });

  // Review M4: storage-client wraps pod-auth's expiry in StorageError('network', { cause }).
  it("asks for sign-in when a storage request fails because the session expired", async () => {
    const features = createMemoryStorage().features;
    const storage = createSolidBackend({
      root: "https://alice.pod/",
      features,
      fetch: async () => {
        throw new Error("Session expired");
      },
    });
    const error = await storage.read("https://alice.pod/x").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).code).toBe("network");
    expect(classifyError(error, true)).toBe("reauth");
    expect(classifyError(error, false)).toBe("reauth");
  });

  it("follows the cause chain for every sign-in error, within a bound", () => {
    const wrap = (cause: unknown, depth: number): unknown =>
      depth === 0 ? cause : wrap(new Error("wrapper", { cause }), depth - 1);
    expect(classifyError(wrap(new SessionExpiredError(), 3), true)).toBe("reauth");
    expect(classifyError(wrap(new UnknownAccountError("https://a/#me"), 8), true)).toBe("reauth");
    expect(
      classifyError(wrap(new IssuerNotAuthorizedError("https://a/#me", "https://idp/"), 2), true),
    ).toBe("reauth");
    expect(classifyError(wrap(new SessionExpiredError(), 9), true)).toBe("unknown");
    const named = new Error("other words");
    named.name = "SessionExpiredError";
    expect(classifyError({ code: "network", cause: named }, true)).toBe("reauth");
    const cyclic = new Error("loop") as Error & { cause?: unknown };
    cyclic.cause = cyclic;
    expect(classifyError(cyclic, true)).toBe("unknown");
    expect(classifyError({ code: "network", cause: "Session expired" }, true)).toBe("unreachable");
  });

  it("names the expired WebID on the façade's expiry error", () => {
    const error = new SessionExpiredError("https://a/#me");
    expect(error).toMatchObject({ name: "SessionExpiredError", message: "Session expired" });
    expect(error.webId).toBe("https://a/#me");
  });

  // Review L7: bare transport failures are offline while offline.
  it("reports a bare fetch failure as offline while offline", () => {
    expect(classifyError(new TypeError("Failed to fetch"), false)).toBe("offline");
    expect(classifyError(new TypeError("Failed to fetch"), true)).toBe("unreachable");
    const network = new RdfFetchError("GET failed", { cause: new TypeError("Failed to fetch") });
    expect(classifyError(network, false)).toBe("offline");
    expect(classifyError(network, true)).toBe("unreachable");
    expect(classifyError(new RdfFetchError("bad", { code: "PARSE_LIMIT" }), false)).toBe("unknown");
    expect(classifyError(new RdfFetchError("gone", { status: 404 }), true)).toBe("not-found");
    expect(classifyError("boom", false)).toBe("unknown");
  });
});
