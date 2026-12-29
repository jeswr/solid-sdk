// AUTHORED-BY Claude Opus 5.6
// sst-ans.293 (UNS-9): the request a prose answer replies to counts as clear context, only for
// the party that sent it, and only when it carried no terms of its own.
import { expect, it } from "vitest";
import { digestContent } from "../src/core/canonical.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import type { StepResult } from "../src/runtime/agent.js";
import { craftSigned, permit, signClaim } from "../src/scenarios/common.js";
import { fixture, plan, purpose, task, text } from "./helpers/prose-reply.js";
import { principal, required, sender } from "./helpers/runtime-controls.js";

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Parts = Record<string, unknown> & { body?: Record<string, unknown> };

const requestWith = async (f: Fixture, id: number, parts: Parts = {}) => {
  const base = f.message(id);
  return craftSigned(f.peer, {
    ...base,
    ...parts,
    body: { ...base.body, ...parts.body },
  });
};
const admit = async (f: Fixture, id = 1, parts: Parts = {}) => {
  const result = await f.runtime.receive(await requestWith(f, id, parts));
  expect(result).toMatchObject({ disposition: "accepted", admitted: true });
  return result;
};
const answer = (f: Fixture, step: StepResult, runtime = f.runtime) =>
  runtime.sendMessage(required(step.conversation), plan(step));
const held = (f: Fixture, result: StepResult) => {
  expect(result).toMatchObject({
    disposition: "pending-approval",
    reason: "context-not-clear",
    outbound: [],
  });
  expect(f.runtime.undeliveredOutbound()).toEqual([]);
};
const sent = (result: StepResult) => {
  expect(result).toMatchObject({ disposition: "local" });
  expect(result.outbound).toHaveLength(1);
  expect(required(result.outbound[0]).message).toMatchObject({
    kind: "deliver",
    to: { actor: sender.actor, party: sender.party },
    content: [{ bytes: text }],
  });
};

it("answers a request that carried no terms without asking", async () => {
  const f = await fixture({ note: false });
  sent(await answer(f, await admit(f)));
  expect(f.asks()).toEqual([]);
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({
      check: "data-terms",
      verdict: "pass",
      reason: "terms-allow",
      caption: expect.stringContaining("it carried no terms of its own"),
    }),
  );
});

it("answers it where nobody may decide on free text, and after a restart", async () => {
  const f = await fixture({ note: false, allowContext: false });
  const step = await admit(f);
  f.runtime.close();
  sent(await answer(f, step, await f.make()));
});

/** The party the saved request may be answered to without asking, if any. */
const answerable = (f: Fixture) =>
  required(f.store.load().contextItems[task]).map((item) => [item.kind, item.answerableTo]);

it("does not say more than the purpose needs, even to the party that asked", async () => {
  // The terms are waived for the answered request, not the test of what the task needs.
  for (const allowContext of [true, false]) {
    const f = await fixture({ note: false, allowContext, needs: ["memory:note"] });
    const step = await admit(f);
    expect(answerable(f)).toEqual([["message", sender.party]]);
    const result = await answer(f, step);
    expect(result).toMatchObject({
      disposition: allowContext ? "pending-approval" : "rejected",
      reason: "context-not-clear",
      outbound: [],
    });
    const verdicts = f.trace
      .events()
      .filter((e) => e.part === "outbound-gate" && e.caption?.startsWith("Context item"));
    expect(verdicts).toMatchObject([
      {
        check: "disclosure",
        verdict: allowContext ? "ask-principal" : "fail",
        reason: "context-not-clear",
      },
    ]);
  }
});

const declared = ["input.item.usagePolicy", "input.items.*.licence", "input.items.*.conditions"];
it.each([
  ["no fields", { input: {} }],
  ["search words", { input: { searchTerms: ["Tuesday"], terms_of_day: "short" } }],
  ["fields whose names only sound like terms", { input: { privacyPolicy: 3, agreement: "yes" } }],
  ["a field that is a term elsewhere", { input: { usagePolicy: "urn:policy:item" } }],
  ["an empty terms position", { input: { item: { weight: 2 } } }],
  ["conditions where the profile puts no terms", { input: { conditions: "sunny" } }],
])("answers a plain request with %s without asking", async (_name, body) => {
  const f = await fixture({ note: false, termsAt: declared });
  const step = await admit(f, 1, { body });
  expect(answerable(f)).toEqual([["message", sender.party]]);
  sent(await answer(f, step));
});

it.each([
  ["terms for its input", { input: { terms: { policy: { id: "urn:policy:request" } } } }],
  ["null in place of its terms", { input: { terms: null } }],
  ["terms attached to an item in it", { input: { a: [{ terms: { policy: { id: "urn:p" } } }] } }],
  ["terms where the profile puts them", { input: { item: { usagePolicy: "urn:policy:item" } } }],
  ["a licence for one of its items", { input: { items: [{ n: 1 }, { licence: "urn:l" }] } }],
  // What cannot be read is not absent.
  ["an unreadable value there", { input: { item: { usagePolicy: 7 } } }],
  ["an empty object there", { input: { item: { usagePolicy: {} } } }],
  ["null there", { input: { item: { usagePolicy: null } } }],
  // This name alone does not sound like terms. Only the profile says that it holds them.
  ["conditions for one of its items", { input: { items: [{}, { conditions: "urn:c" }] } }],
  ["null as the conditions of an item", { input: { items: [{ conditions: null }] } }],
  ["a number as the conditions of an item", { input: { items: [{ conditions: 7 }] } }],
  ["empty conditions for an item", { input: { items: [{ conditions: {} }] } }],
])("asks when the request carried %s", async (_name, body) => {
  const f = await fixture({ note: false, termsAt: declared });
  const step = await admit(f, 1, { body });
  expect(answerable(f)).toEqual([["message", undefined]]);
  held(f, await answer(f, step));
});

it("asks when the task also holds an earlier request, even one from the same party", async () => {
  const f = await fixture({ note: false });
  await admit(f, 1);
  held(f, await answer(f, await admit(f, 2)));
});

it("asks when the core read something else for the task", async () => {
  const f = await fixture();
  held(f, await answer(f, await admit(f)));
});

it("asks when the request came with content of its own", async () => {
  const f = await fixture({ note: false });
  const bytes = "Please pass this on.";
  const step = await admit(f, 1, {
    content: [
      { id: "urn:part:letter", mediaType: "text/plain", digest: digestContent(bytes), bytes },
    ],
  });
  held(f, await answer(f, step));
});

it("asks when the request carried a statement that was not accepted", async () => {
  const f = await fixture({ note: false });
  const jws = await signClaim(f.receiver.ownerKey, {
    id: "urn:claim:about-somebody",
    claimType: "service-record",
    issuer: principal.party,
    subject: sender.party,
    claim: { visits: 3 },
    asOf: f.now().toISOString(),
    issuedAt: f.now().toISOString(),
    validUntil: "2026-12-01T00:00:00Z",
  });
  const step = await admit(f, 1, {
    evidence: [{ role: "credential", format: "jws-compact", value: jws }],
  });
  const result = await answer(f, step);
  expect(result.outbound).toEqual([]);
  expect(result.reason).toBe("context-not-clear");
});

it("does not take the sender's word for the party it acts for", async () => {
  const f = await fixture({ note: false });
  const pins = f.cast.trust.get(principal.name) as unknown as { keys: Record<string, unknown>[] };
  const trust = await TrustStore.load({
    ...pins,
    keys: pins.keys.map(({ party, ...key }) =>
      key.subject === sender.actor ? key : { ...key, ...(party ? { party } : {}) },
    ),
  } as never);
  f.runtime.close();
  const runtime = await f.make({ trust });
  const step = await runtime.receive(await f.signed(1));
  // Nothing shows that this key acts for the party, so the request is refused (CORE-IN-7).
  expect(step).not.toHaveProperty("admitted", true);
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({
      part: "inbound-gate",
      outcome: "refuse",
      reason: "representation-missing",
    }),
  );
  expect(f.store.load().contextItems[task] ?? []).toEqual([]);
});

it("does not cover a request whose saved item names another party, or none", async () => {
  for (const answerableTo of ["https://elsewhere.example/#party", undefined]) {
    const f = await fixture({ note: false });
    const step = await admit(f);
    const state = f.store.load();
    const items = required(state.contextItems[task]);
    expect(items).toMatchObject([{ kind: "message", answerableTo: sender.party }]);
    state.contextItems[task] = items.map(({ answerableTo: _party, ...item }) => ({
      ...item,
      ...(answerableTo ? { answerableTo } : {}),
    }));
    f.runtime.close();
    f.store.save(state);
    const result = await answer(f, step, await f.make());
    expect(result).toMatchObject({ disposition: "pending-approval", reason: "context-not-clear" });
  }
});

it("does not cover terms attached to the request later", async () => {
  const f = await fixture({ note: false });
  const step = await admit(f);
  const state = f.store.load();
  state.contextItems[task] = required(state.contextItems[task]).map((item) => ({
    ...item,
    terms: { policy: { id: "urn:p", permissions: [permit("use", item.id, [purpose], [])] } },
  }));
  f.runtime.close();
  f.store.save(state);
  const result = await answer(f, step, await f.make());
  expect(result.reason).toBe("context-not-clear");
  expect(result.outbound).toEqual([]);
});
