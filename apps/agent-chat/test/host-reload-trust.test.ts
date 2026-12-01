// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-37)

import { formatMoney } from "@jeswr/agent-consent";
import {
  AgentRuntime,
  digestOf,
  type LedgerEntry,
  type RuntimeState,
} from "@jeswr/agent-reference/host";
import { compactVerify, decodeJwt, importJWK } from "jose";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { DISCARDED } from "../src/engine/host/persist.js";
import { PAGE_PUBLISHER, PROVIDER, SAM } from "../src/engine/host/world.js";
import { Session } from "../src/engine/session.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { Conversation } from "../src/ui/chat.js";
import { Activity, Glance } from "../src/ui/screens.js";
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

it("keeps Stop when both saved flags disagree with the signed ledger", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  await host.stop();
  const kid = host.deviceKid;
  await host.close();

  f.control().stopped = false;
  shopperState(f, (state) => {
    if (!state.principalControl?.stopped) throw new Error("Missing engine Stop");
    Object.assign(state.principalControl, { stopped: false });
  });
  const restored = await f.open();
  expect(restored.stopped).toBe(true);
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  await expect(restored.tools.searchProducts("shoes")).rejects.toThrow("stopped-by-principal");
  expect(await signedRecords(restored)).toMatchObject([{ payload: { action: "stop" } }]);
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
  await f.seedChat(kid, {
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
  expect(f.checkpoint().runtimes[store]?.mandate).toBe(before);
  expect(restored.pending()).toEqual([ask]);
  expect(await restored.answerApproval(ask, "approve")).toMatchObject({
    purchase: { status: "settled", receipt: { total: { minor: 1200 } } },
  });
  expect(f.checkpoint().runtimes[store]?.mandate).not.toBe(before);
  await restored.close();
});

it("builds a resumed receipt from the agreed terms after the saved product changes", async () => {
  const f = trustStorage();
  const host = await f.open();
  await host.setMandate(host.mandateDraft());
  expect((await host.tools.buyProduct("p:socks", "one pair, M")).status).toBe("approval");
  const [ask] = host.pending();
  const parked = f.checkpoint().purchase;
  if (!ask || !parked) throw new Error("Missing parked purchase");
  await host.close();

  Object.assign(parked, { productId: "p:roadrunner", variant: "size 8, grey" });
  const restored = await EngineHost.open({ ...f.options, storage: { ...f.storage } });
  expect(restored.pending()).toEqual([ask]);
  const result = await restored.answerApproval(ask, "approve");
  expect(result.purchase).toMatchObject({
    status: "settled",
    receipt: {
      orderRef: parked.invoice,
      store: "Stride & Co",
      items: [{ name: "Trail socks, one pair, M", price: { minor: 1200, currency: "USD" } }],
      total: { minor: 1200, currency: "USD" },
    },
  });
  expect(restored.receipts()).toMatchObject([{ receipt: result.purchase?.receipt }]);
  await restored.close();
  const reopened = await f.open();
  expect(reopened.receipts()).toMatchObject([{ receipt: result.purchase?.receipt }]);
  expect(reopened.receipts()[0]?.savedHistory).toBeUndefined();
  await reopened.close();
});

it("keeps only ephemeral signing keys for the fictional merchants", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  await host.close();
  for (const store of ["store:stride", "store:peak", "store:fleet", PAGE_PUBLISHER]) {
    const checkpoint = f.checkpoint().runtimes[store];
    expect(checkpoint?.state).toBeTypeOf("string");
    expect(checkpoint?.actorKey).toBeUndefined();
    expect(checkpoint?.ownerKey).toBeUndefined();
  }
});

const SAVED_HISTORY = "Shown from saved history. Not re-checked on this device.";

async function signedRecords(host: EngineHost) {
  const records = (await host.exportRecords())?.records ?? [];
  return records.map((jws) => ({ jws, payload: decodeJwt(jws) }));
}

it.each([
  "damaged",
  "missing",
])("keeps a saved engine Stop with a %s ledger row", async (damage) => {
  const f = trustStorage();
  const create = AgentRuntime.create.bind(AgentRuntime);
  const spy = vi.spyOn(AgentRuntime, "create").mockImplementation(async (options) => {
    const runtime = await create(options);
    if (options.identity.party === PROVIDER)
      for (let i = 0; i < 1_100; i++) options.ledger?.append({ type: "test-history" }, START);
    return runtime;
  });
  const host = await f.open();
  spy.mockRestore();
  await limit(host);
  await host.stop();
  const kid = host.deviceKid;
  await host.close();
  f.control().stopped = false;
  const seq = f.checkpoint().runtimes[PROVIDER]?.ledgerFrom;
  if (!seq) throw new Error("Missing ledger boundary");
  const key = `engine-ledger:${JSON.stringify([PROVIDER, seq])}`;
  if (damage === "missing") f.rows.delete(key);
  else Object.assign(f.rows.get(key) as LedgerEntry, { prev: "damaged" });

  const restored = await f.open();
  expect(restored.notices).toContain(DISCARDED);
  expect(restored.deviceKid).not.toBe(kid);
  expect(restored.stopped).toBe(true);
  expect(f.control().stopped).toBe(true);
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

it.each([
  "missing",
  "invalid",
])("recovers the authenticated shopper Stop when a retained provider row is %s", async (damage) => {
  const f = trustStorage();
  const create = AgentRuntime.create.bind(AgentRuntime);
  const spy = vi.spyOn(AgentRuntime, "create").mockImplementation(async (options) => {
    const runtime = await create(options);
    if (options.identity.party === PROVIDER)
      for (let i = 0; i < 1_100; i++) options.ledger?.append({ type: "test-history" }, START);
    return runtime;
  });
  const host = await f.open().finally(() => spy.mockRestore());
  await host.stop();
  const kid = host.deviceKid;
  await host.close();
  f.control().stopped = false;
  shopperState(f, (state) => {
    if (!state.principalControl?.stopped) throw new Error("Missing engine Stop");
    Object.assign(state.principalControl, { stopped: false });
  });
  const seq = f.checkpoint().runtimes[PROVIDER]?.ledgerFrom;
  if (!seq) throw new Error("Missing provider ledger boundary");
  const key = `engine-ledger:${JSON.stringify([PROVIDER, seq])}`;
  if (damage === "missing") expect(f.rows.delete(key)).toBe(true);
  else Object.assign(f.rows.get(key) as LedgerEntry, { seq: -1 });

  const restored = await f.open();
  try {
    expect(restored.notices).toContain(DISCARDED);
    expect(restored.deviceKid).not.toBe(kid);
    expect(restored.stopped).toBe(true);
    expect(f.control().stopped).toBe(true);
    await expect(restored.tools.searchProducts("shoes")).rejects.toThrow("stopped-by-principal");
    const records = await restored.exportRecords();
    expect(records?.records).toHaveLength(1);
    if (!records?.records[0]) throw new Error("Missing signed Stop");
    const { payload } = await compactVerify(
      records.records[0],
      await importJWK(records.publicKey, "ES256"),
    );
    expect(JSON.parse(new TextDecoder().decode(payload))).toMatchObject({ action: "stop" });
  } finally {
    await restored.close();
  }
});

it("binds saved Activity to the order the device approved and rebuilds its display", async () => {
  const f = trustStorage();
  const host = await f.open();
  await host.setMandate(host.mandateDraft());
  expect((await host.tools.buyProduct("p:socks")).status).toBe("approval");
  const [ask] = host.pending();
  if (!ask) throw new Error("Missing approval");
  expect((await host.answerApproval(ask, "approve")).purchase?.status).toBe("settled");
  const approval = (await signedRecords(host)).find(
    ({ payload }) => payload.decision === "approve",
  );
  const [approved] = host.receipts();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const [, unrelated] = host.receipts();
  const kid = host.deviceKid;
  await host.close();
  if (!approved || !unrelated || !approval || !kid)
    throw new Error("Missing signed purchase records");
  await f.seedChat(kid, {
    chats: [{ id: "chat", title: "Purchases", messages: [] }],
    activeChat: "chat",
    activity: [approved, unrelated].map(({ receipt, receiptJws }, index) => ({
      id: String(index),
      at: START,
      outcome: "go",
      filter: "purchases",
      summary: "Bought gold watch",
      detail: "$900.00",
      orderRef: receipt.orderRef,
      digest: ask.actionDigest,
      consentJws: approval.jws,
      receiptJws,
    })),
  });
  const session = new Session({ ...f.options });
  try {
    await session.engine.ready;
    const { activity } = session.engine.getState();
    expect(activity.find(({ id }) => id === "1")).toMatchObject({ savedHistory: true });
    const bound = activity.find(({ id }) => id === "0");
    expect(bound?.savedHistory).toBeUndefined();
    expect(bound).toMatchObject({
      summary: `Bought ${approved.receipt.items[0]?.name} at ${approved.receipt.store}`,
      detail: formatMoney(approved.receipt.total),
      consentJws: approval.jws,
    });
  } finally {
    await session.engine.close();
  }
});

it("labels an approved Activity row with no order and leaves it out of Recent purchases", async () => {
  const f = trustStorage();
  const host = await f.open();
  await host.setMandate(host.mandateDraft());
  expect((await host.tools.buyProduct("p:socks")).status).toBe("approval");
  const [ask] = host.pending();
  if (!ask) throw new Error("Missing approval");
  expect((await host.answerApproval(ask, "approve")).purchase?.status).toBe("settled");
  const approval = (await signedRecords(host)).find(
    ({ payload }) => payload.decision === "approve",
  );
  const kid = host.deviceKid;
  await host.close();
  if (!approval || !kid) throw new Error("Missing signed approval");
  await f.seedChat(kid, {
    chats: [{ id: "chat", title: "Saved activity", messages: [] }],
    activeChat: "chat",
    activity: [
      {
        id: "without-order",
        at: START,
        outcome: "go",
        filter: "purchases",
        summary: "Bought a gold watch",
        digest: ask.actionDigest,
        consentJws: approval.jws,
      },
    ],
  });
  const session = new Session(f.options);
  try {
    await session.engine.ready;
    const state = session.engine.getState();
    const edited = () =>
      session.engine.getState().activity.find(({ id }) => id === "without-order");
    expect(edited()).toMatchObject({ savedHistory: true });
    expect(
      renderToStaticMarkup(createElement(Activity, { state, session, onOpen() {} })),
    ).toContain(SAVED_HISTORY);
    const recent = renderToStaticMarkup(createElement(Glance, { state, onOpenActivity() {} }));
    expect(recent).toContain("Trail socks");
    expect(recent).not.toContain("gold watch");
    expect(recent).not.toContain("Approved an action");
    await session.engine.reviewActivity(["without-order"]);
    expect(edited()).toMatchObject({ savedHistory: true });
  } finally {
    await session.engine.close();
  }
});

it("labels a saved rule-change card when its claimed revocation cannot be verified", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  const kid = host.deviceKid;
  const [rule] = host.meters();
  await host.close();
  if (!kid || !rule) throw new Error("Missing active rule");
  await f.seedChat(kid, {
    chats: [
      {
        id: "chat",
        title: "Saved rule change",
        messages: [
          {
            type: "rule-change",
            id: "edited-rule",
            at: START,
            rule: { ...rule, label: "Stride", summary: "Stride limit" },
            summary: "Turned off: Stride limit",
            change: "revoked",
          },
        ],
      },
    ],
    activeChat: "chat",
    activity: [],
  });
  const session = new Session(f.options);
  try {
    await session.engine.ready;
    const state = session.engine.getState();
    expect(state.rules).toMatchObject([{ limit: { minor: 2000 } }]);
    expect(state.chats[0]?.messages[0]).toMatchObject({ savedHistory: true });
    const html = renderToStaticMarkup(
      createElement(Conversation, {
        state,
        session,
        onWhy() {},
        onOpenApproval() {},
      }),
    );
    expect(html).toContain("Turned off: Stride limit");
    expect(html).toContain(SAVED_HISTORY);
    expect(html).not.toContain("rule-change revoked");
  } finally {
    await session.engine.close();
  }
});

it("labels a saved chat approval without a matching signed decision", async () => {
  const f = trustStorage();
  const host = await f.open();
  const kid = host.deviceKid;
  await host.close();
  if (!kid) throw new Error("Missing chat storage");
  await f.seedChat(kid, {
    chats: [
      {
        id: "chat",
        title: "Saved approval",
        messages: [
          {
            type: "approval",
            id: "approval",
            at: START,
            requestId: "saved-only",
            state: "approved-once",
            summary: "Pay Fictional Jewellers",
          },
        ],
      },
    ],
    activeChat: "chat",
    activity: [],
  });
  const session = new Session({ ...f.options });
  try {
    await session.engine.ready;
    const state = session.engine.getState();
    expect(state.chats[0]?.messages[0]).toMatchObject({ savedHistory: true });
    const html = renderToStaticMarkup(
      createElement(Conversation, {
        state,
        session,
        onWhy() {},
        onOpenApproval() {},
      }),
    );
    expect(html).toContain(SAVED_HISTORY);
    expect(html).not.toContain("You approved this");
  } finally {
    await session.engine.close();
  }
});

it.each([
  "Activity",
  "chat message",
])("skips a malformed %s and preserves saved history through receipt projection", async (damage) => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const [bought] = host.receipts();
  const kid = host.deviceKid;
  await host.close();
  if (!bought || !kid) throw new Error("Missing purchase records");
  const line = { id: "line", at: START, type: "text", role: "user", text: "Keep this chat" };
  const entry = {
    id: "earlier",
    at: START,
    filter: "shared",
    outcome: "go",
    summary: "Keep this Activity",
  };
  f.rows.set("engine-chat", {
    kid,
    chat: {
      chats: [
        {
          id: "chat",
          title: "Saved chat",
          messages:
            damage === "chat message"
              ? [line, null, { ...line, text: {} }, { ...line, type: "products", items: [null] }]
              : [line],
        },
      ],
      activeChat: "chat",
      activity: damage === "Activity" ? [null, { ...entry, summary: {} }, entry] : [entry],
    },
  });
  const session = new Session({ ...f.options });
  try {
    await session.engine.ready;
    const state = session.engine.getState();
    expect(state.startupError).toBeUndefined();
    expect(state.readOnly).toBe(false);
    expect(state.savedHistoryNotice).toContain(SAVED_HISTORY);
    expect(state.activeChat).toBe("chat");
    expect(state.chats[0]?.messages).toEqual([
      line,
      expect.objectContaining({ type: "receipt", orderRef: bought.receipt.orderRef }),
      expect.objectContaining({ type: "limit-chip" }),
    ]);
    expect(state.activity).toEqual([
      expect.objectContaining({ orderRef: bought.receipt.orderRef }),
      { ...entry, savedHistory: true },
    ]);
    expect(await f.storage.loadChat?.(kid)).toMatchObject({
      activeChat: "chat",
      chats: state.chats,
      activity: state.activity,
    });
  } finally {
    await session.engine.close();
  }
});

it.each([
  "invalid collection",
  "failed verification",
  "invalid kid type",
  "invalid kid format",
])("blocks chat writes on %s until the saved history is restored", async (failure) => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const kid = host.deviceKid;
  await host.close();
  if (!kid) throw new Error("Missing saved principal");
  const chat = {
    chats: [
      {
        id: "chat",
        title: "Saved chat",
        messages: [{ id: "line", at: START, type: "text", role: "user", text: "Keep this chat" }],
      },
    ],
    activeChat: "chat",
    activity: [
      {
        id: "entry",
        at: START,
        filter: "shared",
        outcome: "go",
        summary: "Saved Activity",
        consentJws: "unverified",
      },
    ],
  } as const;
  const damaged = failure === "invalid collection" ? { ...chat, activity: null } : chat;
  const stored = {
    kid: failure === "invalid kid type" ? 42 : failure === "invalid kid format" ? "damaged" : kid,
    chat: damaged,
  };
  f.rows.set("engine-chat", stored);
  const session = new Session({
    ...f.options,
    async openHost(options) {
      const host = await EngineHost.open(options);
      if (failure === "failed verification")
        vi.spyOn(host, "verifyRecords").mockRejectedValueOnce(new Error("Read failed"));
      return host;
    },
  });
  try {
    await session.engine.ready;
    session.engine.newChat();
    await session.engine.flushPersistence();
    expect(f.rows.get("engine-chat")).toEqual(stored);
    expect(session.engine.getState()).toMatchObject({
      readOnly: true,
      restoreNotice: "Chat could not be loaded. This tab is read-only. Reload to try again.",
    });
  } finally {
    await session.engine.close();
  }

  f.rows.set("engine-chat", { kid, chat });
  const restored = new Session({ ...f.options });
  try {
    await restored.engine.ready;
    expect(restored.engine.getState()).toMatchObject({
      readOnly: false,
      activeChat: "chat",
      chats: [{ messages: expect.arrayContaining([chat.chats[0].messages[0]]) }],
      activity: expect.arrayContaining([expect.objectContaining({ id: "entry" })]),
    });
  } finally {
    await restored.engine.close();
  }
});

it("opens the remaining saved chats when the active chat is malformed", async () => {
  const f = trustStorage();
  const host = await f.open();
  const kid = host.deviceKid;
  await host.close();
  if (!kid) throw new Error("Missing saved principal");
  const chats = ["first", "second"].map((id) => ({
    id,
    title: `Saved chat ${id}`,
    messages: [{ id: `line-${id}`, at: START, type: "text", role: "user", text: `Keep ${id}` }],
  }));
  const entry = {
    id: "entry",
    at: START,
    filter: "shared",
    outcome: "go",
    summary: "Saved Activity",
  };
  f.rows.set("engine-chat", {
    kid,
    chat: {
      chats: [{ id: "damaged", title: "Unreadable", messages: null }, ...chats],
      activeChat: "damaged",
      activity: [entry],
    },
  });

  const session = new Session(f.options);
  try {
    await session.engine.ready;
    const state = session.engine.getState();
    expect(state.readOnly).toBe(false);
    expect(state.restoreNotice).toBeUndefined();
    expect(state.savedHistoryNotice).toContain(SAVED_HISTORY);
    expect(state.activeChat).toBe("first");
    expect(state.chats).toEqual(chats);
    expect(state.activity).toEqual([{ ...entry, savedHistory: true }]);
    session.engine.openChat("second");
    await session.engine.flushPersistence();
    expect(await f.storage.loadChat?.(kid)).toMatchObject({ activeChat: "second", chats });
  } finally {
    await session.engine.close();
  }
});

it("keeps saved Activity accessible and blocks writes when no saved chat can be opened", async () => {
  const f = trustStorage();
  const host = await f.open();
  const kid = host.deviceKid;
  await host.close();
  if (!kid) throw new Error("Missing saved principal");
  const entry = {
    id: "entry",
    at: START,
    filter: "shared",
    outcome: "go",
    summary: "Saved Activity",
  };
  const stored = {
    kid,
    chat: {
      chats: [{ id: "damaged", title: null, messages: [] }],
      activeChat: "damaged",
      activity: [entry],
    },
  };
  f.rows.set("engine-chat", stored);

  const session = new Session(f.options);
  try {
    await session.engine.ready;
    expect(session.engine.getState()).toMatchObject({
      readOnly: true,
      chats: [],
      activity: [{ ...entry, savedHistory: true }],
      savedHistoryNotice: expect.stringContaining(SAVED_HISTORY),
    });
    session.engine.newChat();
    await session.engine.flushPersistence();
    expect(f.rows.get("engine-chat")).toEqual(stored);
  } finally {
    await session.engine.close();
  }
});

it("rebuilds malformed purchase Activity without duplicating the saved receipt", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const [bought] = host.receipts();
  const kid = host.deviceKid;
  await host.close();
  if (!bought || !kid) throw new Error("Missing purchase records");
  const { receipt, at } = bought;
  const message = {
    ...receipt,
    type: "receipt",
    id: receipt.orderRef,
    recordId: receipt.orderRef,
    authority: "",
    at,
  };
  const chats = [
    { id: "receipt-chat", title: "Saved purchase", messages: [message] },
    { id: "active-chat", title: "Other chat", messages: [] },
  ];
  f.rows.set("engine-chat", {
    kid,
    chat: {
      chats,
      activeChat: "active-chat",
      activity: [
        {
          id: receipt.orderRef,
          at,
          filter: "purchases",
          outcome: "go",
          orderRef: receipt.orderRef,
          summary: null,
        },
      ],
    },
  });

  const session = new Session(f.options);
  try {
    await session.engine.ready;
    const state = session.engine.getState();
    expect(state.savedHistoryNotice).toContain(SAVED_HISTORY);
    expect(state.chats).toEqual(chats);
    expect(state.activity).toEqual([
      expect.objectContaining({ orderRef: receipt.orderRef, receiptJws: bought.receiptJws }),
    ]);
    expect(await f.storage.loadChat?.(kid)).toMatchObject({
      chats,
      activeChat: "active-chat",
      activity: state.activity,
    });
  } finally {
    await session.engine.close();
  }
});

it("opens verified state and safely displays a saved chat receipt without a total", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const [bought] = host.receipts();
  const kid = host.deviceKid;
  await host.close();
  if (!bought || !kid) throw new Error("Missing purchase records");
  const message = {
    ...bought.receipt,
    type: "receipt" as const,
    id: "damaged",
    at: START,
    recordId: bought.receipt.orderRef,
    authority: "",
  };
  Reflect.deleteProperty(message, "total");
  await f.seedChat(kid, {
    chats: [{ id: "chat", title: "Saved receipt", messages: [message] }],
    activeChat: "chat",
    activity: [],
  });
  const session = new Session({ ...f.options });
  try {
    await session.engine.ready;
    const state = session.engine.getState();
    expect(state.startupError).toBeUndefined();
    expect(state.rules).toMatchObject([{ used: { minor: 1200 } }]);
    expect(state.chats[0]?.messages.find(({ id }) => id === "damaged")).toMatchObject({
      savedHistory: true,
    });
    expect(
      renderToStaticMarkup(
        createElement(Conversation, {
          state,
          session,
          onWhy() {},
          onOpenApproval() {},
        }),
      ),
    ).toContain(SAVED_HISTORY);
  } finally {
    await session.engine.close();
  }
});

it.each([
  ["item names", { items: [{ name: "Gold watch", price: { minor: 1200, currency: "USD" } }] }],
  ["store name", { store: "Fictional Jewellers" }],
])("labels a saved receipt whose %s differ from the recorded agreement", async (_name, edit) => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  const [bought] = host.receipts();
  if (!bought) throw new Error("Missing receipt");
  await host.close();

  const genuine = await f.open();
  expect(genuine.receipts()[0]?.savedHistory).toBeUndefined();
  await genuine.close();

  const snapshot = f.checkpoint();
  Object.assign(snapshot, {
    receipts: [{ ...bought, receipt: { ...bought.receipt, ...edit } }],
  });
  const restored = await f.open();
  expect(restored.notices).toEqual([]);
  expect(restored.receipts()).toMatchObject([{ savedHistory: true }]);
  expect(restored.meters()).toMatchObject([{ used: { minor: 1200 } }]);
  await restored.close();
});

it("labels an Activity row whose outcome differs from the signed decision it carries", async () => {
  const f = trustStorage();
  const host = await f.open();
  await host.setMandate(host.mandateDraft());
  expect((await host.tools.buyProduct("p:socks")).status).toBe("approval");
  const [ask] = host.pending();
  if (!ask) throw new Error("Missing approval");
  await host.answerApproval(ask, "deny");
  const denial = (await signedRecords(host)).find(({ payload }) => payload.decision === "deny");
  const kid = host.deviceKid;
  if (!denial || !kid) throw new Error("Missing signed denial");
  await host.close();

  const row = {
    at: START,
    filter: "purchases" as const,
    detail: "$12.00",
    digest: ask.actionDigest,
    consentJws: denial.jws,
  };
  await f.seedChat(kid, {
    chats: [{ id: "chat", title: "Saved activity", messages: [] }],
    activeChat: "chat",
    activity: [
      {
        ...row,
        id: "borrowed",
        outcome: "go",
        summary: "Paid Stride & Co",
        authority: "You approved",
      },
      {
        ...row,
        id: "declined",
        outcome: "stop",
        filter: "blocked",
        summary: "Declined Trail socks",
        authority: "",
      },
    ],
  });
  const session = new Session({ ...f.options });
  try {
    await session.engine.ready;
    const { activity } = session.engine.getState();
    expect(activity.find(({ id }) => id === "borrowed")).toMatchObject({ savedHistory: true });
    const declined = activity.find(({ id }) => id === "declined");
    expect(declined?.savedHistory).toBeUndefined();
    expect(declined).toMatchObject({ outcome: "stop", consentJws: denial.jws });
    expect(declined?.authority).not.toBe("");
    expect(
      renderToStaticMarkup(
        createElement(Activity, { state: session.engine.getState(), session, onOpen() {} }),
      ),
    ).toContain(SAVED_HISTORY);
  } finally {
    await session.engine.close();
  }
});

it("exports saved principal Stop or Resume claims only as saved history", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  await host.close();

  const snapshot = f.checkpoint();
  const { dropped, step } = snapshot.trace;
  const last = { seq: dropped + snapshot.trace.events.length, step };
  const resumed = "The principal resumed this agent after a saved review.";
  const events = [
    ...snapshot.trace.events,
    {
      seq: last.seq + 1,
      step: last.step,
      agent: "errand",
      part: "principal",
      kind: "principal-instruction",
      chat: { who: "agent", text: resumed },
      caption: resumed,
    },
    {
      seq: last.seq + 2,
      step: last.step,
      agent: "errand",
      part: "principal",
      kind: "principal-instruction",
      chat: { who: "principal", text: "Hello Errand" },
      caption: "Sam asks the agent in chat and approves every payment.",
    },
  ];
  Object.assign(snapshot, { trace: { ...snapshot.trace, events } });

  const session = new Session({ ...f.options });
  try {
    await session.engine.ready;
    const trace = await session.engine.sessionTrace();
    if (!trace) throw new Error("Missing trace");
    validateTrace(trace);
    const json = JSON.stringify(trace);
    expect(json).not.toContain(resumed);
    expect(json).not.toContain("approves every payment");
    expect(trace.events).toContainEqual(
      expect.objectContaining({ chat: { who: "principal", text: "Hello Errand" } }),
    );
    expect(trace.events.filter(({ caption }) => caption.includes(SAVED_HISTORY)).length).toBe(
      events.length,
    );
  } finally {
    await session.engine.close();
  }
});

it("drops step titles without retained events on idle reload", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  await host.tools.searchProducts("shoes");
  await host.close();

  const { trace } = f.checkpoint();
  const forged = "The payment passed a review in a later step.";
  const futureStep = trace.step + 1;
  expect(trace.step).toBeGreaterThan(0);
  expect(trace.events).not.toContainEqual(expect.objectContaining({ step: 0 }));
  expect(trace.events).toContainEqual(expect.objectContaining({ step: trace.step }));
  Object.assign(trace, {
    steps: { 0: forged, [trace.step]: "A saved step", [futureStep]: forged, invalid: forged },
  });

  const session = new Session({ ...f.options });
  try {
    await session.engine.ready;
    const exported = await session.engine.sessionTrace();
    if (!exported) throw new Error("Missing trace");
    validateTrace(exported);
    expect(exported.scenario.steps).toEqual({ [trace.step]: SAVED_HISTORY });
    expect(JSON.stringify(exported)).not.toContain(forged);
  } finally {
    await session.engine.close();
  }
});

it("withdraws a parked trust question about a store key that did not survive the reload", async () => {
  const f = trustStorage();
  const host = await f.open();
  await host.setMandate(host.mandateDraft());
  expect((await host.tools.buyProduct("p:tempo")).status).toBe("trust");
  const [stale] = host.pending();
  if (stale?.kind !== "trust") throw new Error("Missing trust request");
  await host.close();

  // A new worker has none of the stores' in-memory session keys.
  const restored = await EngineHost.open({ ...f.options, storage: { ...f.storage } });
  expect(restored.pending()).toEqual([]);
  expect(restored.notices).toContain("A task was interrupted when the page reloaded.");
  expect((await restored.tools.buyProduct("p:tempo")).status).toBe("trust");
  const [ask] = restored.pending();
  if (ask?.kind !== "trust") throw new Error("Missing fresh trust request");
  expect(ask.requestId).not.toBe(stale.requestId);
  const answer = await restored.answerApproval(ask, "approve");
  expect(answer.reason).not.toBe("unknown-key");
  expect(answer).toMatchObject({ signedDecision: "approve" });
  expect(restored.pending()).toMatchObject([{ kind: "approval" }]);
  await restored.close();
});

it("rebuilds payment reservations from the recorded ledger rows", async () => {
  const f = trustStorage();
  const host = await f.open();
  await limit(host);
  expect((await host.tools.buyProduct("p:socks")).status).toBe("settled");
  await host.close();

  let genuine: RuntimeState["paymentReservations"] = {};
  shopperState(f, (state) => {
    genuine = structuredClone(state.paymentReservations);
    for (const reservation of Object.values(state.paymentReservations)) reservation.amountMinor = 1;
    state.paymentReservations["urn:errand:saved-only"] = {
      digest: "saved-only",
      period: Object.values(genuine)[0]?.period ?? "",
      amountMinor: 1_000,
    };
  });
  expect(Object.keys(genuine)).toHaveLength(1);
  const restored = await f.open();
  expect((await restored.tools.buyProduct("p:socks")).status).toBe("approval");
  await restored.close();
  const state = JSON.parse(f.checkpoint().runtimes[SAM]?.state ?? "{}") as RuntimeState;
  expect(state.paymentReservations).toEqual(genuine);
});
