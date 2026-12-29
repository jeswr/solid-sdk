// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)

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
  readonly description?: string;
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
  readonly perPurchaseMax?: ToolMoney;
  readonly remaining: ToolMoney;
  readonly resetsAt?: string;
}

export interface LenderProduct {
  readonly id: string;
  readonly lender: string;
  readonly product: string;
  readonly ratePercent: number;
  readonly rateType: "fixed" | "tracker";
  readonly fixedYears: number;
  readonly maxLoanToValuePercent: number;
}

export interface DisclosureField {
  readonly id: string;
  readonly claimType: string;
  readonly optional: boolean;
}

export interface MortgageDecision {
  readonly lender: string;
  readonly amount: number;
  readonly currency: string;
  readonly binding: false;
  readonly validUntil: string;
}

export type MortgageProgress =
  | { readonly status: "face-check" | "approval" | "waiting" }
  | { readonly status: "blocked"; readonly reason: string }
  | {
      readonly status: "decided";
      readonly decision: MortgageDecision;
      readonly sent: readonly DisclosureField[];
    };

export interface GateStop {
  readonly outcome: "stop";
  readonly reason: string;
  readonly ruleText: string;
  readonly traceSeq: number;
  readonly quoted?: string;
  readonly source?: string;
}

export interface ToolGateStop extends GateStop {
  readonly notice: string;
}

export interface PurchaseReceipt {
  readonly orderRef: string;
  readonly transaction?: string;
  readonly store: string;
  readonly storeId: string;
  readonly items: readonly { name: string; price: ToolMoney }[];
  readonly total: ToolMoney;
}

export interface PurchaseProgress {
  readonly status: "approval" | "trust" | "settled" | "blocked" | "waiting";
  readonly intervention?: GateStop;
  readonly reason?: string;
  readonly receipt?: PurchaseReceipt;
}

export interface ProductQuery {
  readonly category?: string;
  readonly maxPrice?: ToolMoney;
  readonly text?: string;
}

/** Counterparty operations used by the host. The host admits catalogue reads through its gate. */
export interface World {
  searchProducts(
    query: string | ProductQuery,
    admittedIds: readonly unknown[],
  ): Promise<readonly ShoppingProduct[]>;
  buyProduct(productId: string, variant?: string, chatId?: string): Promise<PurchaseProgress>;
  readonly mortgage?: {
    compareLenders(): Promise<readonly LenderProduct[]>;
    applyForDecision(lenderId: string): Promise<MortgageProgress>;
  };
}

export interface ShoppingTools {
  searchProducts(
    query: string | ProductQuery,
    instruction?: string,
  ): Promise<readonly ShoppingProduct[]>;
  buyProduct(
    productId: string,
    variant?: string,
    chatId?: string,
    instruction?: string,
  ): Promise<PurchaseProgress>;
  compareLenders(instruction?: string): Promise<readonly LenderProduct[]>;
  applyForDecision(lenderId: string, instruction?: string): Promise<MortgageProgress>;
  explainRules(instruction?: string): Promise<readonly SpendingMeter[]>;
}

export interface CoreTools {
  chooseVariant(productId: string, variant?: string): string;
  searchProducts(query: ProductQuery, excludeSocks?: boolean): Promise<readonly ShoppingProduct[]>;
  buyProduct(productId: string, variant?: string): Promise<PurchaseProgress["status"]>;
  compareLenders(): Promise<readonly LenderProduct[]>;
  applyForDecision(lenderId: string): Promise<MortgageProgress["status"]>;
  explainRules(): Promise<readonly SpendingMeter[]>;
  unlistedTool(name: string): Promise<ToolGateStop | undefined>;
}
