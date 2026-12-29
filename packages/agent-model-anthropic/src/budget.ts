// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { isPositiveInteger, isRecord } from "./protocol.js";

export interface RateLimitStore {
  /** Atomically record a hit and return the count in the active window. */
  hit(key: string, windowMs: number): Promise<number>;
}

export interface SpendStore {
  /** Atomically add the reservation only if the new UTC-day total is at most the cap. */
  reserve(day: string, microDollars: number, capMicroDollars: number): Promise<boolean>;
  /** Atomically add actual cost minus the reservation to the original UTC day. */
  adjust(day: string, deltaMicroDollars: number): Promise<void>;
}

/** Integer microdollars per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const memoryStores = new WeakSet<RateLimitStore | SpendStore>();

export function isMemoryStore(store: RateLimitStore | SpendStore): boolean {
  return memoryStores.has(store);
}

export function createMemoryRateLimitStore(
  now: () => number = Date.now,
  maxEntries = 10_000,
): RateLimitStore {
  if (!isPositiveInteger(maxEntries)) throw new Error("Invalid memory rate limit capacity.");
  const entries = new Map<string, { expires: number; hits: number }>();
  let sweepAt = 0;
  const store: RateLimitStore = {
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
        // Keep active counters intact. Eviction would let key rotation reset a limit.
        if (!entry && entries.size >= maxEntries) throw new Error("Memory rate limit is full.");
        entry = { expires: time + windowMs, hits: 0 };
        entries.set(key, entry);
      }
      entry.hits++;
      return entry.hits;
    },
  };
  memoryStores.add(store);
  return store;
}

export function createMemorySpendStore(): SpendStore {
  const entries = new Map<string, number>();
  const store: SpendStore = {
    async reserve(day, amount, cap) {
      if (!validReservation(amount, cap)) throw new Error("Invalid daily spend reservation.");
      const total = entries.get(day) ?? 0;
      if (amount > cap - total) return false;
      entries.set(day, total + amount);
      return true;
    },
    async adjust(day, delta) {
      const reserved = entries.get(day);
      const total = (reserved ?? 0) + delta;
      if (
        reserved === undefined ||
        !Number.isSafeInteger(delta) ||
        !Number.isSafeInteger(total) ||
        total < 0
      ) {
        throw new Error("Invalid daily spend adjustment.");
      }
      entries.set(day, total);
    },
  };
  memoryStores.add(store);
  return store;
}

export function validReservation(amount: number, cap: number): boolean {
  return Number.isSafeInteger(amount) && amount >= 0 && isPositiveInteger(cap);
}

function roundMicroDollars(total: bigint): number {
  const cost = Number((total + 999_999n) / 1_000_000n);
  if (!Number.isSafeInteger(cost)) throw new Error("Invalid model cost.");
  return cost;
}

const INPUT_TOKEN_OVERHEAD = 1024n;

export function estimateReservation(
  bodyBytes: number,
  maxTokensCap: number,
  price: ModelPrice,
): number {
  // Inline inputs only. Estimate one token per serialized byte, plus framing overhead.
  const input =
    (BigInt(bodyBytes) + INPUT_TOKEN_OVERHEAD) *
    BigInt(Math.max(price.input, price.cacheRead, price.cacheWrite));
  return roundMicroDollars(input + BigInt(maxTokensCap) * BigInt(price.output));
}

const priceKey = {
  input_tokens: "input",
  output_tokens: "output",
  cache_read_input_tokens: "cacheRead",
  cache_creation_input_tokens: "cacheWrite",
} as const;

type UsageField = keyof typeof priceKey;
const fields = Object.keys(priceKey) as UsageField[];

/**
 * Every rate must be a positive safe integer: a zero rate leaves that usage unpriced at
 * settlement. A cache write costs more than plain input, so a lower write rate would let a
 * caller mark the whole prompt cacheable and under-charge it.
 */
export function validPrice(price: unknown): price is ModelPrice {
  return (
    isRecord(price) &&
    Object.values(priceKey).every((key) => isPositiveInteger(price[key])) &&
    (price.cacheWrite as number) >= (price.input as number)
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
    const output = this.totals.output_tokens;
    if (this.totals.input_tokens === undefined || output === undefined) {
      throw new Error("Incomplete model usage.");
    }
    return this.costForOutput(price, output);
  }

  costWithOutputCap(price: ModelPrice, outputCap: number): number | undefined {
    if (this.totals.input_tokens === undefined) return undefined;
    return this.costForOutput(price, Math.max(this.totals.output_tokens ?? 0, outputCap));
  }

  private costForOutput(price: ModelPrice, output: number): number {
    let total = 0n;
    for (const key of fields) {
      const count = key === "output_tokens" ? output : (this.totals[key] ?? 0);
      total += BigInt(count) * BigInt(price[priceKey[key]]);
    }
    return roundMicroDollars(total);
  }
}
