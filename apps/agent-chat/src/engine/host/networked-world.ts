// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
import { money } from "@jeswr/agent-consent";
import type { ProductQuery, PurchaseProgress, World } from "./tools.js";

interface TestShopProduct {
  readonly id: string;
  readonly name: string;
  readonly price: { readonly amount: string | number; readonly currency: string };
  readonly description: string;
}

const validId = /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,127}$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readProduct(value: unknown, expectedId?: string) {
  const { id, name, price, description } = record(value);
  const { amount, currency } = record(price);
  if (
    typeof id !== "string" ||
    !validId.test(id) ||
    (expectedId !== undefined && id !== expectedId) ||
    typeof name !== "string" ||
    !name.trim() ||
    typeof description !== "string" ||
    (typeof amount !== "string" && typeof amount !== "number") ||
    typeof currency !== "string"
  )
    throw new Error("Invalid test shop product.");
  try {
    const product: TestShopProduct = { id, name, price: { amount, currency }, description };
    // Catalogue prices are display amounts. Settlement units belong to the future payment adapter.
    const { minor } = money(amount, currency === "USDC" ? "USD" : currency);
    return { product, price: { minor, currency } };
  } catch {
    throw new Error("Invalid test shop product.");
  }
}

export function networkedWorld({
  origin,
  fetch: fetchShop = (input, init) => globalThis.fetch(input, init),
}: {
  origin?: string;
  fetch?: typeof fetch;
}) {
  async function read(path: string): Promise<unknown> {
    if (!origin) throw new Error("The test shop is not configured.");
    try {
      const response = await fetchShop(new URL(path, origin), {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        headers: { accept: "application/json" },
      });
      if (response.ok) return await response.json();
    } catch {
      // Keep transport details and the raw response out of the model and the UI.
    }
    throw new Error("The test shop could not be read.");
  }

  return {
    async searchProducts(query: string | ProductQuery) {
      const { items } = record(await read("/api/catalogue"));
      if (!Array.isArray(items)) throw new Error("Invalid test shop catalogue.");
      const { text = "", category, maxPrice } = typeof query === "string" ? { text: query } : query;
      const words = text.trim().toLowerCase().split(/\s+/);
      return items
        .map((item) => readProduct(item))
        .flatMap(({ product, price }) => {
          const { id, name, description } = product;
          if (
            category ||
            !words.every((word) => `${name} ${description}`.toLowerCase().includes(word)) ||
            (maxPrice && (price.currency !== maxPrice.currency || price.minor > maxPrice.minor))
          )
            return [];
          return [{ id, name, description, store: origin ?? "", price, variants: [] }];
        });
    },
    async productPage(id: string) {
      if (!validId.test(id)) throw new Error("Invalid product identifier.");
      return readProduct(await read(`/api/products/${encodeURIComponent(id)}`), id).product;
    },
    async buyProduct(_productId: string): Promise<PurchaseProgress> {
      throw new Error("payment rail not wired yet");
    },
  } satisfies World & { productPage(id: string): Promise<TestShopProduct> };
}
