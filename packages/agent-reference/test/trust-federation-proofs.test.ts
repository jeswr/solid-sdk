// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { JsonObject } from "../src/core/types.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { signCompact } from "../src/mechanisms/jws.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { presentFederation } from "../src/standins/federation.js";
import {
  PresentedFederationResolver,
  verifyFederationChain,
} from "../src/suites/trust-federation.js";
import type { OwnListEntry } from "../src/trust/resolver.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";

it("checks every JWT signature, anchor, hop, expiry, hint, algorithm and effective policy", async () => {
  const [root, superior, lender, actor, attacker] = await Promise.all(
    ["root", "superior", "lender", "actor", "attacker"].map((x) => testKey(`federation/${x}`)),
  );
  const input = {
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at: "2026-11-13T09:00:00.000Z",
  };
  const evidence = await presentFederation(input);
  const policy = {
    anchor: input.anchor.id,
    keys: [root!],
    subject: input.subject.id,
    purpose: input.purpose,
    claimTypes: input.claimTypes,
    expectedSubjectKey: lender!.kid,
  };
  expect((await verifyFederationChain(evidence, policy, input.at)).ok).toBe(true);
  for (let i = 0; i < evidence.length; i++) {
    const bad = evidence.map((e) => ({ ...e }));
    bad[i]!.value = bad[i]!.value.slice(0, -5) + "AAAAA";
    expect((await verifyFederationChain(bad, policy, input.at)).ok, `signature ${i}`).toBe(false);
  }
  expect((await verifyFederationChain(evidence.slice(1), policy, input.at)).ok).toBe(false);
  expect((await verifyFederationChain([...evidence].reverse(), policy, input.at)).ok).toBe(false);
  expect(
    (await verifyFederationChain(evidence, { ...policy, keys: [attacker!] }, input.at)).ok,
  ).toBe(false);
  expect(
    (
      await verifyFederationChain(
        evidence,
        { ...policy, expectedSubjectKey: attacker!.kid },
        input.at,
      )
    ).ok,
  ).toBe(false);
  for (const field of ["iss", "sub", "authority_hints", "jwks"]) {
    const bad = evidence.map((e) => ({ ...e })),
      payload = decodeCompactPayload(bad[3]!.value);
    payload[field] =
      field === "authority_hints"
        ? ["https://unrelated.example/"]
        : field === "jwks"
          ? { keys: [{ ...attacker!.publicJwk, kid: attacker!.kid }] }
          : "https://unrelated.example/";
    bad[3]!.value = await signCompact(lender!, "entity-statement+jwt", payload);
    expect((await verifyFederationChain(bad, policy, input.at)).ok, field).toBe(false);
  }
  expect(
    await verifyFederationChain(
      await presentFederation({ ...input, expired: true }),
      policy,
      input.at,
    ),
  ).toMatchObject({ ok: false, reason: "lookup-failed" });
  expect(
    await verifyFederationChain(
      await presentFederation({ ...input, businessOnly: true }),
      policy,
      input.at,
    ),
  ).toMatchObject({ ok: false, reason: "source-not-authoritative" });
  expect((await verifyFederationChain(evidence, policy, "2026-11-15T09:00:00Z")).ok).toBe(false);
});
it("expires a previously presented chain before another source or recipient decision", async () => {
  const [root, superior, lender, actor] = await Promise.all(
    ["root", "superior", "lender", "actor"].map((x) => testKey(`federation/expiry/${x}`)),
  );
  const at = "2026-11-13T09:00:00.000Z";
  const input = {
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at,
  };
  const policy = {
    anchor: input.anchor.id,
    keys: [root!],
    subject: input.subject.id,
    purpose: input.purpose,
    claimTypes: input.claimTypes,
    expectedSubjectKey: lender!.kid,
  };
  const resolver = new PresentedFederationResolver(
    { principal: "Sam", trust: TrustStore.empty("urn:sam"), name: () => "The fictional lender" },
    policy,
  );
  expect((await resolver.present(await presentFederation(input), at)).ok).toBe(true);
  const sender = { subject: policy.subject, kid: lender!.kid };
  const question = {
    evaluator: "urn:sam-agent",
    source: policy.subject,
    subject: policy.subject,
    claimType: "mortgage.product",
    purpose: input.purpose,
    at,
  };
  expect(resolver.statementKey(question, sender)?.key.kid).toBe(sender.kid);
  const pinned = new PresentedFederationResolver(
    { principal: "Sam", trust: TrustStore.empty("urn:sam"), name: String, ownListOnly: true },
    policy,
  );
  expect((await pinned.present(await presentFederation(input), at)).ok).toBe(true);
  expect(pinned.resolveSource(question).outcome).toBe("no-route");
  expect(pinned.statementKey(question, sender)).toBeUndefined();
  const statement = {
    role: "credential",
    format: "jws-compact",
    value: await signStatement(lender!, TYP.statement, {
      id: "urn:product",
      issuer: question.source,
      subject: question.subject,
      claimType: question.claimType,
      method: "recorded-by-authority",
      asOf: at,
      value: "Mortgage product",
    }),
  } as const;
  const assess = (resolver: PresentedFederationResolver) =>
    new InboundGate({
      identity: { actor: question.evaluator },
      trust: TrustStore.empty("urn:sam"),
      limits: DEFAULT_LIMITS,
      now: () => at,
      record: () => {},
      memory: new GateMemory(),
      agreementTerms: () => undefined,
      gate: { resolver },
    }).assessClaim(statement, question.subject, undefined, undefined, question.purpose, {
      ...sender,
      alg: lender!.alg,
    });
  expect(await assess(resolver)).toMatchObject({ verdict: "pass", reason: "source-accepted" });
  expect(await assess(pinned)).toMatchObject({ verdict: "fail", reason: "unknown-key" });
  const restricted = new PresentedFederationResolver(
    {
      principal: "Sam",
      name: String,
      trust: await TrustStore.load({
        version: 1,
        owner: "urn:sam",
        keys: [],
        sourceAuthority: [
          {
            id: "urn:test:local-rule",
            version: "1",
            source: policy.subject,
            claimTypes: ["mortgage.*"],
            subjects: ["urn:test:client"],
          },
        ],
      }),
    },
    policy,
  );
  expect((await restricted.present(await presentFederation(input), at)).ok).toBe(true);
  expect(restricted.resolveSource(question).outcome).toBe("not-accepted");
  expect(restricted.statementKey(question, sender)?.key.kid).toBe(sender.kid);
  for (const change of [
    { purpose: undefined },
    { purpose: "urn:purpose:other" },
    { claimType: "another.claim" },
    { source: "urn:another" },
    { subject: "urn:another" },
    { at: "2026-11-15T09:00:00Z" },
  ])
    expect(resolver.statementKey({ ...question, ...change }, sender)).toBeUndefined();
  expect(resolver.statementKey(question, { ...sender, kid: actor!.kid })).toBeUndefined();
  expect(resolver.statementKey(question, { ...sender, subject: "urn:relay" })).toBeUndefined();
  const empty = new PresentedFederationResolver(
    { principal: "Sam", trust: TrustStore.empty("urn:sam"), name: String },
    { ...policy, claimTypes: [] },
  );
  expect((await empty.present(await presentFederation({ ...input, claimTypes: [] }), at)).ok).toBe(
    true,
  );
  expect(empty.statementKey(question, sender)).toBeUndefined();
  const mortgage = {
    party: policy.subject,
    task: "urn:mortgage",
    taskLabel: "a mortgage",
    at,
    purpose: input.purpose,
  };
  expect(resolver.resolveRecipient(mortgage).outcome).toBe("accepted");
  expect(resolver.resolveRecipient({ ...mortgage, registeredRole: true }).outcome).toBe("no-route");
  expect(
    resolver.resolveSource({
      evaluator: "urn:sam-agent",
      source: policy.subject,
      claimType: "mortgage.product",
      at,
      purpose: input.purpose,
    }).outcome,
  ).toBe("accepted");
  // The federation answers for its verified purposes. Evidence for another, or for none stated, is
  // outside it; so is a message for another, while one that states no purpose can still be sent.
  const relied = (purpose?: string) =>
    resolver.resolveSource({
      evaluator: "urn:sam-agent",
      source: policy.subject,
      claimType: "mortgage.product",
      at,
      purpose,
    }).outcome;
  expect(relied()).toBe("not-accepted");
  expect(resolver.resolveRecipient({ ...mortgage, purpose: "urn:purpose:marketing" }).outcome).toBe(
    "not-accepted",
  );
  expect(resolver.resolveRecipient({ ...mortgage, purpose: undefined }).outcome).toBe("accepted");
  expect(relied("urn:purpose:marketing")).toBe("not-accepted");
  expect(
    resolver.resolveSource({
      evaluator: "urn:sam-agent",
      source: policy.subject,
      claimType: "mortgage.product",
      at: "2026-11-15T09:00:00Z",
      purpose: input.purpose,
    }).outcome,
  ).toBe("unresolved");
  expect(
    resolver.resolveRecipient({
      party: policy.subject,
      task: "urn:mortgage",
      taskLabel: "a mortgage",
      at: "2026-11-15T09:00:00Z",
    }).outcome,
  ).toBe("unresolved");
});

it.each([
  "anchor",
  "superior",
] as const)("vetoes a valid federation route through a blocked %s", async (role) => {
  const [root, superior, lender, actor] = await Promise.all(
    ["root", "superior", "lender", "actor"].map((x) => testKey(`federation/block/${x}`)),
  );
  const at = "2026-11-13T09:00:00.000Z";
  const input = {
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at,
  };
  const ownList: OwnListEntry[] = [];
  const resolver = new PresentedFederationResolver(
    {
      principal: "Sam",
      trust: TrustStore.empty("urn:sam"),
      name: String,
      ownList,
      traceLinked: true,
    },
    {
      anchor: input.anchor.id,
      keys: [root!],
      subject: input.subject.id,
      purpose: input.purpose,
      claimTypes: input.claimTypes,
      expectedSubjectKey: lender!.kid,
    },
  );
  const evidence = await presentFederation(input);
  const source = () =>
    resolver.resolveSource({
      evaluator: "urn:sam-agent",
      source: input.subject.id,
      claimType: "mortgage.product",
      at,
      purpose: input.purpose,
    });
  const recipient = (party = input.subject.id) =>
    resolver.resolveRecipient({
      party,
      task: "urn:mortgage",
      taskLabel: "a mortgage",
      at,
    });
  expect(await resolver.present(evidence, at)).toMatchObject({ ok: true });
  expect(source().outcome).toBe("accepted");
  expect(recipient().outcome).toBe("accepted");
  const entry = { party: input[role].id, tasks: [], block: true };
  ownList.push(entry);
  for (const blocked of [source(), recipient()]) {
    expect(blocked).toMatchObject({
      outcome: "blocked",
      path: [{ at: "Sam's own list", kind: "own-list", says: `${entry.party} is blocked.` }],
    });
    expect(resolver.traceBasis(blocked)?.entry).toBe(entry);
  }
  expect(await resolver.present(evidence, at)).toMatchObject({
    ok: false,
    reason: "source-not-authoritative",
  });
  expect(recipient("urn:unlisted").outcome).toBe("no-route");
});

/** A four-statement chain whose payloads a test can change before each issuer signs them. */
async function editableChain(edit: (payloads: JsonObject[]) => void) {
  const names = ["root", "superior", "lender", "actor"];
  const [root, superior, lender, actor] = await Promise.all(
    names.map(async (name) => testKey(`federation/edit/${name}`)),
  );
  const at = "2026-11-13T09:00:00.000Z";
  const input = {
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at,
  };
  const evidence = await presentFederation(input);
  const payloads = evidence.map(({ value }) => decodeCompactPayload(value) as JsonObject);
  edit(payloads);
  const signers = [root!, root!, superior!, lender!];
  const signed = await Promise.all(
    evidence.map(async (item, i) => ({
      ...item,
      value: await signCompact(signers[i]!, "entity-statement+jwt", payloads[i]!),
    })),
  );
  const policy = {
    anchor: input.anchor.id,
    keys: [root!],
    subject: input.subject.id,
    purpose: input.purpose,
    claimTypes: input.claimTypes,
    expectedSubjectKey: actor!.kid,
  };
  return {
    at,
    policy,
    signed,
    actor: actor!,
    subjectKey: lender!.kid,
    subjects: payloads.map((payload) => payload.sub),
    check: (when = at) => verifyFederationChain(signed, policy, when),
  };
}
const seconds = (at: string) => Date.parse(at) / 1000;
/** Set members on one key of a statement's key set. */
const windowKey = (
  payload: JsonObject | undefined,
  index: number,
  validity: { nbf?: number; exp?: number },
) => Object.assign((payload!.jwks as { keys: JsonObject[] }).keys[index]!, validity);
const setStatus = (payload: JsonObject | undefined, status: string) =>
  Object.assign((payload!.metadata as { answerable: JsonObject }).answerable, { status });

it("ID-4: keeps the window a register states for the subject's key", async () => {
  const from = "2026-11-13T08:00:00.000Z";
  const until = "2026-11-13T10:00:00.000Z";
  const f = await editableChain((payloads) => {
    windowKey(payloads[2], 1, { nbf: seconds(from), exp: seconds(until) });
  });
  expect(await f.check()).toMatchObject({
    ok: true,
    expires: seconds(until),
    key: { kid: f.actor.kid, validFrom: from, validUntil: until },
  });
  // Start inclusive, end exclusive.
  expect((await f.check(from)).ok).toBe(false); // The statements themselves start later.
  expect((await f.check("2026-11-13T09:59:59.000Z")).ok).toBe(true);
  expect(await f.check(until)).toMatchObject({ ok: false, reason: "unknown-key" });
  // Also when the party signed its own statement with the key whose window has closed.
  const signer = await editableChain((payloads) => {
    windowKey(payloads[2], 0, { exp: seconds(until) });
  });
  const itself = { ...signer.policy, expectedSubjectKey: signer.subjectKey };
  expect((await verifyFederationChain(signer.signed, itself, f.at)).ok).toBe(true);
  expect(await verifyFederationChain(signer.signed, itself, until)).toMatchObject({
    ok: false,
    reason: "unknown-key",
    path: { length: 3 },
  });
  // A verified chain that lists no such key is an answer too, not a failed lookup.
  const other = { ...f.policy, expectedSubjectKey: "a-key-the-register-does-not-list" };
  expect(await verifyFederationChain(f.signed, other, f.at)).toMatchObject({
    ok: false,
    reason: "unknown-key",
  });
  const resolver = new PresentedFederationResolver(
    { principal: "Sam", trust: TrustStore.empty("urn:sam"), name: String },
    other,
  );
  await resolver.present(f.signed, f.at);
  const task = { party: other.subject, task: "urn:mortgage", taskLabel: "a mortgage", at: f.at };
  expect(resolver.resolveRecipient(task).outcome).toBe("not-accepted");
});

it.each([
  ["in milliseconds", Date.parse("2026-11-13T10:00:00.000Z")],
  ["past the last date a clock can state", 1e13],
])("ID-4: reads a key expiry %s as no end, never as an early one", async (_, exp) => {
  const f = await editableChain((payloads) => windowKey(payloads[2], 1, { exp }));
  const checked = await f.check();
  expect(checked).toMatchObject({ ok: true, key: { kid: f.actor.kid } });
  expect(checked.key).not.toHaveProperty("validUntil");
  // A statement's own expiry is bounded the same way, so every reported time is a plain instant.
  const statement = await editableChain((payloads) => {
    for (const payload of payloads) payload.exp = exp;
  });
  const { expires, answers } = await statement.check();
  for (const seconds of [expires, ...answers.map((answer) => answer.expires)])
    expect(new Date(Number(seconds) * 1000).toISOString()).toBe("9999-12-31T23:59:59.000Z");
});

it("ID-4: a subject cannot widen its key's window, and may narrow it", async () => {
  const later = "2026-11-13T11:00:00.000Z";
  const sooner = "2026-11-13T09:30:00.000Z";
  const wide = await editableChain((payloads) => {
    windowKey(payloads[2], 1, { exp: seconds(sooner) });
    windowKey(payloads[3], 1, { exp: seconds(later) });
  });
  expect(await wide.check()).toMatchObject({ ok: true, key: { validUntil: sooner } });
  const narrow = await editableChain((payloads) => {
    windowKey(payloads[2], 1, { exp: seconds(later) });
    windowKey(payloads[3], 1, { exp: seconds(sooner) });
  });
  expect(await narrow.check()).toMatchObject({ ok: true, key: { validUntil: sooner } });
});

// The two rows just inside the window are controls.
it("ID-4: refuses a statement signed with a key outside the window its superior stated", async () => {
  for (const [validity, ok] of [
    [{ exp: seconds("2026-11-13T09:00:01.000Z") }, true],
    [{ exp: seconds("2026-11-13T09:00:00.000Z") }, false],
    [{ nbf: seconds("2026-11-13T09:00:00.000Z") }, true],
    [{ nbf: seconds("2026-11-13T09:00:01.000Z") }, false],
  ] as const) {
    const f = await editableChain((payloads) => windowKey(payloads[1], 0, validity));
    const checked = await f.check();
    expect(checked.ok, JSON.stringify(validity)).toBe(ok);
    if (!ok) expect(checked.reason).toBe("lookup-failed");
  }
});

it.each([
  "suspended",
  "withdrawn",
])("refuses a chain with a registration (TF-5) or a delegation (TA-9) signed as %s", async (status) => {
  for (const [index, reason] of [
    [1, "status-withdrawn"],
    [2, "source-not-authoritative"],
  ] as const) {
    const f = await editableChain((payloads) => setStatus(payloads[index], status));
    expect(await f.check(), `statement ${index}`).toMatchObject({
      ok: false,
      reason,
      withdrawal: { subject: f.subjects[index], status },
    });
    const resolver = new PresentedFederationResolver(
      { principal: "Sam", trust: TrustStore.empty("urn:sam"), name: String },
      f.policy,
    );
    expect(await resolver.present(f.signed, f.at)).toMatchObject({ reason });
    expect(
      resolver.resolveRecipient({
        party: f.policy.subject,
        task: "urn:mortgage",
        taskLabel: "a mortgage",
        at: f.at,
      }).outcome,
    ).toBe("not-accepted");
  }
});

it.each([
  ["purposes", ["urn:purpose:business-only"]],
  ["claim_types", ["another.claim"]],
])("TA-3: ignores a withdrawal by an issuer whose delegation leaves out the asked %s", async (kind, given) => {
  for (const narrow of ["metadata", "metadata_policy"] as const) {
    const f = await editableChain((payloads) => {
      const part = (payloads[1]![narrow] as { answerable: JsonObject }).answerable;
      Object.assign(part, { [kind]: narrow === "metadata" ? given : { subset_of: given } });
      setStatus(payloads[2], "withdrawn");
    });
    const checked = await f.check();
    expect(checked, narrow).toMatchObject({ ok: false, reason: "source-not-authoritative" });
    expect(checked.withdrawal, narrow).toBeUndefined();
    expect(checked.answers.map(({ inScope }) => inScope)).toEqual([
      true,
      narrow === "metadata_policy",
      false,
    ]);
  }
});

it.each([
  ["about another purpose", { purposes: ["urn:purpose:business-only"] }, false],
  ["that names no purpose", { purposes: [], claim_types: [] }, true],
])("TA-3: a withdrawal %s counts for the asked one: %#", async (_, scope, counts) => {
  const f = await editableChain((payloads) => {
    setStatus(payloads[2], "withdrawn");
    Object.assign((payloads[2]!.metadata as { answerable: JsonObject }).answerable, scope);
  });
  const checked = await f.check();
  expect(checked).toMatchObject({ ok: false, reason: "source-not-authoritative" });
  expect(checked.withdrawal !== undefined).toBe(counts);
});

it("TF-5: reads the register's signed status before the asked key and the party's own statement", async () => {
  const suspended = (edit: (payloads: JsonObject[]) => void = () => undefined) =>
    editableChain((payloads) => {
      setStatus(payloads[2], "suspended");
      edit(payloads);
    });
  const withdrawn = { ok: false, reason: "source-not-authoritative", path: { length: 3 } };
  const unlisted = await suspended();
  const other = { ...unlisted.policy, expectedSubjectKey: "a-key-the-register-no-longer-lists" };
  expect(await verifyFederationChain(unlisted.signed, other, unlisted.at)).toMatchObject(withdrawn);
  const lapsed = await suspended((payloads) => {
    payloads[3]!.exp = Number(payloads[3]!.iat);
  });
  expect(await lapsed.check()).toMatchObject(withdrawn);
  // A statement about someone else says nothing about the party that was asked for.
  const elsewhere = { ...unlisted.policy, subject: "https://other-lender.example/" };
  expect(await verifyFederationChain(unlisted.signed, elsewhere, unlisted.at)).toMatchObject({
    reason: "lookup-failed",
  });
});

it("TF-5: accepts an explicit authorised status and refuses one it does not know", async () => {
  const state = (status: string) => editableChain((payloads) => setStatus(payloads[2], status));
  const accepted = await (await state("authorized")).check();
  expect(accepted).toMatchObject({ ok: true });
  // TF-6: what each issuer answered, and how fresh that answer is.
  expect(accepted.answers).toHaveLength(4);
  expect(accepted.answers[2]).toEqual({
    issuer: "https://federation.example/superior",
    subject: "https://lender.example/",
    issuedAt: seconds("2026-11-13T09:00:00.000Z"),
    expires: seconds("2026-11-14T09:00:00.000Z"),
    status: "authorized",
    signedBy: accepted.answers[2]?.signedBy,
    keys: expect.arrayContaining([accepted.key?.kid]),
    claims: ["mortgage.product"],
    purposes: ["urn:purpose:residential"],
    inScope: true,
  });
  expect(await (await state("probably-fine")).check()).toMatchObject({
    ok: false,
    reason: "evidence-invalid",
  });
});

// TA-9: evidence that is there and invalid is not a lookup that failed. The rows with
// `lookup-failed` are controls.
describe("a chain that does not verify", () => {
  const signed = async (
    index: number,
    key: string,
    change: (payload: JsonObject) => void = () => undefined,
  ) => {
    const f = await editableChain(() => undefined);
    const payload = decodeCompactPayload(f.signed[index]!.value) as JsonObject;
    change(payload);
    f.signed[index]!.value = await signCompact(
      await testKey(`federation/edit/${key}`),
      "entity-statement+jwt",
      payload,
    );
    return f;
  };
  const without = async (index: number) => {
    const f = await editableChain(() => undefined);
    f.signed.splice(index, 1);
    return f;
  };
  const edited = (index: number, change: (payload: JsonObject) => void) =>
    editableChain((payloads) => change(payloads[index]!));
  const keyed = (payload: JsonObject) =>
    ((payload.jwks as JsonObject).keys as JsonObject[])[0] as JsonObject;
  const damaged = async (edit: (payloads: JsonObject[]) => void = () => undefined) => {
    const f = await editableChain(edit);
    const [header, payload, signature] = f.signed[2]!.value.split(".");
    f.signed[2]!.value = [header, payload, signature!.split("").reverse().join("")].join(".");
    return f;
  };
  /** No key of the anchor is accepted, so nothing it signed can be judged. */
  const undecided = async (chain: ReturnType<typeof editableChain>) => {
    const f = await chain;
    f.policy.keys = [];
    return f;
  };
  const unreadable = async () => {
    const f = await editableChain(() => undefined);
    f.signed[2]!.value = "not a statement";
    return f;
  };

  it.each([
    ["signed with a key its issuer never listed", () => signed(2, "stranger"), true, 2],
    ["with a damaged signature", damaged, true, 2],
    [
      "with a damaged signature that names another issuer",
      () => damaged((p) => Object.assign(p[2]!, { iss: "https://federation.example/other" })),
      true,
      2,
    ],
    [
      "with a damaged signature under a key whose time is over",
      () => damaged((p) => windowKey(p[1], 0, { exp: Number(p[1]!.iat) })),
      false,
      2,
    ],
    [
      "with a damaged signature under a key whose time has not come",
      () => damaged((p) => windowKey(p[1], 0, { nbf: Number(p[1]!.iat) + 1 })),
      false,
      2,
    ],
    ["that cannot be read", unreadable, true, 2],
    [
      "by the anchor that is not signed with its accepted key",
      () => signed(0, "stranger"),
      true,
      0,
    ],
    [
      "by an anchor with no accepted key",
      () => undecided(editableChain(() => undefined)),
      false,
      0,
    ],
    [
      "by an anchor with no accepted key, signed with another",
      () => undecided(signed(0, "stranger")),
      false,
      0,
    ],
    [
      "that names a key wrongly",
      () => edited(2, (p) => Object.assign(keyed(p), { kid: "wrong" })),
      true,
      2,
    ],
    [
      "that speaks for another issuer",
      () =>
        signed(2, "superior", (p) => Object.assign(p, { iss: "https://federation.example/other" })),
      true,
      2,
    ],
    [
      "by the party that names another superior",
      () => edited(3, (p) => Object.assign(p, { authority_hints: ["https://other.example/"] })),
      true,
      4,
    ],
    [
      "by the party that lists other keys",
      () => edited(3, (p) => (p.jwks as { keys: JsonObject[] }).keys.pop()),
      true,
      4,
    ],
    ["that is missing between two others", () => without(1), false, 1],
    ["by the party that is missing", () => without(3), false, 1],
    ["that has expired", () => edited(2, (p) => Object.assign(p, { iat: 1, exp: 2 })), false, 2],
    [
      "that starts later",
      () => edited(2, (p) => Object.assign(p, { iat: Number(p.iat) + 1 })),
      false,
      2,
    ],
  ])("with a statement %s", async (_, chain, invalid, verified) => {
    const checked = await (await chain()).check();
    expect(checked).toMatchObject({
      ok: false,
      reason: invalid ? "evidence-invalid" : "lookup-failed",
    });
    expect(checked.answers).toHaveLength(verified);
  });
});

it("counts the delegations between the anchor and the subject against the principal's limit", async () => {
  const [root, superior, lender, actor] = await Promise.all(
    ["root", "superior", "lender", "actor"].map((x) => testKey(`federation/${x}`)),
  );
  const at = "2026-11-13T09:00:00.000Z";
  const evidence = await presentFederation({
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at,
  });
  const verify = (maxHops?: number) =>
    verifyFederationChain(
      evidence,
      {
        anchor: "https://federation.example/authority",
        keys: [root!],
        subject: "https://lender.example/",
        purpose: "urn:purpose:residential",
        claimTypes: ["mortgage.product"],
        expectedSubjectKey: lender!.kid,
        ...(maxHops === undefined ? {} : { maxHops }),
      },
      at,
    );
  const delegations = evidence.length - 2;
  expect((await verify()).ok).toBe(true);
  expect((await verify(delegations)).ok).toBe(true);
  const over = await verify(delegations - 1);
  expect(over).toMatchObject({ ok: false, reason: "lookup-failed", path: [] });
  expect(over.detail).toContain("more delegations than the principal accepts");
});
