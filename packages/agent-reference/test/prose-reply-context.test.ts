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

it.each([
  ["terms for its input", { input: { terms: { policy: { id: "urn:policy:request" } } } }],
  ["terms deeper in its input", { input: { item: { usagePolicy: "urn:policy:item" } } }],
])("asks when the request carried %s", async (_name, body) => {
  const f = await fixture({ note: false });
  const step = await admit(f, 1, { body });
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
  expect(step.admitted).toBe(true);
  expect(f.store.load().contextItems[task]).toEqual([
    expect.not.objectContaining({ answerableTo: expect.anything() }),
  ]);
  const result = await answer(f, step, runtime);
  expect(result).toMatchObject({ disposition: "rejected", outbound: [] });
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
