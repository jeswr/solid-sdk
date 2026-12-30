// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { registrableDomain } from "../src/browser.js";
import { publicSuffixRules } from "../src/public-suffix-rules.js";

it("names the list's version and commit", () => {
  const source = readFileSync(new URL("../src/public-suffix-rules.ts", import.meta.url), "utf8");
  expect(source).toMatch(/version \d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_UTC/);
  expect(source).toMatch(/commit [0-9a-f]{40}/);
});

it("holds each rule once, in order", () => {
  const rules = publicSuffixRules.split("\n");
  expect(rules.length).toBeGreaterThan(10_000);
  expect(new Set(rules).size).toBe(rules.length);
  expect(rules.every((rule) => /^(?:!|\*\.)?[^\s*!/]+$/u.test(rule))).toBe(true);
});

it.each([
  // Suffixes run by a registry.
  ["shop.example.co.uk", "example.co.uk"],
  ["co.uk", undefined],
  // Private suffixes, where every tenant is somebody else.
  ["alice.github.io", "alice.github.io"],
  ["github.io", undefined],
  ["a.b.azurewebsites.net", "b.azurewebsites.net"],
  // A wildcard and its exception.
  ["shop.example.foo.ck", "example.foo.ck"],
  ["foo.ck", undefined],
  ["shop.www.ck", "www.ck"],
  ["x.city.kobe.jp", "city.kobe.jp"],
  ["tenant.any.replit.dev", "tenant.any.replit.dev"],
  // Names in other scripts are compared in their ASCII form.
  ["shop.example.xn--55qx5d.cn", "example.xn--55qx5d.cn"],
])("finds the registrable domain of %s", (host, expected) => {
  expect(registrableDomain(host)).toBe(expected);
});
