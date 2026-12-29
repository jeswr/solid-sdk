// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
// AUTHORED-BY Claude Opus 5.5 (L1 train 1: trust question text follows IE-11)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { AgentRuntime, TraceRecorder } from "@jeswr/agent-reference/host";
import {
  base64url,
  CompactSign,
  calculateJwkThumbprint,
  decodeJwt,
  exportJWK,
  generateKeyPair,
} from "jose";
import { describe, expect, it, vi } from "vitest";
import { EngineHost, type PrincipalSignKind } from "../src/engine/host/index.js";
import { changeMandate, PURPOSE, readMeters } from "../src/engine/host/mandate.js";
import * as passkey from "../src/ui/passkey.js";

async function signer() {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const publicJwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint(publicJwk);
  return {
    publicKey: publicJwk,
    sign: vi.fn((bytes: Uint8Array, kind: PrincipalSignKind) =>
      new CompactSign(bytes).setProtectedHeader({ alg: "ES256", kid, typ: kind }).sign(privateKey),
    ),
  };
}

const month = "2026-11-29T10:00:00.000Z";
async function session() {
  let at = month;
  const principal = await signer();
  const host = await EngineHost.create({
    ...principal,
    now: () => new Date(at),
    commit: "test",
    demoMode: true,
  });
  await host.setMandate(host.mandateDraft());
  return { host, principal, advance: (date: string) => (at = date) };
}

const socks = "p:socks";
const jacket = "p:stormshell";
const fleet = "p:tempo";
const stride = "store:stride";

it("reports a waiting checkout invoice without starting payment", async () => {
  const { host } = await session();
  const invoice = vi.spyOn(AgentRuntime.prototype, "invokeUnderAgreement").mockResolvedValueOnce({
    disposition: "pending-agreement",
    outbound: [],
    decisions: [],
  });
  try {
    expect(await host.tools.buyProduct(socks)).toEqual({ status: "waiting" });
    expect(invoice).toHaveBeenCalledOnce();
    expect(host.pending()).toEqual([]);
  } finally {
    invoice.mockRestore();
  }
});

async function limit(host: EngineHost, minor: number, store = stride, perPurchaseMax?: number) {
  const draft = host.mandateDraft({
    store,
    kind: "monthly",
    limit: { minor, currency: "USD" },
    ...(perPurchaseMax === undefined
      ? {}
      : {
          perPurchaseMax: { minor: perPurchaseMax, currency: "USD" },
        }),
  });
  return host.setMandate(draft);
}

async function answer(
  host: EngineHost,
  principal: Awaited<ReturnType<typeof signer>>,
  decision: "approve" | "deny",
) {
  const [ask] = host.pending();
  if (!ask) throw new Error("Expected a pending question");
  const jws = await principal.sign(
    new TextEncoder().encode(JSON.stringify(host.approvalDraft(ask, decision))),
    "awp-approval+jws",
  );
  return { result: await host.answer(ask, jws), ask, jws };
}

async function outline(host: EngineHost) {
  return (await host.trace()).events.map(({ agent, part, kind, check, verdict, outcome, reason }) =>
    [agent, part, kind, check, verdict, outcome, reason].join(" | "),
  );
}

async function paymentMessages(host: EngineHost) {
  return (await host.trace()).events.filter(
    (event) =>
      event.kind === "message-out" &&
      event.settlement?.objects.some(({ name }) => name === "Payment order"),
  );
}

function validateTrace(trace: Awaited<ReturnType<EngineHost["trace"]>>) {
  // Reuse the workspace's installed JSON Schema validator without adding an app dependency.
  const require = createRequire(
    new URL("../../../packages/solid-mcp/package.json", import.meta.url),
  );
  const { default: Ajv2020 } = require("ajv/dist/2020");
  const schema = JSON.parse(
    readFileSync(
      new URL("../../../packages/agent-reference/schemas/agent-trace.schema.json", import.meta.url),
      "utf8",
    ),
  );
  const validate = new Ajv2020({ strict: false }).compile(schema);
  expect(validate(trace), JSON.stringify(validate.errors)).toBe(true);
  expect(JSON.stringify(trace)).not.toMatch(/"d"\s*:/);
}

// The engine flows here took up to 90 s on a slow shared CI runner; see vitest.config.ts.
describe("headless shopping", { timeout: 300_000 }, () => {
  it("searches, explains the rules and pays for socks within a signed store limit", async () => {
    const { host } = await session();
    expect((await host.tools.searchProducts("shoes")).map(({ id }) => id)).toContain(socks);
    expect(await host.tools.searchProducts("unknown product")).toEqual([]);
    await limit(host, 5000);
    expect(await host.tools.explainRules()).toMatchObject([{ store: stride, kind: "monthly" }]);
    await host.tools.buyProduct(socks);
    expect(host.pending()).toEqual([]);
    expect(await paymentMessages(host)).toHaveLength(1);
    expect(await host.tools.explainRules()).toMatchObject([
      { store: stride, used: { minor: 1200 }, remaining: { minor: 3800 } },
    ]);
    validateTrace(await host.trace());
    expect(await outline(host)).toMatchSnapshot();
  });

  it("holds the jacket for approval and honours a denial without sending payment", async () => {
    const { host, principal } = await session();
    await limit(host, 5000);
    await host.tools.buyProduct(jacket);
    expect(await paymentMessages(host)).toHaveLength(0);
    expect(await outline(host)).toContain(
      "errand | outbound-gate | check | P5 | pass |  | within-mandate",
    );
    expect(await outline(host)).toContain(
      "errand | outbound-gate | check | P6 | ask-principal |  | approval-required",
    );
    const { result, ask } = await answer(host, principal, "deny");
    expect(ask).toMatchObject({ kind: "approval" });
    const trace = await host.trace();
    const question = trace.events.find(({ kind }) => kind === "ask-principal");
    expect(ask).toMatchObject({
      actionDigest: question?.actionDigest,
      chatText: question?.chat?.text,
      ruleText: expect.stringContaining("Stride"),
    });
    expect(ask.ruleText).toBe(question?.rule?.text);
    expect(result.outbound).toEqual([]);
    expect(await outline(host)).toContain(
      "errand | outbound-gate | check | P6 | fail |  | approval-denied",
    );
    expect(await paymentMessages(host)).toHaveLength(0);
    expect(await outline(host)).toMatchSnapshot();
  });

  it("settles one exact approved order without re-entering a runtime", {
    timeout: 300_000,
  }, async () => {
    const { host, principal } = await session();
    await host.tools.searchProducts("clothing");
    await limit(host, 10_000, stride, 5000);
    await host.tools.explainRules();
    await host.tools.buyProduct(jacket);
    const { ask, jws } = await answer(host, principal, "approve");
    expect(await paymentMessages(host)).toHaveLength(1);
    const settledTrace = await host.trace();
    expect(await outline(host)).toContain(
      "errand | outbound-gate | check | P6 | pass |  | approval-given",
    );
    expect(
      settledTrace.events.some(
        ({ agent, check, verdict }) =>
          agent === "errand" && check === "receipt" && verdict === "pass",
      ),
    ).toBe(true);
    validateTrace(settledTrace);
    expect(host.pending()).toEqual([]);
    expect(await host.answer(ask, jws)).toMatchObject({
      reason: "approval-denied",
      detail: "approval already used",
      outbound: [],
    });

    await host.tools.buyProduct(jacket);
    const [second] = host.pending();
    if (!second) throw new Error("Expected another question");
    const unused = await principal.sign(
      new TextEncoder().encode(JSON.stringify(host.approvalDraft(second, "approve"))),
      "awp-approval+jws",
    );
    await answer(host, principal, "deny");
    await host.tools.buyProduct(jacket);
    const [third] = host.pending();
    if (!third) throw new Error("Expected another question");
    expect(third.actionDigest).not.toBe(second.actionDigest);
    expect(await host.answer(third, unused)).toMatchObject({
      reason: "approval-denied",
      detail: "no action is waiting with this digest",
      outbound: [],
    });
    expect(await paymentMessages(host)).toHaveLength(1);
    expect(await host.tools.explainRules()).toMatchObject([
      { store: stride, used: { minor: 8500 }, remaining: { minor: 1500 } },
    ]);
    expect(await outline(host)).toMatchSnapshot();
  });

  it("pays for the same jacket without another ask after a signed raise", async () => {
    const { host, principal } = await session();
    await limit(host, 5000);
    await host.tools.buyProduct(jacket);
    await answer(host, principal, "deny");
    await limit(host, 10_000);
    expect(await host.tools.explainRules()).toMatchObject([{ limit: { minor: 10_000 } }]);
    await host.tools.buyProduct(jacket);
    expect(host.pending()).toEqual([]);
    expect(await paymentMessages(host)).toHaveLength(1);
    validateTrace(await host.trace());
    expect(await outline(host)).toMatchSnapshot();
  });

  it("asks about Fleet first and honours a refusal", async () => {
    const { host, principal } = await session();
    await host.tools.buyProduct(fleet);
    expect(host.pending()).toMatchObject([{ kind: "trust", intent: { party: "store:fleet" } }]);
    expect(await paymentMessages(host)).toHaveLength(0);
    const { result, ask } = await answer(host, principal, "deny");
    const question = (await host.trace()).events.find(({ kind }) => kind === "ask-principal");
    // IE-11: the trust question names the claimed party by its label and the key by a short
    // fingerprint; the request digest travels as the ask's actionDigest, not in the text.
    expect(ask.actionDigest).toBe(question?.actionDigest);
    expect(ask.chatText).toBe(question?.chat?.text);
    expect(ask.chatText).toMatch(
      /^A sender who claims to act for Fleet Foot Market presented a new key \(…/,
    );
    expect(ask.chatText).not.toContain(ask.actionDigest);
    expect(ask.chatText).not.toContain("store:fleet");
    expect(ask.ruleText).toBe("The sender's key is in no own list accepted for this purpose.");
    expect(ask.ruleText).toBe(question?.rule?.text);
    expect(result).toMatchObject({
      reason: "approval-denied",
      outbound: [],
      signedDecision: "deny",
    });
    expect(await paymentMessages(host)).toHaveLength(0);
    validateTrace(await host.trace());
    expect(await outline(host)).toMatchSnapshot();
  });

  it("continues the held Fleet checkout after a signed trust answer", async () => {
    const { host, principal } = await session();
    await host.tools.buyProduct(fleet);
    const { result } = await answer(host, principal, "approve");
    expect(result.admitted).toBe(true);
    expect(host.pending()).toMatchObject([
      { kind: "approval", intent: { parameters: { payee: "store:fleet" } } },
    ]);
    expect(await paymentMessages(host)).toHaveLength(0);
  });

  it("reaches Peak through the retail register", async () => {
    const { host } = await session();
    await host.tools.buyProduct("p:dash2");
    const { events } = await host.trace();
    expect(host.pending(), (await outline(host)).join("\n")).toMatchObject([{ kind: "approval" }]);
    const firstInbound = events.findIndex(
      ({ agent, kind }) => agent === "errand" && kind === "message-in",
    );
    expect(firstInbound).toBeGreaterThanOrEqual(0);
    const firstAdmission = events
      .slice(firstInbound + 1)
      .findIndex(
        ({ agent, part, kind }) =>
          agent === "errand" && part === "inbound-gate" && kind === "decision",
      );
    expect(firstAdmission).toBeGreaterThanOrEqual(0);
    expect(events[firstInbound + 1 + firstAdmission]).toMatchObject({ outcome: "admit" });
    expect(events.slice(firstInbound + 1, firstInbound + 1 + firstAdmission)).toContainEqual(
      expect.objectContaining({
        agent: "errand",
        part: "inbound-gate",
        check: "source",
        verdict: "pass",
        resolution: expect.objectContaining({
          path: expect.arrayContaining([
            expect.objectContaining({ kind: "register", at: "Registered merchants" }),
          ]),
        }),
      }),
    );
    expect(
      (await host.trace()).events.some(
        (event) =>
          event.agent === "errand" &&
          event.check === "recipient" &&
          event.resolution?.path.some(
            ({ kind, at }) => kind === "register" && at === "Registered merchants",
          ),
      ),
    ).toBe(true);
  });

  it("uses the recorded check rule as a fallback and shows chat alone for a ruleless ask", async () => {
    const { host } = await session();
    await host.tools.buyProduct(socks);
    let stripCheckRule = false;
    const events = TraceRecorder.prototype.events;
    const spy = vi.spyOn(TraceRecorder.prototype, "events").mockImplementation(function (
      this: TraceRecorder,
    ) {
      return events.call(this).map((event) => {
        if (
          event.kind !== "ask-principal" &&
          (!stripCheckRule || event.check !== "limits-approval")
        )
          return event;
        const { rule: _rule, ...question } = event;
        return question;
      });
    });
    try {
      const [ask] = host.pending();
      const trace = (await host.trace()).events;
      const question = trace.find(({ kind }) => kind === "ask-principal");
      const check = trace.find(
        (event) =>
          event.check === "limits-approval" &&
          event.verdict === "ask-principal" &&
          event.actionDigest === question?.actionDigest,
      );
      expect(question?.chat?.text).toBeDefined();
      expect(check?.rule?.text).toBeDefined();
      expect(ask).toMatchObject({ chatText: question?.chat?.text, ruleText: check?.rule?.text });

      stripCheckRule = true;
      const [rulelessAsk] = host.pending();
      expect(rulelessAsk).toMatchObject({ chatText: question?.chat?.text });
      expect(rulelessAsk).not.toHaveProperty("ruleText");
    } finally {
      spy.mockRestore();
    }
  });

  it("passes an expired approval refusal through without sending a payment", async () => {
    const { host, principal, advance } = await session();
    await host.tools.buyProduct(socks);
    const [ask] = host.pending();
    if (!ask) throw new Error("Expected an approval");
    const draft = host.approvalDraft(ask, "approve");
    const signature = await principal.sign(
      new TextEncoder().encode(JSON.stringify(draft)),
      "awp-approval+jws",
    );
    advance(draft.validUntil);
    expect(await host.answer(ask, signature)).toMatchObject({
      reason: "approval-denied",
      detail: "approval expired",
      outbound: [],
    });
    expect(await paymentMessages(host)).toHaveLength(0);
  });

  it("requires the signer to return the exact initial mandate draft", async () => {
    const principal = await signer();
    const host = await EngineHost.create({
      ...principal,
      now: () => new Date(month),
      commit: "test",
      demoMode: true,
      sign(bytes, kind) {
        const payload = new TextDecoder().decode(bytes);
        bytes.set(new TextEncoder().encode(payload.replace('"version":1', '"version":2')));
        return principal.sign(bytes, kind);
      },
    });
    await expect(host.setMandate(host.mandateDraft())).rejects.toThrow(
      "The signature must cover the exact mandate draft",
    );
  });

  it("keeps the active rule after a foreign signature and removes it with a signed version", async () => {
    const { host, principal } = await session();
    await limit(host, 3000);
    const foreign = await signer();
    principal.sign.mockImplementationOnce(foreign.sign);
    await expect(limit(host, 10_000)).rejects.toThrow();
    expect(await host.tools.explainRules()).toMatchObject([
      { limit: { minor: 3000 }, used: { minor: 0 }, remaining: { minor: 3000 } },
    ]);
    const draft = host.mandateDraft({ store: stride, kind: "off" });
    expect(draft.mandate.version).toBe(3);
    await host.setMandate(draft);
    expect(await host.tools.explainRules()).toEqual([]);
  });

  it("adds spend per store and starts a new budget in December", { timeout: 300_000 }, async () => {
    const { host, principal, advance } = await session();
    await limit(host, 2400);
    await limit(host, 10_000, "store:peak");
    await host.tools.buyProduct(socks);
    await host.tools.buyProduct("p:dash2");
    await host.tools.buyProduct(socks);
    expect(host.pending()).toEqual([]);
    const november = await host.tools.explainRules();
    expect(november).toMatchObject([
      { store: stride, used: { minor: 2400 }, remaining: { minor: 0 } },
      { store: "store:peak", used: { minor: 2749 } },
    ]);
    await host.tools.buyProduct(socks);
    expect(host.pending()).toMatchObject([{ kind: "approval" }]);
    expect(await paymentMessages(host)).toHaveLength(3);
    await answer(host, principal, "deny");
    expect(await paymentMessages(host)).toHaveLength(3);
    advance("2026-12-01T08:00:00.000Z");
    expect(await host.tools.explainRules()).toMatchObject([
      { store: stride, used: { minor: 0 }, resetsAt: "2027-01-01T00:00:00.000Z" },
      { store: "store:peak", used: { minor: 0 } },
    ]);
    await host.tools.buyProduct(socks);
    expect(host.pending()).toEqual([]);
    expect(await paymentMessages(host)).toHaveLength(4);
    expect(await host.tools.explainRules()).toMatchObject([
      { store: stride, used: { minor: 1200 }, remaining: { minor: 1200 } },
      { store: "store:peak", used: { minor: 0 } },
    ]);
  });

  it("projects the current calendar month from the engine's counters", async () => {
    const { host } = await session();
    const { mandate: draft } = host.mandateDraft({
      store: stride,
      kind: "monthly",
      limit: { currency: "USD", minor: 3000 },
    });
    const perPurchase = changeMandate(draft, {
      store: "store:peak",
      kind: "per-purchase",
      limit: { currency: "USD", minor: 5000 },
    });
    const rule = draft.autonomous.permissions?.at(-1);
    expect(rule?.constraints).toContainEqual({
      leftOperand: "recipient",
      operator: "eq",
      rightOperand: stride,
    });
    const totals = { [`${rule?.id}|USD|2026-11`]: 2400, [`${rule?.id}|USD|2026-12`]: 1200 };
    expect(readMeters(perPurchase, totals, new Date(month))).toMatchObject([
      { used: { minor: 2400 }, remaining: { minor: 600 }, resetsAt: "2026-12-01T00:00:00.000Z" },
      { store: "store:peak", kind: "per-purchase", limit: { minor: 5000 } },
    ]);
    expect(readMeters(draft, totals, new Date("2026-12-01T08:00:00.000Z"))).toMatchObject([
      { used: { minor: 1200 }, remaining: { minor: 1800 }, resetsAt: "2027-01-01T00:00:00.000Z" },
    ]);
  });
});

it("opens without signing and checks both exact mandate drafts in one passkey step", async () => {
  const principal = await signer();
  const sign = vi.fn(principal.sign);
  const verify = vi.spyOn(passkey, "verifyUser");
  verify.mockResolvedValueOnce({ status: "failed", reason: "cancelled" });
  verify.mockResolvedValueOnce({ status: "verified", method: "passkey", registered: false });
  const host = await EngineHost.create({
    ...principal,
    sign,
    now: () => new Date(month),
    commit: "test",
  });
  expect(sign).not.toHaveBeenCalled();
  const drafts = host.mandateDraft();
  expect(drafts.representation.validUntil).toBe(drafts.mandate.validUntil);
  expect(drafts.representation.validFrom).toBe(drafts.mandate.validFrom);
  expect(drafts.representation.operations).toHaveLength(3);
  expect(drafts.mandate.autonomous.permissions?.map(({ target }) => target)).toEqual(
    expect.arrayContaining(drafts.representation.operations),
  );
  const tampered = structuredClone(drafts);
  Object.assign(tampered.representation, { validUntil: "2028-01-01T00:00:00Z" });
  await expect(host.setMandate(tampered)).rejects.toThrow(/exact representation draft/);
  expect(verify).not.toHaveBeenCalled();
  await expect(host.setMandate(drafts)).rejects.toThrow("cancelled");
  expect(sign).not.toHaveBeenCalled();
  await host.setMandate(drafts);
  const byteStrings = [drafts.mandate, drafts.representation].map((draft) =>
    base64url.encode(new TextEncoder().encode(JSON.stringify(draft))),
  );
  expect(verify).toHaveBeenCalledTimes(2);
  const bytes = new TextEncoder().encode(JSON.stringify(byteStrings));
  expect(verify.mock.calls[1]?.[0]).toBe(
    base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))),
  );
  const [firstSignature] = sign.mock.invocationCallOrder;
  if (firstSignature === undefined) throw new Error("Expected a principal signature");
  expect(verify.mock.invocationCallOrder[1]).toBeLessThan(firstSignature);
  expect(sign.mock.calls.map(([bytes]) => base64url.encode(bytes))).toEqual(byteStrings);
  const representationJws = await sign.mock.results[1]?.value;
  if (!representationJws) throw new Error("Expected a representation signature");
  expect(decodeJwt(representationJws).validUntil).toBe(drafts.mandate.validUntil);
  verify.mockRestore();
}, 60_000);

it("keeps a lender outside shopping trust", async () => {
  const create = vi.spyOn(AgentRuntime, "create");
  try {
    await session();
    const gates = create.mock.calls.find(
      ([options]) => options.identity.actor === "urn:errand:agent",
    )?.[0].gates;
    const lender = "https://northbank.example/#org";
    expect(
      gates?.pins?.filter(({ purpose }) => purpose === PURPOSE).map(({ party }) => party),
    ).toEqual(["urn:errand:sam", "store:stride", "urn:errand:payment-provider"]);
    expect(
      gates?.resolver?.resolveRecipient({
        party: lender,
        task: "urn:op:paid-service",
        taskLabel: "shopping",
        registeredRole: true,
        incoming: true,
        at: month,
      }).outcome,
    ).not.toBe("accepted");
  } finally {
    create.mockRestore();
  }
});

it("refuses a valid device signature whose representation payload differs from the draft", async () => {
  const principal = await signer();
  const host = await EngineHost.create({
    ...principal,
    now: () => new Date(month),
    commit: "test",
    demoMode: true,
    sign: (bytes, kind) => {
      if (kind !== "awp-representation+jws") return principal.sign(bytes, kind);
      const draft = JSON.parse(new TextDecoder().decode(bytes));
      return principal.sign(
        new TextEncoder().encode(
          JSON.stringify({
            ...draft,
            id: "urn:representation:substituted",
          }),
        ),
        kind,
      );
    },
  });
  await expect(host.setMandate(host.mandateDraft())).rejects.toThrow(
    "The signature must cover the exact representation draft",
  );
  expect(host.hasMandate).toBe(false);
});
