// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { type RateLimitStore, type SpendStore, validReservation } from "./budget.js";
import { type FetchTransport, isPositiveInteger, isRecord } from "./protocol.js";

export interface UpstashStoreConfig {
  url: string | URL;
  token: string;
  fetch: FetchTransport;
  keyPrefix: string;
}

const dayRetentionSeconds = 3 * 24 * 60 * 60;

const reserveScript = `
local total = tonumber(redis.call("GET", KEYS[1]) or "0")
local cap = tonumber(ARGV[2])
if not total or total < 0 then return redis.error_reply("Invalid spend total") end
if total > cap or tonumber(ARGV[1]) > cap - total then return 0 end
redis.call("INCRBY", KEYS[1], ARGV[1])
redis.call("EXPIRE", KEYS[1], ARGV[3])
return 1
`.trim();

const adjustScript = `
local total = tonumber(redis.call("GET", KEYS[1]))
local delta = tonumber(ARGV[1])
if not total or total < 0 or delta < -total or delta > 9007199254740991 - total then
  return redis.error_reply("Invalid spend adjustment")
end
return redis.call("INCRBY", KEYS[1], ARGV[1])
`.trim();

const rateScript = `
local hits = redis.call("INCR", KEYS[1])
if hits == 1 then redis.call("PEXPIRE", KEYS[1], ARGV[1]) end
return hits
`.trim();

export function createUpstashStores(config: UpstashStoreConfig): {
  rateLimitStore: RateLimitStore;
  spendStore: SpendStore;
} {
  const { token, fetch: send, keyPrefix } = config;
  let target: string;
  let headers: Headers;
  try {
    const url = new URL(config.url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !token ||
      /\s/.test(token) ||
      typeof send !== "function" ||
      !keyPrefix
    )
      throw new Error();
    target = url.href;
    headers = new Headers({
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    });
  } catch {
    throw new Error("Invalid Redis REST store configuration.");
  }

  async function evalInteger(script: string, key: string, ...args: number[]): Promise<number> {
    try {
      const response = await send(target, {
        method: "POST",
        headers: new Headers(headers),
        body: JSON.stringify(["EVAL", script, "1", key, ...args.map(String)]),
        redirect: "error",
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error();
      }
      const payload: unknown = await response.json();
      if (
        !isRecord(payload) ||
        Object.hasOwn(payload, "error") ||
        typeof payload.result !== "number" ||
        !Number.isSafeInteger(payload.result) ||
        payload.result < 0
      )
        throw new Error();
      return payload.result;
    } catch {
      // Neither fetch exceptions nor REST error payloads are safe to return.
      throw new Error("Redis REST store is unavailable.");
    }
  }

  return {
    rateLimitStore: {
      async hit(key, windowMs) {
        if (!isPositiveInteger(windowMs)) throw new Error("Invalid rate limit window.");
        const hits = await evalInteger(rateScript, `${keyPrefix}:rate:${key}`, windowMs);
        if (hits === 0) throw new Error("Redis REST store is unavailable.");
        return hits;
      },
    },
    spendStore: {
      async reserve(day, amount, cap) {
        if (!validReservation(amount, cap)) throw new Error("Invalid daily spend reservation.");
        const accepted = await evalInteger(
          reserveScript,
          `${keyPrefix}:spend:${day}`,
          amount,
          cap,
          dayRetentionSeconds,
        );
        if (accepted > 1) throw new Error("Redis REST store is unavailable.");
        return accepted === 1;
      },
      async adjust(day, delta) {
        if (!Number.isSafeInteger(delta)) throw new Error("Invalid daily spend adjustment.");
        await evalInteger(adjustScript, `${keyPrefix}:spend:${day}`, delta);
      },
    },
  };
}
