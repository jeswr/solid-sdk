// AUTHORED-BY Claude Opus 5.6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import { majorUnits, minorUnitDigits, minorUnits } from "../src/core/money.js";
import { paymentSchema } from "../src/gates/payment.js";

// Read by path: this package does not depend on agent-consent.
const consent = join(import.meta.dirname, "../../agent-consent/src/money.ts");
const { minorUnitDigits: consentDigits } = (await import(/* @vite-ignore */ consent)) as {
  minorUnitDigits(currency: string): number;
};
const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

describe("minor units by currency", () => {
  it("has the same table as agent-consent, for every three-letter code", () => {
    let known = 0;
    for (const a of letters)
      for (const b of letters)
        for (const c of letters) {
          const code = a + b + c;
          let digits: number | undefined;
          try {
            digits = consentDigits(code);
          } catch {
            digits = undefined;
          }
          if (digits !== undefined) known++;
          if (minorUnitDigits(code) !== digits) expect.fail(`${code} differs`);
        }
    expect(known).toBeGreaterThan(150);
  });
  it.each([
    ["12.34", "GBP", 1234],
    [500, "JPY", 500],
    ["1.234", "KWD", 1234],
    [0.29, "EUR", 29],
    [0, "GBP", 0],
    [1.2345, "CLF", 12345],
  ])("reads %s %s as %i minor units", (amount, currency, minor) => {
    expect(minorUnits(amount, currency)).toBe(minor);
    expect(majorUnits(minor, currency)).toBe(Number(amount));
  });
  it.each([
    [12.345, "GBP"],
    [500.5, "JPY"],
    ["1.2345", "KWD"],
    [1, "XXX"],
    [1, "XAU"],
    [1, undefined],
    [1, "__proto__"],
    [-1, "GBP"],
    [Number.NaN, "GBP"],
    [Number.POSITIVE_INFINITY, "GBP"],
    [Number.MAX_SAFE_INTEGER, "GBP"],
    ["", "GBP"],
    [" ", "GBP"],
    [null, "GBP"],
    [undefined, "GBP"],
    [true, "GBP"],
  ])("refuses %s %s", (amount, currency) => {
    expect(minorUnits(amount, currency)).toBeUndefined();
  });
  it.each([
    [500, "JPY", true],
    ["500.50", "JPY", false],
    [500.5, "JPY", false],
    ["1.234", "KWD", true],
    ["1.2345", "KWD", false],
    ["12.34", "GBP", true],
    ["12.345", "GBP", false],
    ["0", "GBP", false],
    [1, "XTS", false],
  ])("a payment of %s %s is well formed: %s", (amount, currency, valid) => {
    expect(
      paymentSchema.safeParse({ payee: "urn:p", amount, currency, reference: "urn:r" }).success,
    ).toBe(valid);
  });
});
