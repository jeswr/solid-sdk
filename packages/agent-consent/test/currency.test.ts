// AUTHORED-BY Claude Opus 5.5
/**
 * Currency precision and thresholds come from a committed ISO 4217 table, not from the
 * runtime's Intl data (review of PR #886, findings H2, M3 and L9).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkResponse,
  STANDING_CEILING_MINOR,
  standingCeiling,
  standingWithheld,
  TAP_CEILING_MINOR,
  tapCeiling,
} from "../src/approval.js";
import {
  formatMoney,
  isMoney,
  MAX_MINOR,
  maxMinor,
  minorUnitDigits,
  money,
  toMajor,
  toMinor,
} from "../src/money.js";
import { defaultDraft, raisedAmounts, suggestedAmounts } from "../src/summary.js";
import type { ApprovalRequest } from "../src/types.js";
import { NOW, purchase } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

describe("ISO 4217 minor units", () => {
  it("uses ISO 4217 exponents where runtime Intl data disagrees", () => {
    for (const code of ["HUF", "IDR", "COP", "PKR", "AFN", "MGA", "LBP", "IRR", "ALL"]) {
      expect(minorUnitDigits(code)).toBe(2);
      expect(money("12.50", code)).toEqual({ minor: 1250, currency: code });
    }
    expect(minorUnitDigits("IQD")).toBe(3);
    expect(money("1.234", "IQD")).toEqual({ minor: 1234, currency: "IQD" });
    expect(formatMoney({ minor: 150, currency: "HUF" })).toBe("1.50 HUF");
    expect(formatMoney({ minor: 1500, currency: "IQD" })).toBe("1.500 IQD");
  });

  it("pins every non-two-digit currency in the table", () => {
    const zero = "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF";
    for (const code of zero.split(" ")) expect(minorUnitDigits(code)).toBe(0);
    for (const code of "BHD IQD JOD KWD LYD OMR TND".split(" "))
      expect(minorUnitDigits(code)).toBe(3);
    for (const code of ["CLF", "UYW"]) expect(minorUnitDigits(code)).toBe(4);
    for (const code of ["USD", "EUR", "GBP", "XCG", "ZWG", "SLE", "VED"])
      expect(minorUnitDigits(code)).toBe(2);
  });

  it("does not consult Intl", () => {
    vi.stubGlobal(
      "Intl",
      new Proxy(Intl, {
        get() {
          throw new Error("Intl used");
        },
      }),
    );
    expect(money("12.50", "HUF")).toEqual({ minor: 1250, currency: "HUF" });
    expect(formatMoney({ minor: 1250, currency: "HUF" })).toBe("12.50 HUF");
  });

  it("rejects codes without an ISO 4217 minor unit instead of defaulting", () => {
    for (const code of ["ZZZ", "ABC", "XXX", "XAU", "XTS", "XDR", "BGN", "HRK", "usd", "US"]) {
      expect(() => minorUnitDigits(code)).toThrow(RangeError);
      expect(() => money(1, code)).toThrow(RangeError);
      expect(isMoney({ minor: 1, currency: code })).toBe(false);
      expect(() => formatMoney({ minor: 1, currency: code })).toThrow(RangeError);
    }
    expect(() => minorUnitDigits("toString")).toThrow(RangeError);
  });

  it("converts between major and minor units with the table", () => {
    expect(toMinor(12.5, "USD")).toBe(1250);
    expect(toMinor(19.99, "USD")).toBe(1999);
    expect(toMinor(1250, "JPY")).toBe(1250);
    expect(toMinor(1.5, "KWD")).toBe(1500);
    expect(toMajor(1999, "USD")).toBe(19.99);
    expect(toMajor(1250, "JPY")).toBe(1250);
    expect(toMajor(1500, "KWD")).toBe(1.5);
    expect(() => toMinor(1, "ZZZ")).toThrow(RangeError);
    expect(() => toMinor(Number.NaN, "USD")).toThrow(RangeError);
    expect(() => toMinor(-1, "USD")).toThrow(RangeError);
    expect(() => toMinor(Number.MAX_SAFE_INTEGER, "USD")).toThrow(RangeError);
    expect(() => toMajor(1, "ZZZ")).toThrow(RangeError);
  });

  it("caps every currency at one million major units", () => {
    expect(maxMinor("USD")).toBe(MAX_MINOR);
    expect(maxMinor("JPY")).toBe(1_000_000);
    expect(maxMinor("KWD")).toBe(1_000_000_000);
    expect(maxMinor("CLF")).toBe(10_000_000_000);
    expect(isMoney({ minor: 1_000_000, currency: "JPY" })).toBe(true);
    expect(isMoney({ minor: 1_000_001, currency: "JPY" })).toBe(false);
    expect(isMoney({ minor: MAX_MINOR + 1, currency: "KWD" })).toBe(true);
  });
});

describe("thresholds per currency", () => {
  it("keeps the two-digit ceilings and scales others by major unit", () => {
    expect(standingCeiling("USD")).toEqual({ minor: STANDING_CEILING_MINOR, currency: "USD" });
    expect(tapCeiling("EUR")).toEqual({ minor: TAP_CEILING_MINOR, currency: "EUR" });
    expect(standingCeiling("JPY")).toEqual(money(500, "JPY"));
    expect(standingCeiling("KWD")).toEqual(money(500, "KWD"));
    expect(tapCeiling("JPY")).toEqual(money(50, "JPY"));
    expect(tapCeiling("CLF")).toEqual(money(50, "CLF"));
  });

  it("withholds standing options above the ceiling in the purchase's currency", () => {
    const jpy = (n: number) => purchase({ total: money(n, "JPY") });
    expect(standingWithheld(jpy(500), 0)).toBeUndefined();
    expect(standingWithheld(jpy(501), 0)).toBe("Purchases over 500 JPY always need your OK.");
    const kwd = purchase({ total: money(499, "KWD") });
    expect(standingWithheld(kwd, 0)).toBeUndefined();
  });

  it("suggests limits in the currency's major units", () => {
    expect(suggestedAmounts(money(10, "USD"))).toEqual([2500, 5000, 10000]);
    expect(suggestedAmounts(money(10, "JPY"))).toEqual([25, 50, 100]);
    expect(suggestedAmounts(money(10, "KWD"))).toEqual([25_000, 50_000, 100_000]);
    expect(raisedAmounts(money(500, "JPY"), 610)).toEqual([625]);
    expect(raisedAmounts(money(25, "JPY"), 40)).toEqual([50, 100, 150]);
    const scope = { kind: "merchant", merchant: "store:stride", label: "Stride & Co" } as const;
    expect(defaultDraft(money(200, "JPY"), scope, NOW).kind).toBe("per-purchase");
    const draft = defaultDraft(money(50, "JPY"), scope, NOW);
    expect(draft.limit).toEqual(money(300, "JPY"));
    expect(draft.perPurchaseMax).toEqual(money(150, "JPY"));
    expect(defaultDraft(money(50, "USD"), scope, NOW)).toMatchObject({
      limit: { minor: 30000, currency: "USD" },
      perPurchaseMax: { minor: 15000, currency: "USD" },
    });
  });

  it("caps a standing limit at ten standing ceilings in the purchase's currency", () => {
    const request: ApprovalRequest = {
      id: "req:jpy",
      digest: "sha256:jpy",
      kind: "approve",
      expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
      action: purchase({ total: money(20, "JPY") }),
      offered: [
        { id: "set-limit", type: "set-limit", label: "x", role: "standing", confirm: "hold" },
      ],
    } as unknown as ApprovalRequest;
    const scope = { kind: "merchant", merchant: "store:stride", label: "Stride & Co" } as const;
    const answer = (n: number) =>
      checkResponse(
        request,
        {
          requestId: request.id,
          digest: request.digest,
          type: "set-limit",
          offeredId: "set-limit",
          draft: { kind: "per-purchase", limit: money(n, "JPY"), scope },
        },
        NOW,
      );
    expect(answer(5000).ok).toBe(true);
    expect(answer(5001)).toEqual({ ok: false, reason: "invalid-limit" });
  });
});
