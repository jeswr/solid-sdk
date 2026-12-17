// AUTHORED-BY Claude Opus 5.5
/**
 * agent-chat converts between major and minor units through agent-consent's ISO 4217
 * table, never with a fixed factor of 100 (review of PR #886, finding M2). The app is
 * USD-only today; these pin the conversions for other precisions so the latent bug stays out.
 */
import { describe, expect, it } from "vitest";
import { amountText } from "../src/engine/engine.js";
import { spendingLimit, spendingRule } from "../src/engine/host/mandate.js";
import { productView } from "../src/engine/host/product-view.js";

const store = "urn:store:stride";

function payRule(currency: string, perAction: number, perPeriod: number) {
  const rule = spendingRule({
    store,
    kind: "monthly",
    limit: { minor: 50_000, currency: "USD" },
    perPurchaseMax: { minor: 10_000, currency: "USD" },
  });
  const limit = (rule as unknown as { limit: Record<string, unknown> }).limit;
  return { ...rule, limit: { ...limit, currency, perAction, perPeriod } } as typeof rule;
}

describe("minor units in agent-chat", () => {
  it("keeps the USD mandate bridge unchanged", () => {
    const rule = spendingRule({
      store,
      kind: "monthly",
      limit: { minor: 50_000, currency: "USD" },
      perPurchaseMax: { minor: 10_050, currency: "USD" },
    });
    expect((rule as unknown as { limit: unknown }).limit).toEqual({
      currency: "USD",
      perAction: 100.5,
      perPeriod: 500,
      period: "calendar-month",
    });
    expect(spendingLimit(rule)).toEqual({
      store,
      kind: "monthly",
      limit: { minor: 50_000, currency: "USD" },
      perPurchaseMax: { minor: 10_050, currency: "USD" },
    });
  });

  it("reads a mandate limit with the currency's own precision", () => {
    expect(spendingLimit(payRule("JPY", 2_000, 5_000))).toEqual({
      store,
      kind: "monthly",
      limit: { minor: 5_000, currency: "JPY" },
      perPurchaseMax: { minor: 2_000, currency: "JPY" },
    });
    expect(spendingLimit(payRule("KWD", 1.5, 20))).toMatchObject({
      limit: { minor: 20_000, currency: "KWD" },
      perPurchaseMax: { minor: 1_500, currency: "KWD" },
    });
    expect(spendingLimit(payRule("ZZZ", 1, 2))).toBeUndefined();
  });

  it("shows a shipping fee with the currency's own precision", () => {
    const now = new Date("2026-11-13T12:00:00.000Z");
    const view = (minor: number, currency: string) =>
      productView(
        { shipping: { days: 2, fee: { minor, currency } } } as unknown as Parameters<
          typeof productView
        >[0],
        now,
      );
    expect(view(599, "USD").delivery).toBe("$5.99, arrives Sun Nov 15");
    expect(view(500, "JPY").delivery).toBe("¥500, arrives Sun Nov 15");
  });

  it("shows recorded amounts with the currency's own precision", () => {
    expect(amountText(19.99, "USD")).toBe("$19.99");
    expect(amountText(250_000, "USD")).toBe("$250,000");
    expect(amountText(1250, "JPY")).toBe("1,250 JPY");
    expect(amountText(1.5, "KWD")).toBe("1.500 KWD");
    expect(amountText(12, "ZZZ")).toBe("12 ZZZ");
  });
});
