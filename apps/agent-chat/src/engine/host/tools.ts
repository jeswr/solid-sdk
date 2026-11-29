// AUTHORED-BY Codex GPT-6.2 Sol

export interface ToolMoney {
  readonly minor: number;
  readonly currency: string;
}

export interface ShoppingProduct {
  readonly id: string;
  readonly name: string;
  readonly store: string;
  readonly price: ToolMoney;
  readonly variants: readonly string[];
}

export type SpendingLimit =
  | {
      readonly store: string;
      readonly kind: "per-purchase";
      readonly limit: ToolMoney;
    }
  | {
      readonly store: string;
      readonly kind: "monthly";
      readonly limit: ToolMoney;
      readonly perPurchaseMax?: ToolMoney;
    };

export interface SpendingMeter {
  readonly store: string;
  readonly kind: SpendingLimit["kind"];
  readonly limit: ToolMoney;
  readonly used: ToolMoney;
  readonly remaining: ToolMoney;
  readonly resetsAt?: string;
}

export interface ShoppingTools {
  searchProducts(query: string): Promise<readonly ShoppingProduct[]>;
  buyProduct(productId: string): Promise<void>;
  explainRules(): Promise<readonly SpendingMeter[]>;
}
