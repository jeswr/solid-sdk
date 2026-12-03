// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { expect, it } from "vitest";
import { InMemoryNonceStore } from "../src/index.js";

it("atomically reserves a nonce, distinguishes conflicts, and caches exact successes", async () => {
  const store = new InMemoryNonceStore(1);
  const input = { key: "payer/nonce", fingerprint: "payment", now: 100, expiresAt: 160 };
  const [first, second] = await Promise.all([store.claim(input), store.claim(input)]);
  expect(first.state).toBe("claimed");
  expect(second.state).toBe("pending");
  expect((await store.claim({ ...input, fingerprint: "other" })).state).toBe("conflict");
  expect((await store.claim({ ...input, key: "different" })).state).toBe("full");
  if (first.state !== "claimed") throw new Error("Expected claim");
  const reply = { body: "{}", paymentResponse: "proof" };
  await store.complete(input.key, first.token, reply);
  expect(await store.claim(input)).toEqual({ state: "complete", reply });
  expect((await store.claim({ ...input, key: "different", now: 160, expiresAt: 200 })).state).toBe(
    "claimed",
  );
});

it("does not let a stale owner delete a replacement reservation", async () => {
  const store = new InMemoryNonceStore();
  const input = { key: "payer/nonce", fingerprint: "payment", now: 100, expiresAt: 160 };
  const old = await store.claim(input);
  if (old.state !== "claimed") throw new Error("Expected claim");
  expect((await store.claim({ ...input, now: 161, expiresAt: 200 })).state).toBe("claimed");
  await store.release(input.key, old.token);
  expect((await store.claim({ ...input, now: 161, expiresAt: 200 })).state).toBe("pending");
});
