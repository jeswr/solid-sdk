// AUTHORED-BY Claude Opus 5.6
import type { mandateOf as MandateOf, OwnerMandate } from "@jeswr/agent-reference/host";
import { decodeJwt } from "jose";
import { expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { type EngineOpenOptions, readSnapshot } from "../src/engine/host/persist.js";
import { sessionStorage } from "./helpers/session-storage.js";

const earlier = vi.hoisted(() => ({ version: false }));

// The rules that the mandates of an earlier version of the app do not have.
const added =
  /^urn:errand:share:|#show-face-check$|#answer-balance$|#send-decision$|^urn:errand:permission:[^ ]*page/;

vi.mock("@jeswr/agent-reference/host", async (load) => {
  const engine = await load<{ mandateOf: typeof MandateOf }>();
  return {
    ...engine,
    mandateOf: ((label, rules, ...rest) =>
      engine.mandateOf(
        label,
        earlier.version ? rules.filter(({ id }) => !added.test(id ?? "")) : rules,
        ...rest,
      )) as typeof MandateOf,
  };
});

it("renews the mandates of a profile that an earlier version saved", async () => {
  let time = Date.parse("2026-11-29T10:00:00Z");
  const storage = sessionStorage();
  const options = {
    now: () => new Date(time),
    commit: "saved-mandates-test",
    demoMode: true,
    storage,
    peers: { acquire: async () => true, listen: () => {}, publish: () => {} },
  } satisfies EngineOpenOptions;
  const mandates = async () => {
    const snapshot = readSnapshot(await storage.load());
    if (snapshot?.version !== 3) throw new Error("Expected a current checkpoint");
    return Object.entries(snapshot.runtimes).map(([id, { mandate }]) => {
      const { version, autonomous } = decodeJwt<OwnerMandate>(mandate);
      return { id, version, rules: autonomous.permissions?.map((rule) => rule.id ?? "") ?? [] };
    });
  };
  const lacking = async () =>
    (await mandates()).filter(({ rules }) => !rules.some((id) => added.test(id)));
  const open = async (run: (host: EngineHost) => Promise<void>) => {
    time += 1000;
    const host = await EngineHost.open(options);
    try {
      await run(host);
    } finally {
      await host.close();
    }
  };

  earlier.version = true;
  await open((host) => host.setMandate(host.mandateDraft()).then(() => {}));
  earlier.version = false;
  const before = await mandates();
  expect(await lacking()).toHaveLength(before.length);

  await open(async (host) => {
    // The app can't sign for the principal, so it asks for the new rules as at the first start.
    expect(host.hasMandate).toBe(false);
    await expect(host.tools.buyProduct("p:socks")).rejects.toThrow("mandate");
    const draft = host.mandateDraft();
    expect(draft.mandate.version).toBe(2);
    await host.setMandate(draft);
    expect(host.hasMandate).toBe(true);
    await host.setMandate(
      host.mandateDraft({
        store: "store:stride",
        kind: "monthly",
        limit: { minor: 5000, currency: "USD" },
      }),
    );
    expect(await host.tools.buyProduct("p:socks")).toMatchObject({ status: "settled" });
    expect(host.receipts()).toHaveLength(1);
  });
  const after = await mandates();
  expect(after.find(({ id }) => id === "urn:errand:payment-provider")).toMatchObject({
    version: 2,
  });

  // The renewed mandates stay as they are.
  await open(async (host) => expect(host.hasMandate).toBe(true));
  expect(await mandates()).toEqual(after);
});
