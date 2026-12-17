// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
import { type Money, toMajor } from "@jeswr/agent-consent";
import type { ProductView } from "../types.js";

export interface Shipping {
  readonly fee: Money;
  readonly days: number;
}

export type ProductDetails = Omit<ProductView, "delivery"> & {
  readonly category: string;
  readonly shipping: Shipping;
};

const deliveryDate = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function productView({ shipping, ...details }: ProductDetails, now: Date) {
  const arrival = new Date(now.getTime());
  arrival.setUTCDate(arrival.getUTCDate() + shipping.days);
  const fee = shipping.fee.minor
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: shipping.fee.currency }).format(
        toMajor(shipping.fee.minor, shipping.fee.currency),
      )
    : "Free";
  return {
    ...details,
    delivery: `${fee}, arrives ${deliveryDate.format(arrival).replace(",", "")}`,
  };
}

export function selectVariant(variants: readonly string[], variant?: string): string {
  const selected = variant ?? variants[0];
  if (!selected || !variants.includes(selected)) throw new Error("invalid variant");
  return selected;
}
