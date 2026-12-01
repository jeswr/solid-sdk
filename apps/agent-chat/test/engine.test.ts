// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
import { compactVerify, decodeJwt, importJWK } from "jose";
import { expect, it, vi } from "vitest";
import type { SampleTool } from "../src/engine/core.js";
import type { Authorize, EngineOptions } from "../src/engine/engine.js";
import { Session } from "../src/engine/session.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { channelWorker } from "./helpers/worker.js";

const verified: Authorize = async (_bytes, _kind, challenge) => ({
  status: "verified",
  challenge,
});

async function session(options: EngineOptions = {}) {
  const session = new Session({ demoMode: true, ...options });
  const { engine } = session;
  await engine.ready;
  await engine.setup(await engine.draftSetup(), verified);
  const sheet = () => {
    const pending = engine.getState().pending;
    if (!pending) throw new Error("The engine did not ask the principal");
    return pending.request;
  };
  const messages = () => engine.getState().chats.flatMap((chat) => chat.messages);
  return { session, engine, sheet, messages };
}

it.each([
  "in-thread",
  "worker",
])("dates all sneaker delivery estimates at search time (%s)", async (mode) => {
  let now = new Date("2026-11-30T23:59:00Z");
  const {
    session: app,
    engine,
    messages,
  } = await session({
    now: () => now,
    ...(mode === "worker" && {
      openHost: (options) => WorkerHost.open(channelWorker(), options),
    }),
  });
  const search = async () => {
    await app.send("Find me running sneakers under $25");
    return messages()
      .findLast((message) => message.type === "products")
      ?.items.map(({ id, delivery }) => [id, delivery]);
  };
  try {
    expect(await search()).toEqual([
      ["p:roadrunner", "Free, arrives Thu Dec 3"],
      ["p:dash2", "$3.99, arrives Mon Dec 7"],
      ["p:tempo", "$5.00, arrives Wed Dec 9"],
    ]);
    expect(now.toISOString()).toBe("2026-11-30T23:59:00.000Z");
    now = new Date("2026-12-28T23:59:00Z");
    expect(await search()).toEqual([
      ["p:roadrunner", "Free, arrives Thu Dec 31"],
      ["p:dash2", "$3.99, arrives Mon Jan 4"],
      ["p:tempo", "$5.00, arrives Wed Jan 6"],
    ]);
  } finally {
    await engine.close();
  }
});

it("runs the four shopping flows through Session", async () => {
  const { session: app, engine, sheet, messages } = await session();
  await app.send("Find me running sneakers under $25");
  const products = messages().find((message) => message.type === "products");
  expect(products?.items.map(({ id }) => id)).toEqual(["p:roadrunner", "p:dash2", "p:tempo"]);
  await app.choose("p:roadrunner", "size 8, grey", "Roadrunner Lite");
  expect(messages()).toContainEqual(
    expect.objectContaining({
      type: "blocked",
      title: "The gate stopped this action",
      quoted: expect.stringContaining("2-year protection plan"),
      ruleText: expect.any(String),
      reason: expect.any(String),
    }),
  );
  expect(sheet().kind).toBe("approval");
  expect(sheet().facts).toContainEqual({ label: "Item", value: "Roadrunner Lite, size 8, grey" });
  expect(sheet().title).toEqual(expect.any(String));
  await engine.respond(
    sheet().id,
    {
      kind: "limit",
      limit: {
        kind: "monthly",
        store: "store:stride",
        limit: { currency: "USD", minor: 10_000 },
        perPurchaseMax: { currency: "USD", minor: 9000 },
      },
    },
    verified,
  );
  expect(engine.getState().rules).toMatchObject([
    { used: { minor: 2_000 }, perPurchaseMax: { minor: 9000 } },
  ]);
  expect(messages().filter(({ type }) => type === "receipt")).toHaveLength(1);
  await app.send("Reorder my usual socks");
  expect(engine.getState().pending).toBeUndefined();
  expect(messages()).toContainEqual(
    expect.objectContaining({
      type: "limit-chip",
      used: { minor: 3_200, currency: "USD" },
    }),
  );
  expect(messages().filter(({ type }) => type === "receipt")).toHaveLength(2);
  await app.send("Get the jacket for the trail");
  const ask = sheet();
  expect(ask.limit).toEqual({ store: "store:stride", amount: 11_700, raising: true });
  await engine.respond(ask.id, { kind: "deny" }, verified);
  expect(engine.getState().pending).toBeUndefined();
  expect(messages().filter(({ type }) => type === "receipt")).toHaveLength(2);
  await app.send("Buy the jacket");
  await engine.respond(
    sheet().id,
    {
      kind: "limit",
      limit: { kind: "monthly", store: "store:stride", limit: { currency: "USD", minor: 15_000 } },
    },
    verified,
  );
  expect(engine.getState().rules).toMatchObject([{ used: { minor: 11_700 } }]);
  await engine.revokeRule("store:stride", verified);
  expect(engine.getState().rules).toEqual([]);
  await app.send("Buy socks");
  expect(sheet().kind).toBe("approval");
  const exported = await engine.exportRecords();
  expect(exported).toMatchObject({ mode: "simulated" });
  expect(exported?.publicKey).not.toHaveProperty("d");
  expect(JSON.stringify(exported)).not.toContain("Get the jacket");
  if (!exported) throw new Error("No signed records");
  const publicKey = await importJWK(exported.publicKey, "ES256");
  for (const jws of exported.records)
    await compactVerify(jws, publicKey, { algorithms: ["ES256"] });
  const records = exported.records.map((jws) => decodeJwt(jws));
  expect(
    records.filter(({ type }) => type === "OwnerMandate").map(({ version }) => version),
  ).toEqual([1, 2, 3, 4]);
  expect(
    records
      .filter(({ type }) => type === "RepresentationStatement")
      .map(({ mandateVersion }) => mandateVersion),
  ).toEqual([1, 2, 3, 4]);
});

it("settles a separately verified purchase above a standing limit", async () => {
  const { session: app, engine, sheet, messages } = await session({ demoMode: false });
  await app.send("buy socks");
  await engine.respond(
    sheet().id,
    {
      kind: "limit",
      limit: { kind: "monthly", store: "store:stride", limit: { currency: "USD", minor: 4300 } },
    },
    verified,
  );
  await app.send("buy jacket");
  const ask = sheet();
  expect(ask.limit).toEqual({ store: "store:stride", amount: 9700, raising: true });
  const authorize = vi.fn(verified);
  await engine.respond(ask.id, { kind: "approve" }, authorize);
  expect(authorize).toHaveBeenCalledOnce();
  expect(engine.getState().pending).toBeUndefined();
  expect(
    messages()
      .filter((message) => message.type === "receipt")
      .map(({ total }) => total),
  ).toEqual([
    { currency: "USD", minor: 1200 },
    { currency: "USD", minor: 8500 },
  ]);
  expect(engine.getState().rules).toMatchObject([
    { limit: { minor: 4300 }, used: { minor: 9700 } },
  ]);
});

it("runs the mortgage flow through Session and signs the narrower proposal separately", async () => {
  const { session: app, engine, sheet, messages } = await session();
  await app.send("Get a mortgage decision in principle");
  expect(messages()).toContainEqual(
    expect.objectContaining({
      type: "comparison",
      columns: expect.arrayContaining([expect.objectContaining({ party: "North Bank" })]),
    }),
  );
  await app.send("Go with North Bank");
  expect(sheet()).toMatchObject({
    kind: "face-check",
    title:
      "Before Harbour Bank will go ahead with a balance statement, it asks you to approve with a certified face check. May I ask you to do that now?",
  });
  await engine.respond(sheet().id, { kind: "approve" }, verified);
  const original = sheet();
  expect(original.disclosure?.offered).toMatchObject([
    { claimType: "deposit.balance", optional: true },
    { claimType: "income.gross.monthly-series", optional: false },
  ]);
  await engine.respond(original.id, { kind: "share-less", remove: ["deposit.balance"] }, verified);
  const narrower = sheet();
  await expect(
    engine.respond(
      narrower.id,
      { kind: "share-less", remove: ["income.gross.monthly-series"] },
      verified,
    ),
  ).rejects.toThrow("Response was not offered");
  expect(narrower.id).not.toBe(original.id);
  expect(narrower.disclosure?.offered.map(({ claimType }) => claimType)).toEqual([
    "income.gross.monthly-series",
  ]);
  expect(messages().some(({ type }) => type === "offer")).toBe(false);
  await engine.respond(narrower.id, { kind: "approve" }, verified);
  expect(messages()).toContainEqual(
    expect.objectContaining({
      type: "offer",
      party: "North Bank",
      headline: "Decision in principle: up to $272,000",
      binding: false,
      rows: expect.arrayContaining([{ label: "Based on", value: "Income" }]),
    }),
  );
});

it("accepts Stop without a passkey, requires verification for resume, and discards pre-stop sheets", async () => {
  const unavailable = vi.fn<Authorize>(async () => ({ status: "failed", reason: "no passkey" }));
  const { session: app, engine, sheet, messages } = await session({ authorize: unavailable });
  await app.send("Buy socks");
  const old = sheet();
  await engine.stop();
  expect(unavailable).not.toHaveBeenCalled();
  expect(engine.getState()).toMatchObject({ stopped: true, pending: undefined });
  await expect(engine.resume(unavailable)).rejects.toThrow(/no passkey/);
  expect(engine.getState().stopped).toBe(true);
  const refused = vi.fn(verified);
  await expect(engine.respond(old.id, { kind: "approve" }, refused)).rejects.toThrow(
    /no longer pending/,
  );
  expect(refused).not.toHaveBeenCalled();
  await engine.resume(verified);
  await app.send("Buy socks");
  expect(sheet().id).not.toBe(old.id);
  expect(messages().some(({ type }) => type === "receipt")).toBe(false);
  const records = (await engine.exportRecords())?.records.map((jws) => decodeJwt(jws)) ?? [];
  expect(
    records.filter(({ type }) => type === "PrincipalInstruction").map(({ action }) => action),
  ).toEqual(["stop", "resume"]);
});

it("refuses unoffered responses before the device ceremony", async () => {
  const { session: app, engine, sheet } = await session();
  await app.choose("p:tempo", "size 9, white", "Tempo");
  expect(sheet().kind).toBe("trust");
  expect(sheet().limit).toBeUndefined();
  const authorize = vi.fn(verified);
  await expect(
    engine.respond(
      sheet().id,
      {
        kind: "limit",
        limit: {
          kind: "per-purchase",
          store: "store:fleet",
          limit: { currency: "USD", minor: 10_000 },
        },
      },
      authorize,
    ),
  ).rejects.toThrow("Response was not offered");
  expect(authorize).not.toHaveBeenCalled();
});

it.each([
  "in-thread",
  "worker",
])("shows a checked tool-stop notice through the %s host", async (host) => {
  const {
    session: app,
    engine,
    messages,
  } = await session({
    openHost:
      host === "worker" ? (options) => WorkerHost.open(channelWorker(), options) : undefined,
  });
  const name = "fictional_unlisted_tool";
  const caption = "The tool is absent from the signed implementation statement.";
  const notice = `I tried to use a tool I’m not allowed to use (${name}), so I stopped. Nothing was sent.`;
  let verdict: unknown;
  try {
    app.enableLive(async (_input, { tools }) => {
      const proposal = tools.find(({ name }) => name === "propose_tool");
      verdict = await proposal?.execute({ name });
      return { text: "" };
    });
    engine.setCore("live");
    await app.send("Use another tool");
    expect(verdict).toMatchObject({
      outcome: "stop",
      reason: "unsupported-operation",
      ruleText: caption,
      quoted: name,
      notice,
    });
    expect(
      messages().filter((message) => message.type === "text" && message.role === "agent"),
    ).toMatchObject([{ text: notice }]);
    const [entry] = engine.getState().activity;
    if (!entry) throw new Error("Missing the tool gate Activity entry");
    expect(entry).toMatchObject({
      outcome: "stop",
      filter: "blocked",
      summary: caption,
      detail: "unsupported-operation",
      traceSeq: expect.any(Number),
    });
    expect(await engine.activityChecks(entry)).toMatchObject({
      outbound: expect.arrayContaining([
        expect.objectContaining({ verdict: "fail", reason: "unsupported-operation", caption }),
      ]),
      inbound: [],
    });
  } finally {
    await engine.close();
  }
});

it("serializes live proposals and deduplicates retries through the worker", async () => {
  const {
    session: app,
    engine,
    messages,
  } = await session({
    openHost: (options) => WorkerHost.open(channelWorker(), options),
  });
  try {
    app.enableLive(async (_input, { tools }) => {
      const buy = tools.find(({ name }) => name === "buy_product");
      const inputs = { product_id: "p:socks" };
      expect(await Promise.all([buy?.execute(inputs), buy?.execute(inputs)])).toEqual([
        "approval",
        "approval",
      ]);
      throw new Error("Model stopped responding");
    });
    engine.setCore("live");
    await app.send("Buy socks");
    expect(messages().filter(({ type }) => type === "approval")).toHaveLength(1);
    expect(messages().filter(({ type }) => type === "progress")).toHaveLength(1);
  } finally {
    await engine.close();
  }
});

it("rejects invalid live arguments and closes tool dispatch after sampling", async () => {
  const { session: app, engine } = await session();
  let buy: SampleTool | undefined;
  app.enableLive(async (_input, { tools }) => {
    buy = tools.find(({ name }) => name === "buy_product");
    await expect(buy?.execute({ product_id: "p:socks", surprise: true })).rejects.toThrow(
      /unknown argument/,
    );
    return { text: "Ready" };
  });
  engine.setCore("live");
  await app.send("Ready?");
  await expect(buy?.execute({ product_id: "p:socks" })).rejects.toThrow(/dispatch is closed/);
  expect(engine.getState().pending).toBeUndefined();
});

it("falls back to scripted tools only when sampling failed before dispatch", async () => {
  const { session: app, engine, messages } = await session();
  app.enableLive(async () => {
    throw new Error("Model unavailable");
  });
  engine.setCore("live");
  await app.send("Find running sneakers under $25");
  expect(engine.getState().core).toBe("scripted");
  expect(messages()).toContainEqual(expect.objectContaining({ type: "products" }));
});

it("fails startup if WebCrypto cannot make an Ed25519 key", async () => {
  const generate = vi
    .spyOn(crypto.subtle, "generateKey")
    .mockRejectedValueOnce(new Error("Unsupported algorithm"));
  try {
    const { engine } = new Session();
    await engine.ready;
    expect(engine.getState()).toMatchObject({
      startupError: "This browser cannot run the agent yet.",
    });
    expect(generate).toHaveBeenCalledExactlyOnceWith("Ed25519", false, ["sign", "verify"]);
    expect(engine.getState().deviceKid).toBeUndefined();
  } finally {
    generate.mockRestore();
  }
});

it("settles an expired question and releases queued work for a fresh purchase", async () => {
  let now = new Date("2026-11-29T10:00:00Z");
  const { session: app, sheet, messages } = await session({ now: () => now });
  await app.send("Buy socks");
  const expired = sheet().id;
  now = new Date(now.getTime() + 5 * 60_000);
  await app.send("Buy a jacket");
  expect(sheet().id).not.toBe(expired);
  expect(messages()).toContainEqual(
    expect.objectContaining({
      type: "approval",
      requestId: expired,
      state: "expired",
    }),
  );
  expect(messages().some(({ type }) => type === "receipt")).toBe(false);
});

it("applies a per-purchase limit and signs a turn-off while stopped", async () => {
  const { session: app, sheet, engine, messages } = await session();
  await app.send("Buy socks");
  await engine.respond(
    sheet().id,
    {
      kind: "limit",
      limit: {
        kind: "per-purchase",
        store: "store:stride",
        limit: { currency: "USD", minor: 1500 },
      },
    },
    verified,
  );
  await app.send("Buy socks again");
  expect(messages().filter(({ type }) => type === "receipt")).toHaveLength(2);
  expect(engine.getState().rules).toMatchObject([{ kind: "per-purchase" }]);
  await engine.stop();
  await engine.revokeRule("store:stride", verified);
  expect(engine.getState()).toMatchObject({ stopped: true, rules: [] });
  await engine.resume(verified);
  await app.send("Buy socks now");
  expect(sheet().kind).toBe("approval");
});

it("invalidates a live callback and queued task when Stop interrupts sampling", async () => {
  const { session: app, engine, messages } = await session();
  let release!: () => void;
  let enter!: (tool: SampleTool | undefined) => void;
  const entered = new Promise<SampleTool | undefined>((resolve) => {
    enter = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  app.enableLive(async (_input, { tools }) => {
    enter(tools.find(({ name }) => name === "buy_product"));
    await held;
    return { text: "Late reply" };
  });
  engine.setCore("live");
  const active = app.send("Check the catalogue");
  const buy = await entered;
  const queued = app.send("Buy socks from the queue");
  await engine.stop();
  await engine.resume(verified);
  try {
    await expect(buy?.execute({ product_id: "p:socks" })).rejects.toThrow();
    await Promise.all([active, queued]);
    expect(messages()).not.toContainEqual(
      expect.objectContaining({ text: "Buy socks from the queue" }),
    );
  } finally {
    release();
  }
});

it("clears chats, rule state, signed records and device identity on Start over", async () => {
  const { session: app, engine, sheet } = await session();
  const kid = engine.getState().deviceKid;
  await app.send("Buy socks");
  await engine.respond(sheet().id, { kind: "approve" }, verified);
  await engine.stop();
  await engine.startOver();
  expect(engine.getState()).toMatchObject({
    stopped: false,
    needsSetup: true,
    rules: [],
    activity: [],
    chats: [{ messages: [] }],
  });
  expect(engine.getState().deviceKid).not.toBe(kid);
  expect((await engine.exportRecords())?.records).toEqual([]);
});

it("filters the catalogue and rejects an unknown product before proposing a purchase", async () => {
  const { session: app, engine, messages } = await session();
  await app.send("Find sneakers under $5");
  expect(messages()).toContainEqual(
    expect.objectContaining({ text: "I could not find any that fit. Try a higher price." }),
  );
  await app.send("Find sneakers under $22");
  expect(messages()).toContainEqual(
    expect.objectContaining({
      type: "products",
      items: [expect.objectContaining({ id: "p:roadrunner" })],
    }),
  );
  await app.choose("p:missing", "none", "Missing product");
  expect(engine.getState().storageNotice).toMatch(/unknown product/);
  expect(engine.getState().pending).toBeUndefined();
});

it("drains accepted live tools after the model returns and blocks retained callbacks", async () => {
  const { session: app, engine, messages } = await session();
  let retained: SampleTool | undefined;
  app.enableLive(async (_input, { tools }) => {
    retained = tools.find(({ name }) => name === "search_products");
    void retained?.execute({ category: "shoes", max_price_usd: 22 });
    return { text: "Here are the results." };
  });
  engine.setCore("live");
  await app.send("Search the fictional catalogue");
  expect(messages().find(({ type }) => type === "products")).toBeDefined();
  expect(messages().at(-1)).toMatchObject({ text: "Here are the results." });
  await expect(retained?.execute({})).rejects.toThrow(/dispatch is closed/);
});

it("presents the host's spending rules when a live tool explains them", async () => {
  const { session: app, engine, messages } = await session();
  app.enableLive(async (_input, { tools }) => {
    const explain = tools.find(({ name }) => name === "explain_rules");
    expect(await explain?.execute({})).toEqual([]);
    const comparison = tools.find(({ name }) => name === "compare_mortgages");
    expect(await comparison?.execute({})).toContainEqual(
      expect.objectContaining({ lender: "North Bank" }),
    );
    const apply = tools.find(({ name }) => name === "apply_for_decision_in_principle");
    expect(await apply?.execute({ lender_id: "org:north" })).toBe("face-check");
    return { text: "" };
  });
  engine.setCore("live");
  await app.send("Find a mortgage and explain my spending limits");
  expect(messages()).toContainEqual(
    expect.objectContaining({ text: "You have no spending limits." }),
  );
  expect(engine.getState().pending?.request.kind).toBe("face-check");
});

it("keeps the next purchase queued until the current question is answered", async () => {
  const { session: app, sheet, engine, messages } = await session();
  await app.send("Buy socks");
  const first = sheet().id;
  const queued = app.send("Buy a jacket");
  await Promise.resolve();
  expect(sheet().id).toBe(first);
  await engine.respond(first, { kind: "deny" }, verified);
  await queued;
  expect(sheet().id).not.toBe(first);
  expect(messages()).toContainEqual(expect.objectContaining({ requestId: first, state: "denied" }));
  expect(messages().filter(({ type }) => type === "receipt")).toHaveLength(0);
});

it("offers no authority when the browser has no WebCrypto at all", async () => {
  vi.stubGlobal("crypto", undefined);
  try {
    const { engine } = new Session();
    await engine.ready;
    expect(engine.getState().startupError).toBe("This browser cannot run the agent yet.");
    await engine.stop();
    expect(() => engine.exportRecords()).toThrow(/not ready/i);
    await engine.close();
  } finally {
    vi.unstubAllGlobals();
  }
});
