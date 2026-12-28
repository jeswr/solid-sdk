// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it } from "vitest";
import { z } from "zod";
// By path: this package does not depend on agent-consent.
import { minorUnitDigits as consentDigits } from "../../agent-consent/src/money.js";
import { majorUnits, minorUnitDigits, minorUnits } from "../src/core/money.js";
import { paymentSchema } from "../src/gates/payment.js";
import { agreementDefinitionSchema } from "../src/mechanisms/agreements.js";

const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

describe("minor units by currency", () => {
  it("exports each currency's precision for both reservations and budgets", () => {
    const { budget, reservations } = agreementDefinitionSchema.shape;
    for (const schema of [budget.unwrap(), reservations.unwrap().element]) {
      const { oneOf } = z.toJSONSchema(schema);
      for (const [code, unit] of [
        ["JPY", 1],
        ["USD", 0.01],
        ["KWD", 0.001],
        ["CLF", 0.0001],
      ] as const) {
        expect(oneOf).toContainEqual({
          properties: {
            currency: { enum: expect.arrayContaining([code]) },
            amount: { multipleOf: unit },
          },
        });
      }
    }
  });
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
    ["90071992547409.91", "USD", Number.MAX_SAFE_INTEGER],
    [12345678.12, "GBP", 1234567812],
  ])("reads %s %s as %i minor units", (amount, currency, minor) => {
    expect(minorUnits(amount, currency)).toBe(minor);
    expect(majorUnits(minor, currency)).toBe(Number(amount));
  });
  it.each([
    [12.345, "GBP"],
    [500.5, "JPY"],
    ["1.2345", "KWD"],
    ["0.00000000001", "GBP"],
    ["12.3400000000000000001", "GBP"],
    [0.000000001, "JPY"],
    ["90071992547409.92", "USD"],
    ["1e2", "USD"],
    ["0x10", "USD"],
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
    ["12.3400000000000000001", "GBP", false],
    ["0.00000000001", "GBP", false],
    ["0", "GBP", false],
    [1, "XTS", false],
  ])("a payment of %s %s is well formed: %s", (amount, currency, valid) => {
    expect(
      paymentSchema.safeParse({ payee: "urn:p", amount, currency, reference: "urn:r" }).success,
    ).toBe(valid);
  });
});
