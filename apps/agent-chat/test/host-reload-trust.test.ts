// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { digestOf, type RuntimeState } from "@jeswr/agent-reference/host";
import { compactVerify, decodeJwt, importJWK } from "jose";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { DISCARDED } from "../src/engine/host/persist.js";
import { SAM } from "../src/engine/host/world.js";
import { Session } from "../src/engine/session.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { Conversation } from "../src/ui/chat.js";
import { Activity } from "../src/ui/screens.js";
import { validateTrace } from "./helpers/host.js";
import { START, trustStorage } from "./helpers/trust-storage.js";
import { channelWorker } from "./helpers/worker.js";

afterEach(() => vi.unstubAllGlobals());

async function limit(host: EngineHost) {
  await host.setMandate(
    host.mandateDraft({
      kind: "monthly",
      store: "store:stride",
      limit: { minor: 2000, currency: "USD" },
    }),
  );
}

function shopperState(f: ReturnType<typeof trustStorage>, edit: (state: RuntimeState) => void) {
  const runtime = f.checkpoint().runtimes[SAM];
  if (!runtime) throw new Error("Missing shopper checkpoint");
  const state = JSON.parse(runtime.state) as RuntimeState;
  edit(state);
  Object.assign(runtime, { state: JSON.stringify(state) });
}

it.each([
  false,
  true,
])("discards a Stop mismatch when the engine reports stopped=%s", async (stopped) => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  if (stopped) await host.stop();
  const kid = host.deviceKid;
  await host.close();
  f.control().stopped = !stopped;

  const restored = await f.open();
  expect(restored.stopped).toBe(true);
  expect(restored.deviceKid).not.toBe(kid);
  expect(restored.notices).toContain(DISCARDED);
  await expect(restored.tools.searchProducts("shoes")).rejects.toThrow("stopped-by-principal");
  const records = await restored.exportRecords();
  expect(records?.records).toHaveLength(1);
  if (!records?.records[0]) throw new Error("Missing signed Stop");
  const { payload } = await compactVerify(
    records.records[0],
    await importJWK(records.publicKey, "ES256"),
  );
  expect(JSON.parse(new TextDecoder().decode(payload))).toMatchObject({ action: "stop" });
  await restored.close();
});

it("takes spend and the next payment decision from recorded ledger reservations", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  await host.close();

  shopperState(f, (state) => {
    for (const period of Object.keys(state.paymentTotals)) state.paymentTotals[period] = 0;
  });
  const restored = await f.open();
  expect(restored.meters()).toMatchObject([{ used: { minor: 1200 }, remaining: { minor: 800 } }]);
  expect((await restored.tools.buyProduct("p:socks")).status).toBe("approval");
  await restored.close();
});

it("ignores a revocation held only in the saved runtime state", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  const kid = host.deviceKid;
  await host.close();

  const mandate = f.checkpoint().runtimes[SAM]?.mandate;
  if (!mandate) throw new Error("Missing signed mandate");
  const signed = decodeJwt(mandate);
  shopperState(f, (state) => {
    state.mandateVersions = { [String(signed.id)]: { version: 99, digest: "saved-only" } };
    state.revokedMandates.push({
      id: String(signed.id),
      version: Number(signed.version),
      digest: digestOf(signed),
      at: START,
    });
  });

  const restored = await f.open();
  expect(restored.deviceKid).toBe(kid);
  expect(restored.meters()).toMatchObject([{ limit: { minor: 2000 } }]);
  expect((await restored.tools.buyProduct("p:socks")).status).toBe("settled");
  await restored.close();
});

it("uses the spend and retired rules in a restored older complete database", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  await host.changeSpending({ kind: "off", store: "store:stride" });
  await host.close();
  const older = structuredClone(f.rows);
  const newer = await f.open();
  await limit(newer);
  expect(newer.meters()).toMatchObject([{ used: { minor: 1200 } }]);
  await newer.close();

  f.rows.clear();
  for (const [key, value] of older) f.rows.set(key, value);
  const restored = await f.open();
  expect(restored.meters()).toEqual([]);
  expect(restored.notices).not.toContain(DISCARDED);
  await limit(restored);
  expect(restored.meters()).toMatchObject([{ used: { minor: 1200 } }]);
  await restored.close();
});

it("labels unverified saved receipts and Activity, while omitting unverified evidence from exports", async () => {
  const f = trustStorage();
  const first = await f.open();
  await limit(first);
  expect((await first.tools.buyProduct("p:socks")).status).toBe("settled");
  const [accepted] = first.receipts();
  const [mandate] = (await first.exportRecords())?.records ?? [];
  const kid = first.deviceKid;
  if (!accepted || !mandate || !kid) throw new Error("Missing purchase records");
  await first.close();

  const orderRef = "urn:errand:missing-order";
  const receipt = { ...accepted.receipt, orderRef };
  const fakePass = {
    ...f.checkpoint().trace.events.at(-1),
    seq: f.checkpoint().trace.events.length + 1,
    agent: "errand",
    kind: "check",
    verdict: "pass",
    caption: "Stored receipt passed without a ledger row",
  };
  const fakeReceiptJws = "saved-history-only";
  const snapshot = f.checkpoint();
  Object.assign(snapshot, {
    receipts: [...(snapshot.receipts ?? []), { ...accepted, receipt }],
    principalRecords: [...(snapshot.principalRecords ?? []), fakeReceiptJws, accepted.receiptJws],
    trace: { ...snapshot.trace, events: [...snapshot.trace.events, fakePass] },
  });
  if (!f.storage.saveChat) throw new Error("Missing chat storage");
  await f.storage.saveChat(kid, {
    chats: [
      {
        id: "chat",
        title: "Saved activity",
        messages: [
          {
            ...receipt,
            id: orderRef,
            at: START,
            type: "receipt",
            recordId: orderRef,
            authority: "Verified by Fictional Store",
          },
        ],
      },
    ],
    activeChat: "chat",
    activity: [
      {
        id: orderRef,
        at: START,
        filter: "purchases",
        outcome: "go",
        summary: "Saved order with no ledger row",
        orderRef,
        receiptJws: fakeReceiptJws,
        consentJws: fakeReceiptJws,
      },
    ],
  });

  const session = new Session({
    ...f.options,
    openHost: (options) => WorkerHost.open(channelWorker(f.open), options),
  });
  try {
    await session.engine.ready;
    const state = session.engine.getState();
    const history = "Shown from saved history. Not re-checked on this device.";
    expect(
      renderToStaticMarkup(createElement(Activity, { state, session, onOpen() {} })),
    ).toContain(history);
    expect(state.chats[0]?.messages[0]).toMatchObject({ savedHistory: true });
    expect(
      renderToStaticMarkup(
        createElement(Conversation, { state, session, onWhy() {}, onOpenApproval() {} }),
      ),
    ).toContain(history);
    const settled = state.activity.find(({ orderRef }) => orderRef === accepted.receipt.orderRef);
    if (!settled) throw new Error("Missing genuine purchase");
    expect(settled.savedHistory).toBe(true);
    const checks = await session.engine.activityChecks(settled);
    expect(checks.inbound).toContainEqual(
      expect.objectContaining({
        check: "receipt",
        verdict: "pass",
        savedHistory: true,
      }),
    );
    expect(state.rules).toMatchObject([{ used: { minor: 1200 } }]);
    const records = await session.engine.exportRecords();
    expect(records?.records).toContain(mandate);
    expect(records?.records).not.toContain(fakeReceiptJws);
    expect(records?.records).not.toContain(accepted.receiptJws);
    const trace = await session.engine.sessionTrace();
    if (!trace) throw new Error("Missing trace");
    expect(trace.events.length).toBeGreaterThan(0);
    expect(JSON.stringify(trace)).not.toContain(fakePass.caption);
    validateTrace(trace);
  } finally {
    await session.engine.close();
  }
});

it("finishes a parked payment after reopening in a new worker with fresh merchant signing keys", async () => {
  const f = trustStorage();
  const host = await f.open();
  await host.setMandate(host.mandateDraft());
  expect((await host.tools.buyProduct("p:socks")).status).toBe("approval");
  const [ask] = host.pending();
  const store = "store:stride";
  const before = f.checkpoint().runtimes[store]?.mandate;
  if (!ask || !before) throw new Error("Missing parked payment");
  await host.close();

  const restored = await EngineHost.open({ ...f.options, storage: { ...f.storage } });
  expect(restored.notices).toEqual([]);
  expect(f.checkpoint().runtimes[store]?.mandate).not.toBe(before);
  expect(restored.pending()).toEqual([ask]);
  expect(await restored.answerApproval(ask, "approve")).toMatchObject({
    purchase: { status: "settled", receipt: { total: { minor: 1200 } } },
  });
  await restored.close();
});

it("keeps only ephemeral signing keys for the fictional merchants", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  await host.close();
  for (const store of ["store:stride", "store:peak", "store:fleet"]) {
    const checkpoint = f.checkpoint().runtimes[store];
    expect(checkpoint?.state).toBeTypeOf("string");
    expect(checkpoint?.actorKey).toBeUndefined();
    expect(checkpoint?.ownerKey).toBeUndefined();
  }
});
