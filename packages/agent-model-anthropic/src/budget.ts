// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { isRecord } from "./protocol.js";

export interface RateLimitStore {
  /** Atomically record a hit and return the count in the active window. */
  hit(key: string, windowMs: number): Promise<number>;
}

export interface SpendStore {
  /** Atomically add to the UTC day's spend and return the total. Zero reads the total. */
  add(day: string, microDollars: number): Promise<number>;
}

/** Integer microdollars per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export function createMemoryRateLimitStore(now: () => number = Date.now): RateLimitStore {
  const entries = new Map<string, { expires: number; hits: number }>();
  let sweepAt = 0;
  return {
    async hit(key, windowMs) {
      const time = now();
      if (time >= sweepAt) {
        for (const [name, entry] of entries) {
          if (entry.expires <= time) entries.delete(name);
        }
        sweepAt = time + windowMs;
      }
      let entry = entries.get(key);
      if (!entry || entry.expires <= time) {
        entry = { expires: time + windowMs, hits: 0 };
        entries.set(key, entry);
      }
      entry.hits++;
      return entry.hits;
    },
  };
}

export function createMemorySpendStore(): SpendStore {
  const entries = new Map<string, number>();
  return {
    async add(day, microDollars) {
      const total = (entries.get(day) ?? 0) + microDollars;
      if (!Number.isSafeInteger(total)) throw new Error("Invalid daily spend.");
      if (microDollars !== 0) entries.set(day, total);
      return total;
    },
  };
}

const priceKey = {
  input_tokens: "input",
  output_tokens: "output",
  cache_read_input_tokens: "cacheRead",
  cache_creation_input_tokens: "cacheWrite",
} as const;

type UsageField = keyof typeof priceKey;
const fields = Object.keys(priceKey) as UsageField[];

export function validPrice(price: unknown): price is ModelPrice {
  return (
    isRecord(price) &&
    Object.values(priceKey).every((key) => {
      const value = price[key];
      return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
    })
  );
}

/** Messages streams report cumulative counters split across start and delta events. */
export class UsageMeter {
  private totals: Partial<Record<UsageField, number>> = {};

  observe(usage: unknown): boolean {
    if (!isRecord(usage)) throw new Error("Missing model usage.");
    for (const key of fields) {
      const count = usage[key];
      if (count === undefined || (count === null && key !== "output_tokens")) continue;
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
        throw new Error("Invalid model usage.");
      }
      this.totals[key] = Math.max(this.totals[key] ?? 0, count);
    }
    return typeof usage.output_tokens === "number";
  }

  cost(price: ModelPrice): number {
    if (this.totals.input_tokens === undefined || this.totals.output_tokens === undefined) {
      throw new Error("Incomplete model usage.");
    }
    let total = 0n;
    for (const key of fields) {
      total += BigInt(this.totals[key] ?? 0) * BigInt(price[priceKey[key]]);
    }
    const cost = Number((total + 999_999n) / 1_000_000n);
    if (!Number.isSafeInteger(cost)) throw new Error("Invalid model cost.");
    return cost;
  }
}
