// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it } from "vitest";
import { type OwnerMandate, signMandate } from "../src/mechanisms/mandate.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { paymentFixture } from "./helpers/payment.js";
import { controlsFixture, principal, required } from "./helpers/runtime-controls.js";

it.each([
  ["urn:payee", "completed"],
  ["urn:bank", "not-executed"],
])("matches a payment recipient constraint naming %s", async (recipient, conclusion) => {
  const f = await paymentFixture("pay", false, {}, false, [recipient]);
  expect((await f.pay(f.rt, "scoped")).effect?.conclusion).toBe(conclusion);
  expect(f.effects()).toBe(conclusion === "completed" ? 1 : 0);
});

it("does not match a payee claimed only by the payment proposal", async () => {
  const f = await paymentFixture("pay", false, {}, false, ["urn:payee"]);
  const result = await f.pay(f.rt, "unverified", 500, undefined, undefined, "payee", true);
  expect(result.effect?.conclusion).toBe("not-executed");
  expect(result.decisions.at(-1)).toMatchObject({ outcome: "deny", reason: "no-agreement" });
  expect(result.decisions.at(-1)?.matchedRule).toBeUndefined();
});

it("reserves spend independently and shows the matched store rule when it asks", async () => {
  const f = await paymentFixture(
    "pay",
    true,
    { name: (id) => (id === "urn:payee" ? "First Merchant" : "Other Party") },
    false,
    ["urn:payee", "urn:other-payee"],
  );
  for (const key of ["first", "second", "third", "fourth"])
    expect((await f.pay(f.rt, key)).effect?.conclusion).toBe("completed");
  expect(
    (await f.pay(f.rt, "other", 500, undefined, undefined, "other-payee")).effect?.conclusion,
  ).toBe("completed");
  expect(f.store.load().paymentTotals).toEqual({
    "urn:rule:spend:0|GBP|2026-11": 200_000,
    "urn:rule:spend:1|GBP|2026-11": 50_000,
  });
  await f.pay(f.rt, "over");
  expect(f.effects()).toBe(5);
  expect(f.recorder.events().findLast((e) => e.kind === "ask-principal")).toMatchObject({
    rule: { id: "urn:rule:spend:0", text: expect.stringContaining("First Merchant") },
    chat: { text: expect.stringContaining("500 GBP") },
  });
}, 30_000);

it("refuses foreign, stale, wrong-actor and expired mandates and cites the current JWS", async () => {
  const f = await paymentFixture();
  const original = f.payer.mandateJws;
  const active = f.rt.activeMandateDigest();
  const mandate = JSON.parse(
    Buffer.from(required(original.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const next = { ...mandate, version: mandate.version + 1 };
  const owner = f.payer.ownerKey;
  const candidates = [
    [await signMandate(await testKey("other-owner"), next), /not verified/],
    [original, /version/],
    [await signMandate(owner, { ...next, subject: "urn:foreign:actor" }), /different actor/],
    [await signMandate(owner, { ...next, validUntil: "2026-11-13T08:59:59.000Z" }), /expired/],
  ] as const;
  for (const [jws, reason] of candidates) {
    expect(await f.rt.reloadMandate(jws)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(reason),
    });
    expect(f.rt.activeMandateDigest()).toBe(active);
  }
  const revised = await signMandate(owner, next);
  expect(await f.rt.reloadMandate(revised)).toMatchObject({
    ok: true,
    mandate: { version: next.version },
  });
  expect(f.rt.activeMandateDigest()).not.toBe(active);
  expect((await f.pay(f.rt, "after-reload")).effect?.conclusion).toBe("completed");
  expect(f.acceptances[0]?.evidence).toContainEqual({
    role: "authorisation",
    format: "jws-compact",
    value: revised,
  });
  expect(f.acceptances[0]?.evidence?.some(({ value }) => value === original)).toBe(false);
});

it("records a trust question with the gate's rule text and request digest", async () => {
  const f = await controlsFixture();
  const rt = await f.make({
    trust: await TrustStore.load(f.cast.trust.get(principal.name)),
    gates: {
      trust: { levels: ["own-list"], onUnknown: "ask-principal" },
      sink: f.trace.sink("receiver"),
    },
  });
  expect(await rt.receive(await f.signed(1))).toMatchObject({ disposition: "pending-approval" });
  const [hold] = Object.values(rt.pendingTrustRequests());
  expect(f.trace.events().find((e) => e.kind === "ask-principal")).toMatchObject({
    actionDigest: hold?.digest,
    rule: { text: "The sender's key is in no own list accepted for this purpose." },
    chat: { text: expect.stringContaining(hold?.digest ?? "missing digest") },
  });
});
