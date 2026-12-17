// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
import { isMoney, periodEnd, toMajor, toMinor } from "@jeswr/agent-consent";
import type { OwnerMandate, RuntimeState } from "@jeswr/agent-reference/host";
import type { SpendingLimit, SpendingMeter } from "./tools.js";

export const PURPOSE = "urn:purpose:shopping-agent";
export const PAYMENT = "urn:op:payment";
const UNBOUNDED_MONTH = Number.MAX_SAFE_INTEGER / 100;

type Rule = NonNullable<OwnerMandate["autonomous"]["permissions"]>[number];
type PaymentRule = Omit<Rule, "action"> & {
  readonly action: "pay";
  readonly limit?: {
    readonly currency: string;
    readonly perAction: number;
    readonly perPeriod: number;
    readonly period: "calendar-month";
  };
};

// The engine's signed mandate schema extends the generic policy type with payment.
export function paymentRule(rule: PaymentRule): Rule {
  return rule as unknown as Rule;
}

export const TEST_SHOP_APPROVAL = "urn:errand:test-shop-approval";

export function testShopApproval(store: string): Rule {
  return paymentRule({
    id: TEST_SHOP_APPROVAL,
    type: "permission",
    action: "pay",
    target: PAYMENT,
    constraints: [
      { leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE },
      { leftOperand: "recipient", operator: "eq", rightOperand: store },
    ],
  });
}

export type MandateChange = SpendingLimit | { readonly store: string; readonly kind: "off" };

function ruleId(store: string): string {
  return `urn:errand:spending:${store}`;
}

export function spendingRule(limit: SpendingLimit): Rule {
  if (limit.kind !== "monthly" && limit.kind !== "per-purchase")
    throw new TypeError("Expected a per-purchase or monthly limit");
  const { minor, currency } = limit.limit;
  const cap = limit.kind === "monthly" ? limit.perPurchaseMax : undefined;
  if (
    !isMoney(limit.limit) ||
    minor === 0 ||
    currency !== "USD" ||
    (cap && (!isMoney(cap) || cap.currency !== currency || cap.minor === 0 || cap.minor > minor))
  ) {
    throw new RangeError("Invalid store spending limit");
  }
  return paymentRule({
    id: ruleId(limit.store),
    type: "permission",
    action: "pay",
    target: PAYMENT,
    constraints: [
      { leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE },
      { leftOperand: "recipient", operator: "eq", rightOperand: limit.store },
    ],
    limit: {
      currency,
      perAction: toMajor(cap?.minor ?? minor, currency),
      perPeriod: limit.kind === "monthly" ? toMajor(minor, currency) : UNBOUNDED_MONTH,
      period: "calendar-month",
    },
  });
}

export function spendingLimit(rule: Rule): SpendingLimit | undefined {
  const recipient = rule.constraints?.find(
    (constraint) => constraint.leftOperand === "recipient" && constraint.operator === "eq",
  )?.rightOperand;
  const { action, limit } = rule as unknown as PaymentRule;
  if (
    typeof recipient !== "string" ||
    rule.id !== ruleId(recipient) ||
    action !== "pay" ||
    rule.target !== PAYMENT ||
    !limit
  )
    return undefined;
  const amount = (major: number) => ({
    minor: toMinor(major, limit.currency),
    currency: limit.currency,
  });
  try {
    return readLimit(recipient, limit, amount);
  } catch {
    // An unknown currency or an amount outside the supported range is no store limit.
    return undefined;
  }
}

function readLimit(
  recipient: string,
  limit: NonNullable<PaymentRule["limit"]>,
  amount: (major: number) => SpendingLimit["limit"],
): SpendingLimit {
  if (limit.perPeriod === UNBOUNDED_MONTH)
    return { store: recipient, kind: "per-purchase", limit: amount(limit.perAction) };
  return {
    store: recipient,
    kind: "monthly",
    limit: amount(limit.perPeriod),
    ...(limit.perAction < limit.perPeriod ? { perPurchaseMax: amount(limit.perAction) } : {}),
  };
}

export function changeMandate(
  current: OwnerMandate,
  change: MandateChange,
  version = current.version + 1,
): OwnerMandate {
  const permissions = (current.autonomous.permissions ?? []).filter(
    ({ id }) => id !== ruleId(change.store),
  );
  if (change.kind !== "off") permissions.push(spendingRule(change));
  return {
    ...current,
    version,
    autonomous: { ...current.autonomous, permissions },
  };
}

export function readMeters(
  mandate: OwnerMandate,
  totals: RuntimeState["paymentTotals"],
  at: Date,
): SpendingMeter[] {
  const month = at.toISOString().slice(0, 7);
  return (mandate.autonomous.permissions ?? []).flatMap((rule) => {
    const limit = spendingLimit(rule);
    if (!limit) return [];
    const { currency, minor } = limit.limit;
    const used = limit.kind === "monthly" ? (totals[`${rule.id}|${currency}|${month}`] ?? 0) : 0;
    return [
      {
        store: limit.store,
        kind: limit.kind,
        limit: limit.limit,
        ...(limit.kind === "monthly" && limit.perPurchaseMax
          ? { perPurchaseMax: limit.perPurchaseMax }
          : {}),
        used: { currency, minor: used },
        remaining: { currency, minor: Math.max(0, minor - used) },
        ...(limit.kind === "monthly"
          ? { resetsAt: new Date(periodEnd(at, "month")).toISOString() }
          : {}),
      },
    ];
  });
}
