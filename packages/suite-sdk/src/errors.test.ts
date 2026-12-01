// AUTHORED-BY Claude Fable 5.2
import {
  AmbiguousIssuerError,
  IssuerNotAuthorizedError,
  OwnershipChangedError,
} from "@jeswr/pod-auth";
import { UnknownAccountError } from "@jeswr/pod-auth/accounts";
import { CapabilitiesError } from "@jeswr/storage-capabilities";
import { StorageError, type StorageErrorCode } from "@jeswr/storage-client";
import { afterEach, expect, test, vi } from "vitest";
import { classifyError, type ErrorCategory, STORAGE_ERROR_CATEGORIES } from "./errors.js";

afterEach(() => vi.unstubAllGlobals());

// Exhaustive by type: adding a StorageErrorCode fails compilation until it has a category.
const table: Record<StorageErrorCode, ErrorCategory> = {
  unauthenticated: "reauth",
  forbidden: "forbidden",
  "not-found": "not-found",
  conflict: "name-taken",
  "precondition-failed": "conflict",
  "precondition-required": "unknown",
  "unsupported-media-type": "unknown",
  "method-not-allowed": "unknown",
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

test.each(
  Object.entries(table) as [StorageErrorCode, ErrorCategory][],
)("StorageError %s is %s", (code, category) => {
  const error = new StorageError(code, { url: "https://pod.example/a", method: "GET" });
  expect(classifyError(error, true)).toBe(category);
  expect(classifyError(error)).toBe(category);
  // The same error from another copy of the package, or after structured cloning.
  expect(classifyError({ code }, true)).toBe(category);
});

test("the exported table covers every code except the connectivity-dependent one", () => {
  expect(Object.keys(STORAGE_ERROR_CATEGORIES).sort()).toEqual(
    Object.keys(table)
      .filter((code) => code !== "network")
      .sort(),
  );
  for (const [code, category] of Object.entries(STORAGE_ERROR_CATEGORIES))
    expect(category).toBe(table[code as StorageErrorCode]);
});

test("a network failure is offline only while the browser reports no connection", () => {
  const error = new StorageError("network", { url: "https://pod.example/a", method: "GET" });
  expect(classifyError(error, false)).toBe("offline");
  vi.stubGlobal("navigator", { onLine: false });
  expect(classifyError(error)).toBe("offline");
  expect(classifyError(error, true)).toBe("unreachable");
  vi.stubGlobal("navigator", undefined);
  expect(classifyError(error)).toBe("unreachable");
});

test("discovery failures classify by transport or HTTP status", () => {
  const at = "https://pod.example/";
  expect(classifyError(new CapabilitiesError("network", at), false)).toBe("offline");
  expect(classifyError(new CapabilitiesError("network", at), true)).toBe("unreachable");
  expect(classifyError(new CapabilitiesError("description-unreachable", at), true)).toBe(
    "unreachable",
  );
  expect(classifyError(new CapabilitiesError("description-unreachable", at, "x", 401))).toBe(
    "reauth",
  );
  expect(classifyError(new CapabilitiesError("description-unreachable", at, "x", 403))).toBe(
    "forbidden",
  );
  expect(classifyError(new CapabilitiesError("description-unreachable", at, "x", 503))).toBe(
    "unreachable",
  );
  for (const code of ["no-storage-link", "description-invalid", "root-mismatch"] as const)
    expect(classifyError(new CapabilitiesError(code, at))).toBe("unknown");
});

test("pod-auth failures that need a new sign-in are reauth", () => {
  const errors = [
    new AmbiguousIssuerError(["https://a.example/", "https://b.example/"]),
    new IssuerNotAuthorizedError("https://id.example/a#me", "https://op.example/"),
    new OwnershipChangedError(),
    new UnknownAccountError("https://id.example/a#me"),
    Object.assign(new Error("superseded"), { name: "SessionSupersededError" }),
    new Error("Session expired"),
  ];
  for (const error of errors) expect(classifyError(error)).toBe("reauth");
});

test("errors without a code classify by status, as the app model errors did", () => {
  const cases: [number, ErrorCategory][] = [
    [401, "reauth"],
    [403, "forbidden"],
    [404, "not-found"],
    [410, "not-found"],
    [412, "conflict"],
    [409, "name-taken"],
    [413, "too-large"],
    [429, "unreachable"],
    [507, "quota"],
    [500, "unreachable"],
    [418, "unknown"],
  ];
  for (const [status, category] of cases) expect(classifyError({ status }, true)).toBe(category);
  expect(classifyError({ code: "network", status: 0 }, false)).toBe("offline");
  expect(classifyError({ code: "toString" })).toBe("unknown");
});

test("anything else is unknown", () => {
  for (const value of [null, undefined, "boom", 7, new Error("boom"), { code: 5, status: "x" }])
    expect(classifyError(value)).toBe("unknown");
  expect(classifyError(new DOMException("stop", "AbortError"))).toBe("unknown");
});
