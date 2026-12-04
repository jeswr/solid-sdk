// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-model)
import { describe, expect, it, vi } from "vitest";
import { createUpstashStores, type FetchTransport } from "../src/proxy.js";

const url = "https://redis.example/";
const token = "test-redis-secret";
const keyPrefix = "errand:test";

function redisFixture() {
  let now = 0;
  const entries = new Map<string, { total: number; expires: number }>();
  const transport = vi.fn<FetchTransport>().mockImplementation(async (target, init) => {
    expect(target).toBe(url);
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${token}`);
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    const [command, script, numKeys, key, ...args] = JSON.parse(String(init.body));
    expect(command).toBe("EVAL");
    expect(numKeys).toBe("1");
    const stored = entries.get(key);
    const entry = stored && stored.expires > now ? stored : undefined;
    let result: number;
    if (key.startsWith(`${keyPrefix}:rate:`)) {
      expect(key).toBe(`${keyPrefix}:rate:ip`);
      expect(script).toBe(
        [
          'local hits = redis.call("INCR", KEYS[1])',
          'if hits == 1 then redis.call("PEXPIRE", KEYS[1], ARGV[1]) end',
          "return hits",
        ].join("\n"),
      );
      expect(args).toEqual(["500"]);
      result = (entry?.total ?? 0) + 1;
      entries.set(key, { total: result, expires: entry?.expires ?? now + Number(args[0]) });
    } else {
      expect(key).toMatch(/^errand:test:spend:2026-12-0[34]$/);
      if (args.length === 3) {
        expect(script).toBe(
          [
            'local total = tonumber(redis.call("GET", KEYS[1]) or "0")',
            "local cap = tonumber(ARGV[2])",
            'if not total or total < 0 then return redis.error_reply("Invalid spend total") end',
            "if total > cap or tonumber(ARGV[1]) > cap - total then return 0 end",
            'redis.call("INCRBY", KEYS[1], ARGV[1])',
            'redis.call("EXPIRE", KEYS[1], ARGV[3])',
            "return 1",
          ].join("\n"),
        );
        const total = (entry?.total ?? 0) + Number(args[0]);
        expect(args[2]).toBe("259200");
        result = total <= Number(args[1]) ? 1 : 0;
        if (result) entries.set(key, { total, expires: now + Number(args[2]) * 1000 });
      } else {
        expect(args).toHaveLength(1);
        expect(script).toBe(
          [
            'local total = tonumber(redis.call("GET", KEYS[1]))',
            "local delta = tonumber(ARGV[1])",
            "if not total or total < 0 or delta < -total or delta > 9007199254740991 - total then",
            '  return redis.error_reply("Invalid spend adjustment")',
            "end",
            'return redis.call("INCRBY", KEYS[1], ARGV[1])',
          ].join("\n"),
        );
        result = (entry?.total ?? 0) + Number(args[0]);
        if (!entry || result < 0) return Response.json({ error: "Invalid adjustment" });
        entry.total = result;
      }
    }
    return Response.json({ result });
  });
  return {
    transport,
    connect: () => createUpstashStores({ url, token, keyPrefix, fetch: transport }),
    advance(ms: number) {
      now += ms;
    },
  };
}

describe("Upstash REST stores", () => {
  it("reserves in one atomic day-scoped command and applies signed adjustments", async () => {
    const fixture = redisFixture();
    const a = fixture.connect().spendStore;
    const b = fixture.connect().spendStore;
    const day = "2026-12-03";
    expect(await Promise.all([a.reserve(day, 60, 100), b.reserve(day, 60, 100)])).toEqual([
      true,
      false,
    ]);
    expect(fixture.transport).toHaveBeenCalledTimes(2);
    await a.adjust(day, -20);
    expect(await b.reserve(day, 60, 100)).toBe(true);
    expect(await b.reserve(day, 1, 100)).toBe(false);
    await b.adjust(day, 5);
    expect(await a.reserve(day, 0, 100)).toBe(false);
    expect(await a.reserve("2026-12-04", 100, 100)).toBe(true);
    expect(fixture.transport).toHaveBeenCalledTimes(8);
  });

  it("expires daily Redis keys and refuses late adjustments to expired reservations", async () => {
    const fixture = redisFixture();
    const store = fixture.connect().spendStore;
    const day = "2026-12-03";
    expect(await store.reserve(day, 100, 100)).toBe(true);
    fixture.advance(259_199_999);
    expect(await store.reserve(day, 1, 100)).toBe(false);
    await store.adjust(day, -10);
    fixture.advance(1);
    await expect(store.adjust(day, -1)).rejects.toThrow("Redis REST store is unavailable.");
    expect(await store.reserve(day, 100, 100)).toBe(true);
  });

  it("shares rate hits across instances and only sets the window on the first hit", async () => {
    const fixture = redisFixture();
    const a = fixture.connect().rateLimitStore;
    const b = fixture.connect().rateLimitStore;
    expect(await a.hit("ip", 500)).toBe(1);
    fixture.advance(499);
    expect(await b.hit("ip", 500)).toBe(2);
    fixture.advance(1);
    expect(await a.hit("ip", 500)).toBe(1);
    expect(fixture.transport).toHaveBeenCalledTimes(3);
  });

  it("rejects fractional or unsafe integer inputs without making a REST request", async () => {
    const fixture = redisFixture();
    const { rateLimitStore, spendStore } = fixture.connect();
    await expect(spendStore.reserve("2026-12-03", -1, 100)).rejects.toThrow();
    await expect(spendStore.reserve("2026-12-03", 0.5, 100)).rejects.toThrow();
    await expect(
      spendStore.reserve("2026-12-03", 1, Number.MAX_SAFE_INTEGER + 1),
    ).rejects.toThrow();
    await expect(spendStore.adjust("2026-12-03", -0.5)).rejects.toThrow();
    await expect(rateLimitStore.hit("ip", 0.5)).rejects.toThrow();
    expect(fixture.transport).not.toHaveBeenCalled();
  });

  it("returns generic errors for unsafe configuration, transport failures, and REST errors", async () => {
    const transport = vi.fn<FetchTransport>();
    expect(() =>
      createUpstashStores({
        url: `https://${token}@redis.example`,
        token,
        keyPrefix,
        fetch: transport,
      }),
    ).toThrow(/^Invalid Redis REST store configuration\.$/);
    const { rateLimitStore, spendStore } = createUpstashStores({
      url,
      token,
      keyPrefix,
      fetch: transport,
    });
    transport.mockRejectedValueOnce(new Error(token));
    transport.mockResolvedValueOnce(new Response(token, { status: 401 }));
    transport.mockResolvedValueOnce(Response.json({ result: 1, error: token }));
    transport.mockResolvedValueOnce(new Response(token));
    transport.mockResolvedValueOnce(Response.json({ result: 2 }));
    const unavailable = /^Redis REST store is unavailable\.$/;
    await expect(rateLimitStore.hit("ip", 500)).rejects.toThrow(unavailable);
    await expect(spendStore.reserve("2026-12-03", 1, 100)).rejects.toThrow(unavailable);
    await expect(spendStore.adjust("2026-12-03", -1)).rejects.toThrow(unavailable);
    await expect(rateLimitStore.hit("ip", 500)).rejects.toThrow(unavailable);
    await expect(spendStore.reserve("2026-12-03", 1, 100)).rejects.toThrow(unavailable);
  });
});
