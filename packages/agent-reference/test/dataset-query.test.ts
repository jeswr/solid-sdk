// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29m)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29l)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29k)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29j)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29i)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29h)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29g)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29f)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29b)
// AUTHORED-BY Codex GPT-6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { afterEach, expect, it, vi } from "vitest";
import { digestBytes, digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { JsonObject } from "../src/core/types.js";
import type { DerivationRule } from "../src/derive/rules.js";
import { loadCase, loadScenario, readCaseGraph } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { deletionDuties, evaluateItemTerms } from "../src/gates/quality.js";
import {
  DATASET_QUERY_OPERATION,
  DATASET_QUERY_TYP,
  DatasetHolderState,
  type DatasetRow,
  LocalDatasetHolder,
} from "../src/mechanisms/dataset-query.js";
import { signApproval, signMandate } from "../src/mechanisms/mandate.js";
import * as statements from "../src/mechanisms/statements.js";
import { representationSchema, signStatement, TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { recordEntryDataset, recordGraphIri } from "../src/model/store/record.js";
import { testKey } from "../src/reference/keys.js";
import { mandateOf } from "../src/scenarios/common.js";
import { FictionalOriginDirectory } from "../src/standins/origin-hosted.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { FileStateStore, MemoryStateStore, type StateStore } from "../src/store/state.js";
import { OriginHostedVerifier } from "../src/suites/authenticity-origin.js";
import { BASELINE } from "../src/suites/baseline.js";
import type { TraceEventInput } from "../src/trace/types.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { controlsFixture, principal } from "./helpers/runtime-controls.js";

it.each([
  false,
  true,
])("keeps the saved dataset-query attempt and grant marks after expiry (crash: %s)", async (crash) => {
  const f = await controlsFixture();
  const operation = DATASET_QUERY_OPERATION;
  const key = "urn:effect:expired-query";
  const task = "urn:task:expired-query";
  const until = "2026-11-13T09:00:00.100Z";
  const { scenario } = loadCase(join(import.meta.dirname, ".."), "research-data-access");
  const originalProtocol = required(required(scenario.queryGrants[0]).value.protocol[0]);
  const protocol = { rule: originalProtocol.rule, rules: originalProtocol.rules };
  const grant = {
    type: "SubjectQueryGrant",
    id: "urn:grant:expiry",
    issuer: f.peer.identity.party,
    dataset: "urn:dataset",
    reader: { actor: principal.actor, party: principal.party },
    purpose: "urn:purpose:query",
    subject: principal.party,
    consent: "synthetic consent bytes",
    protocol: [protocol],
    relatedQueryCap: 1,
    validUntil: "2026-12-01T00:00:00.000Z",
  };
  const request = await signStatement(f.receiver.actorKey, DATASET_QUERY_TYP, {
    type: "DatasetQuery",
    id: "urn:query:expiry",
    actor: principal.actor,
    party: principal.party,
    representation: f.receiver.representationJws,
    at: f.now().toISOString(),
    purpose: grant.purpose,
    subject: grant.subject,
    protocol,
    grant: await signStatement(f.peer.ownerKey, TYP.subjectQueryGrant, grant),
  });
  const mandateJws = await signMandate(
    f.receiver.ownerKey,
    mandateOf(
      "query-expiry",
      [],
      [{ id: "urn:rule:query", type: "permission", action: "use", target: operation }],
    )({
      owner: principal.party,
      actor: principal.actor,
      validFrom: f.now().toISOString(),
      validUntil: "2026-12-01T00:00:00.000Z",
    }),
  );
  const execute = vi.fn(async () => ({ conclusion: "completed" as const, observed: {} }));
  const options = {
    mandateJws,
    gates: {
      resolver: new TrustResolver({
        principal: principal.party,
        name: String,
        trust: await TrustStore.load(f.cast.trust.get(principal.name)),
        ownList: [{ party: grant.issuer, tasks: [operation] }],
      }),
    },
    handlers: [{ ...f.handler, description: { ...f.handler.description, id: operation } }],
    effects: [
      {
        id: "urn:adapter:query-expiry",
        execute,
        reconcile: async () => ({
          conclusion: "not-executed" as const,
          reason: "holder confirms absence",
        }),
      },
    ],
  };
  const runtime = await f.make(options);
  const held = await runtime.runTask({
    taskId: task,
    kind: "query",
    plan: {
      key,
      adapter: "urn:adapter:query-expiry",
      activityType: "urn:activity:query",
      params: { request },
      intent: {
        action: "use",
        operation,
        target: operation,
        conversation: task,
        recipient: grant.issuer,
        parameters: { request },
      },
    },
  });
  expect(held.pendingApproval, held.decisions.at(-1)?.reason).toEqual(expect.any(String));
  const pending = required(runtime.pendingApprovals()[0]);
  const approval = await signApproval(f.receiver.ownerKey, {
    type: "OwnerApproval",
    id: "urn:approval:query-expiry",
    issuer: principal.party,
    actor: principal.actor,
    actionDigest: pending.actionDigest,
    conversation: pending.conversation,
    decision: "approve",
    issuedAt: f.now().toISOString(),
    validUntil: until,
  });
  const save = f.store.save.bind(f.store);
  let crossed = false;
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (!crossed && state.effects[key]?.status === "attempting") {
      crossed = true;
      f.advance(100);
      if (crash) throw new Error("simulated query crash");
    }
  });
  try {
    const result = runtime.submitApproval(approval);
    if (crash) await expect(result).rejects.toThrow("simulated query crash");
    else await result;
    expect(crossed).toBe(true);
    expect(execute).not.toHaveBeenCalled();
    const before = f.store.load();
    expect(before.effects[key]?.attempts).toBe(1);
    expect(before.usedApprovals["urn:approval:query-expiry"]).toBe(true);
    const mark = `_presentedSubjectGrant:${digestOf(grant)}`;
    expect(before.domain[mark]).toMatchObject({ issuer: grant.issuer, subject: grant.subject });
    expect(before.domain[`${mark}:${task}`]).toEqual({ owner: task, value: true });
    expect(before.taskBudgets?.[`task:${task}`]?.actions).toHaveLength(1);
    saving.mockRestore();
    runtime.close();
    const restored = await f.make(options);
    await restored.recover();
    const after = f.store.load();
    expect(execute).not.toHaveBeenCalled();
    expect(after.effects[key]).toMatchObject({
      status: "concluded",
      conclusion: "not-executed",
      attempts: 1,
    });
    expect(after.domain[mark]).toEqual(before.domain[mark]);
    expect(after.domain[`${mark}:${task}`]).toEqual(before.domain[`${mark}:${task}`]);
    expect(after.taskBudgets).toEqual(before.taskBudgets);
    expect(after.usedApprovals).toEqual(before.usedApprovals);
    const rows = f.ledger.entries().map(({ record }) => record);
    const go = rows.findLastIndex(
      (record) => record.type === "gate-decision" && record.effectRelease,
    );
    expect(rows.slice(go + 1)).toContainEqual(
      expect.objectContaining({
        type: "outcome",
        activity: after.effects[key]?.activity,
        actionDigest: pending.actionDigest,
        conclusion: "not-executed",
      }),
    );
    restored.close();
  } finally {
    saving.mockRestore();
    runtime.close();
  }
});

let activeHolderState: DatasetHolderState | undefined;
afterEach(() => activeHolderState?.close());

function freshHolderState(store: StateStore) {
  activeHolderState?.close();
  activeHolderState = new DatasetHolderState("urn:holder", store);
  return activeHolderState;
}

async function fixture(
  store: StateStore = new MemoryStateStore(),
  rows?: DatasetRow[],
  catalogue: (rules: DerivationRule[]) => DerivationRule[][] = (rules) => [rules],
) {
  const { scenario } = loadCase(join(import.meta.dirname, ".."), "research-data-access");
  const holder = await testKey("query/holder"),
    owner = await testKey("query/owner"),
    actor = await testKey("query/actor"),
    subjects = await Promise.all(
      Array.from({ length: 5 }, (_, i) => testKey(`query/subject/${i}`)),
    );
  const pin = (
    key: typeof holder,
    role: "party" | "actor" | "issuer",
    subject: string,
    party?: string,
  ) => ({
    kid: key.kid,
    alg: key.alg,
    publicJwk: key.publicJwk,
    role,
    subject,
    ...(party ? { party } : {}),
  });
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:holder",
    sourceAuthority: [],
    keys: [
      pin(holder, "issuer", "urn:holder"),
      pin(owner, "party", "urn:reader"),
      pin(actor, "actor", "urn:reader:actor", "urn:reader"),
      ...subjects.map((key, i) => pin(key, "party", person(i))),
    ],
  });
  let at = "2026-11-13T09:00:00.000Z",
    n = 0;
  const protocol = structuredClone(required(required(scenario.queryGrants[0]).value.protocol[0]));
  if (!("cohort" in protocol)) throw new Error("missing population protocol");
  protocol.rules.forEach((r) => {
    r.inputsFrom = ["urn:holder"];
  });
  const dataset = required(scenario.datasets[0]);
  const data = rows ?? structuredClone(dataset.rows);
  const inputSources: Record<string, string> = {
    ...dataset.inputSources,
    "research.second": "urn:fictional:research-data-access:source:second",
  };
  const options = {
    identity: "urn:holder",
    key: holder,
    trust,
    holderState: freshHolderState(store),
    ledger: new MemoryLedger(),
    dataset: "urn:dataset",
    rows: data,
    inputSources,
    ruleCatalogue: catalogue(protocol.rules),
    now: () => at,
  };
  const service = new LocalDatasetHolder(options);
  const rep = await signStatement(
    owner,
    TYP.representation,
    representationSchema.parse({
      type: "RepresentationStatement",
      id: "urn:rep",
      party: "urn:reader",
      actor: "urn:reader:actor",
      actorKid: actor.kid,
      operations: ["urn:op:dataset-query"],
      validFrom: "2026-11-13T00:00:00.000Z",
      validUntil: "2027-01-01T00:00:00.000Z",
      issuedAt: at,
    }),
  );
  async function grant(patch: Record<string, unknown> = {}) {
    return signStatement(holder, "awp-query-grant+jws", {
      type: "QueryGrant",
      id: "urn:grant",
      issuer: "urn:holder",
      dataset: "urn:dataset",
      reader: { actor: "urn:reader:actor", party: "urn:reader" },
      purpose: "urn:purpose",
      protocol: [protocol],
      minimumPeople: 5,
      relatedQueryCap: 1,
      validUntil: "2026-12-01T00:00:00.000Z",
      ...patch,
    });
  }
  async function request(patch: Record<string, unknown> = {}) {
    return signStatement(actor, "awp-dataset-query+jws", {
      type: "DatasetQuery",
      id: `urn:request:${++n}`,
      actor: "urn:reader:actor",
      party: "urn:reader",
      representation: rep,
      at,
      purpose: "urn:purpose",
      protocol,
      grant: await grant(),
      ...patch,
    });
  }
  return {
    service,
    options,
    protocol,
    holder,
    owner,
    subjects,
    pin,
    request,
    grant,
    advance: (v: string) => {
      at = v;
    },
  };
}
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
it("keeps separate runs on a shared ledger and records the run of each query release", async () => {
  const f = await fixture();
  const events: TraceEventInput[] = [];
  const options = { ...f.options, sink: (event: TraceEventInput) => events.push(event) };
  expect((await new LocalDatasetHolder(options).query(await f.request())).ok).toBe(true);
  expect((await new LocalDatasetHolder(options).query(await f.request())).ok).toBe(false);
  const ids = events
    .filter((e) => e.kind === "decision" && e.part === "inbound-gate")
    .map((e) => e.gateRun);
  expect(new Set(ids).size).toBe(2);
  const checks = f.options.ledger
    .entries()
    .filter(({ record }) => record.type === "query-release-check");
  expect(checks.length).toBeGreaterThan(0);
  for (const { record } of checks) expect(ids).toContain(record.gateRun);
});

it("returns only a by-source answer, counts before release and rejects every requested reason", async () => {
  const f = await fixture();
  const answer = await f.service.query(await f.request());
  expect(answer).toMatchObject({ ok: true });
  expect(f.service.count("urn:grant")).toBe(1);
  if (!answer.ok) throw new Error("missing answer");
  const text = Buffer.from(required(answer.jws.split(".")[1]), "base64url").toString();
  const statement = JSON.parse(text);
  expect(statement).toMatchObject({
    value: 10,
    method: "derived",
    derivation: { assurance: "by-source", query: 1 },
  });
  expect(text).not.toContain("person-");
  expect(text).not.toContain('"labels"');
  expect(text).not.toContain('"rows"');
  expect(statement.derivation.inputs).toHaveLength(1);
  expect(await f.service.query(await f.request())).toMatchObject({ reason: "limit-exceeded" });
  const purpose = await fixture();
  expect(
    await purpose.service.query(await purpose.request({ purpose: "urn:other" })),
  ).toMatchObject({ reason: "purpose-not-permitted" });
  const outside = structuredClone(purpose.protocol);
  required(outside.rules[0]).output = "other.output";
  expect(await purpose.service.query(await purpose.request({ protocol: outside }))).toMatchObject({
    reason: "purpose-not-permitted",
  });
  expect(
    await purpose.service.query(
      await purpose.request({ protocol: { query: "SELECT private rows" } }),
    ),
  ).toMatchObject({ reason: "purpose-not-permitted" });
  const expired = await fixture();
  expect(
    await expired.service.query(
      await expired.request({
        grant: await expired.grant({ validUntil: "2026-11-13T08:59:59.000Z" }),
      }),
    ),
  ).toMatchObject({ reason: "expired" });
  const small = await fixture(f.options.holderState.store, f.options.rows.slice(0, 4));
  expect(
    await small.service.query(
      await small.request({ grant: await small.grant({ id: "urn:small" }) }),
    ),
  ).toEqual(ruleNotAccepted);
});
it("caps differencing queries and counts distinct contributing people rather than unrelated rows", async () => {
  const f = await fixture();
  const almost = structuredClone(f.protocol);
  almost.cohort.equals = "almost";
  const data = f.options.rows.map((row, i) => ({
    ...row,
    labels: { ...row.labels, subset: i < 9 ? "almost" : "last" },
  }));
  const g = await fixture(new MemoryStateStore(), data);
  const all = structuredClone(g.protocol),
    minus = structuredClone(g.protocol);
  minus.cohort = { field: "subset", equals: "almost" };
  const grant = await g.grant({ protocol: [all, minus] });
  expect(await g.service.query(await g.request({ grant, protocol: all }))).toMatchObject({
    ok: true,
  });
  expect(await g.service.query(await g.request({ grant, protocol: minus }))).toMatchObject({
    reason: "limit-exceeded",
  });
  const duplicates = await fixture(
    new MemoryStateStore(),
    Array.from({ length: 10 }, () => required(f.options.rows[0])),
  );
  expect(await duplicates.service.query(await duplicates.request())).toEqual(ruleNotAccepted);
  const irrelevant = await fixture(
    new MemoryStateStore(),
    f.options.rows.map((row, i) => ({
      ...row,
      claims: row.claims.map((c) => ({ ...c, date: i ? "2025-01-01" : "2026-11-01" })),
    })),
  );
  expect(await irrelevant.service.query(await irrelevant.request())).toEqual(ruleNotAccepted);
});
it("persists the count across restart and cannot reset a grant by changing its body", async () => {
  const dir = mkdtempSync(join(tmpdir(), "query-"));
  try {
    const file = join(dir, "state.json"),
      store = new FileStateStore(file),
      f = await fixture(store);
    expect(await f.service.query(await f.request())).toMatchObject({ ok: true });
    store.close();
    const next = new FileStateStore(file),
      g = await fixture(next);
    expect(await g.service.query(await g.request())).toMatchObject({ reason: "limit-exceeded" });
    expect(
      await g.service.query(await g.request({ grant: await g.grant({ relatedQueryCap: 10 }) })),
    ).toMatchObject({ reason: "purpose-not-permitted" });
    next.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("atomically counts concurrent queries before releasing one answer", async () => {
  const f = await fixture();
  const [a, b] = await Promise.all([f.request(), f.request()]);
  const results = await Promise.all([
    f.service.query(a),
    new LocalDatasetHolder(f.options).query(b),
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results.find((r) => !r.ok)).toMatchObject({ reason: "limit-exceeded" });
});
it("runs the research main and both catalogue branches through their real gates", async () => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "research-data-access");
  const paths = await runScenario(profile, scenario);
  expect(paths.every((p) => p.trace && !p.disagrees)).toBe(true);
  expect(
    required(required(paths[0]).trace).events.some(
      (e) => e.agent === "reader-agent" && e.outcome === "admit",
    ),
  ).toBe(true);
});

const subjectGrantTyp = "awp-subject-query-grant+jws";
const consentTyp = "awp-subject-query-consent+jws";
const expiry = "2026-12-01T00:00:00.000Z";
const person = (i: number) => `urn:fictional:research-data-access:person-${i}`;
const terms = {
  policy: {
    id: "urn:consent:terms",
    permissions: [
      {
        type: "permission",
        action: "use",
        constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: "urn:purpose" }],
      },
    ],
  },
};
const ruleNotAccepted = { ok: false, reason: "rule-not-accepted" };

function payload(jws: string) {
  return JSON.parse(Buffer.from(required(jws.split(".")[1]), "base64url").toString());
}

function reencodedConsents(jws: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  return [jws.slice(0, -1) + alphabet[alphabet.indexOf(jws.slice(-1)) ^ 1], `${jws}\n`];
}

async function subjectFixture(
  store?: StateStore,
  rows?: DatasetRow[],
  catalogue?: Parameters<typeof fixture>[2],
) {
  const f = await fixture(store, rows, catalogue);
  const protocol = { rules: f.protocol.rules, rule: f.protocol.rule };
  async function consent(patch: Record<string, unknown> = {}, key = required(f.subjects[0])) {
    return signStatement(key, consentTyp, {
      type: "SubjectQueryConsent",
      id: "urn:consent",
      subject: person(0),
      holder: "urn:holder",
      reader: { party: "urn:reader" },
      purpose: "urn:purpose",
      rules: protocol.rules.map(digestOf),
      terms,
      maxAnswers: 1,
      validUntil: expiry,
      ...patch,
    });
  }
  async function declaration(patch: Record<string, unknown> = {}) {
    return {
      type: "SubjectQueryGrant" as const,
      id: "urn:subject-grant",
      issuer: "urn:holder",
      dataset: "urn:dataset",
      reader: { actor: "urn:reader:actor", party: "urn:reader" },
      purpose: "urn:purpose",
      subject: person(0),
      consent: await consent(),
      protocol: [protocol],
      relatedQueryCap: 1,
      validUntil: expiry,
      ...patch,
    };
  }
  async function query(patch: Record<string, unknown> = {}, service = f.service) {
    return service.query(
      await f.request({
        protocol,
        subject: person(0),
        grant: patch.grant ?? (await service.issueSubjectGrant(await declaration())),
        ...patch,
      }),
    );
  }
  const consentDigest = digestOf(payload(await consent()));
  return { ...f, protocol, consent, declaration, query, consentDigest };
}

it.each([
  "0.1",
  "0.2",
])("keeps the private terms finding for a refused subject query under %s", async (version) => {
  const f = await subjectFixture();
  const grant = await f.service.issueSubjectGrant(await f.declaration());
  const service = new LocalDatasetHolder({
    ...f.options,
    configuration: {
      ...BASELINE,
      versions: { "usage-control": version },
      vocabularies: ["https://answerableagents.org/ns/vocab/uses/0.1"],
    },
  });
  const result = await f.query({ grant }, service);
  if (version === "0.1") expect(result.ok).toBe(true);
  else {
    expect(result).toEqual(ruleNotAccepted);
    expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({
        type: "subject-query-consent",
        reason: "unsupported-term",
        publicReason: "rule-not-accepted",
      }),
    );
  }
});

it("answers a subject query with a signed subject, consent, grant and terms", async () => {
  const f = await subjectFixture();
  const declaration = await f.declaration();
  const grant = await f.service.issueSubjectGrant(declaration);
  const answer = await f.query({ grant });
  expect(answer.ok).toBe(true);
  if (!answer.ok) throw new Error("missing answer");
  expect(payload(answer.jws)).toMatchObject({
    subject: person(0),
    value: 1,
    terms,
    derivation: {
      assurance: "by-source",
      queryGrant: digestOf(declaration),
      subjectConsent: digestBytes(String(declaration.consent)),
    },
  });
  const audits = f.options.ledger
    .entries()
    .filter(({ record }) => record.type === "subject-query-consent");
  expect(audits).toHaveLength(2);
  for (const entry of audits) {
    const graph = recordGraphIri(entry.hash);
    const dataset = recordEntryDataset(entry);
    expect(
      dataset.countQuads(
        null,
        "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
        "https://w3id.org/jeswr/awp#SubjectQueryRecord",
        graph,
      ),
    ).toBe(1);
  }
});

it("requires the requested subject and rejects selectors and unknown request or grant keys", async () => {
  const f = await subjectFixture();
  for (const patch of [
    { subject: person(1) },
    { subject: null },
    { cohort: f.options.rows[0]?.labels },
    { unknown: true },
    { protocol: { ...f.protocol, cohort: { field: "group", equals: "approved" } } },
  ]) {
    expect(await f.query(patch)).toEqual(ruleNotAccepted);
  }
  const grant = await f.service.issueSubjectGrant(await f.declaration());
  const jws = await f.request({ protocol: f.protocol, grant });
  expect(await f.service.query(jws)).toEqual(ruleNotAccepted);
  expect(
    await f.query({
      grant: await signStatement(f.holder, subjectGrantTyp, await f.declaration({ unknown: true })),
    }),
  ).toEqual(ruleNotAccepted);
  expect(f.service.count(f.consentDigest)).toBe(0);
});

it("requires an existing pin for the exact subject's consent signature", async () => {
  const f = await subjectFixture();
  const foreign = await testKey("query/unpinned");
  for (const declaration of [
    await f.declaration({ subject: person(1) }),
    await f.declaration({ consent: await f.consent({}, f.owner) }),
    await f.declaration({ consent: await f.consent({}, required(f.subjects[1])) }),
    await f.declaration({ consent: await f.consent({}, foreign) }),
  ]) {
    await expect(f.service.issueSubjectGrant(declaration)).rejects.toThrow();
    expect(
      await f.query({
        subject: declaration.subject,
        grant: await signStatement(f.holder, subjectGrantTyp, declaration),
      }),
    ).toEqual(ruleNotAccepted);
  }
});

it("binds the consent to the holder, reader, purpose, rules, expiry, and cap", async () => {
  const f = await subjectFixture();
  for (const patch of [
    { holder: "urn:other" },
    { reader: { party: "urn:other" } },
    { purpose: "urn:other" },
    { rules: [digestOf("other rule")] },
    { validUntil: "2026-11-13T08:59:00.000Z" },
    { key: { kid: "urn:foreign" } },
  ]) {
    const declaration = await f.declaration({ consent: await f.consent(patch) });
    await expect(f.service.issueSubjectGrant(declaration)).rejects.toThrow();
    expect(
      await f.query({ grant: await signStatement(f.holder, subjectGrantTyp, declaration) }),
    ).toEqual(ruleNotAccepted);
  }
  for (const patch of [{ validUntil: "2026-12-02T00:00:00.000Z" }, { relatedQueryCap: 2 }]) {
    const declaration = await f.declaration(patch);
    await expect(f.service.issueSubjectGrant(declaration)).rejects.toThrow();
    expect(
      await f.query({ grant: await signStatement(f.holder, subjectGrantTyp, declaration) }),
    ).toEqual(ruleNotAccepted);
  }
});

it("restores withdrawal on reopen and leaves a released answer intact", async () => {
  const dir = mkdtempSync(join(tmpdir(), "withdrawn-query-"));
  const path = join(dir, "state.nq");
  const store = new FileStateStore(path);
  try {
    const f = await subjectFixture(store);
    const consent = await f.consent({ maxAnswers: 2 });
    const declaration = await f.declaration({ consent, relatedQueryCap: 2 });
    const grant = await f.service.issueSubjectGrant(declaration);
    const encodings = reencodedConsents(consent);
    for (const encoding of encodings) {
      expect(encoding).not.toBe(consent);
      await expect(
        f.service.issueSubjectGrant({ ...declaration, consent: encoding }),
      ).resolves.toEqual(expect.any(String));
    }
    const answer = await f.query({ grant });
    if (!answer.ok) throw new Error("missing answer");
    const published = payload(answer.jws);
    await f.service.withdrawConsent(consent);
    store.close();

    const reopened = new FileStateStore(path);
    try {
      const resumed = new LocalDatasetHolder({
        ...f.options,
        holderState: freshHolderState(reopened),
      });
      expect(await f.query({ grant }, resumed)).toEqual(ruleNotAccepted);
      for (const encoding of encodings)
        await expect(
          resumed.issueSubjectGrant({ ...declaration, consent: encoding }),
        ).rejects.toThrow("Subject query consent is not accepted");
      expect(resumed.count(digestOf(payload(consent)))).toBe(1);
      expect(payload(answer.jws)).toEqual(published);
      expect(published.terms).toEqual(terms);
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("shares the cap across different encodings of one consent", async () => {
  const f = await subjectFixture();
  const consent = await f.consent();
  const original = await f.service.issueSubjectGrant(await f.declaration({ consent }));
  const alternate = await f.service.issueSubjectGrant(
    await f.declaration({
      id: "urn:alternate-grant",
      consent: required(reencodedConsents(consent)[0]),
    }),
  );
  expect((await f.query({ grant: original })).ok).toBe(true);
  expect(await f.query({ grant: alternate })).toEqual(ruleNotAccepted);
});

it("scopes consent caps by subject even when the subjects choose the same id", async () => {
  const f = await subjectFixture();
  const first = await f.consent();
  const second = await f.consent({ subject: person(1) }, required(f.subjects[1]));
  expect(payload(first).id).toBe(payload(second).id);
  const a = await f.service.issueSubjectGrant(await f.declaration({ consent: first }));
  const b = await f.service.issueSubjectGrant(
    await f.declaration({ id: "urn:other-subject-grant", subject: person(1), consent: second }),
  );
  expect((await f.query({ grant: a })).ok).toBe(true);
  expect((await f.query({ grant: b, subject: person(1) })).ok).toBe(true);
  expect(await f.query({ grant: a })).toEqual(ruleNotAccepted);
  expect(await f.query({ grant: b, subject: person(1) })).toEqual(ruleNotAccepted);
});

it("keeps cap, replay and release state unchanged when appending the answer fails", async () => {
  const f = await subjectFixture();
  const grant = await f.service.issueSubjectGrant(await f.declaration());
  const request = await f.request({ grant, subject: person(0), protocol: f.protocol });
  const store = f.options.holderState.store;
  const before = store.load();
  const append = f.options.ledger.append.bind(f.options.ledger);
  let unavailable = false;
  const ledger = vi.spyOn(f.options.ledger, "append").mockImplementation((record, ...rest) => {
    if (record.type === "query-answer") unavailable = true;
    if (unavailable) throw new Error("injected ledger failure");
    return append(record, ...rest);
  });
  try {
    expect(await f.service.query(request)).toEqual(ruleNotAccepted);
    expect(ledger.mock.calls.some(([record]) => record.type === "query-answer")).toBe(true);
    expect(store.load()).toEqual(before);
  } finally {
    ledger.mockRestore();
  }
  expect((await f.service.query(request)).ok).toBe(true);
  expect(await f.service.query(request)).toEqual(ruleNotAccepted);
});

it("saves the shared consent cap before release and preserves it across a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "subject-query-"));
  const path = join(dir, "state.nq");
  const store = new FileStateStore(path);
  try {
    const f = await subjectFixture(store);
    const a = await f.service.issueSubjectGrant(await f.declaration());
    const b = await f.service.issueSubjectGrant(await f.declaration({ id: "urn:grant:second" }));
    const releasedCounts: number[] = [];
    const service = new LocalDatasetHolder({
      ...f.options,
      sink: (event) => {
        if (event.outcome === "go") releasedCounts.push(service.count(f.consentDigest));
      },
    });
    expect((await f.query({ grant: a }, service)).ok).toBe(true);
    expect(releasedCounts).toEqual([1]);
    store.close();
    const reopened = new FileStateStore(path);
    try {
      const resumed = new LocalDatasetHolder({
        ...f.options,
        holderState: freshHolderState(reopened),
      });
      expect(resumed.count(f.consentDigest)).toBe(1);
      expect(await f.query({ grant: b }, resumed)).toEqual(ruleNotAccepted);
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("reads and commits only the rows tied to the named subject's identity", async () => {
  const original = await subjectFixture();
  const rows = original.options.rows.slice(0, 5);
  for (const row of rows.slice(1)) {
    row.labels = { subject: person(0) };
    row.claims = row.claims.map((claim) => ({ ...claim, value: { invalid: true } }));
  }
  const f = await subjectFixture(undefined, rows);
  required(f.protocol.rules[0]).template = "sum";
  const nonce = "test-snapshot-nonce";
  const service = new LocalDatasetHolder({ ...f.options, nonce });
  const answer = await f.query({}, service);
  expect(answer.ok).toBe(true);
  if (!answer.ok) throw new Error("missing answer");
  expect(payload(answer.jws)).toMatchObject({
    value: 0,
    derivation: {
      inputs: [
        expect.objectContaining({
          digest: digestOf({ rows: rows.slice(0, 1), kind: "research.measurement", nonce }),
        }),
      ],
    },
  });
});

it("refuses without falling back when the named subject has no rows", async () => {
  const original = await subjectFixture();
  const f = await subjectFixture(undefined, original.options.rows.slice(1));
  expect(await f.query()).toEqual(ruleNotAccepted);
  expect(f.service.count(f.consentDigest)).toBe(0);
  const reloadedRows = new LocalDatasetHolder({ ...f.options, rows: original.options.rows });
  expect((await f.query({}, reloadedRows)).ok).toBe(true);
  expect(f.options.ledger.entries().map((entry) => entry.record)).toContainEqual(
    expect.objectContaining({ type: "query-release-decision", reason: "prohibited" }),
  );
});

it("keeps population grants above one and keeps both grant kinds and signature types distinct", async () => {
  const f = await subjectFixture();
  for (const grant of [
    await f.grant({ minimumPeople: 1 }),
    await f.grant({ subject: person(0) }),
    await f.grant({ type: "SubjectQueryGrant" }),
  ]) {
    expect((await f.service.query(await f.request({ grant }))).ok).toBe(false);
  }
  expect((await f.service.query(await f.request({ subject: person(0) }))).ok).toBe(false);
  expect(
    await f.query({
      grant: await signStatement(f.holder, subjectGrantTyp, payload(await f.grant())),
    }),
  ).toEqual(ruleNotAccepted);
});

it("permanently excludes released subjects after withdrawal, expiry and a holder restart", async () => {
  const original = await subjectFixture();
  const f = await subjectFixture(undefined, original.options.rows.slice(0, 5));
  const firstConsent = await f.consent({ id: "urn:consent:0" });
  const population = async (id: string) =>
    f.request({
      grant: await f.grant({ id, minimumPeople: 2, validUntil: "2027-01-01T00:00:00Z" }),
    });
  for (let i = 0; i < 4; i++) {
    const consent = await f.consent(
      { id: `urn:consent:${i}`, subject: person(i) },
      required(f.subjects[i]),
    );
    const grant = await f.service.issueSubjectGrant(
      await f.declaration({ id: `urn:grant:${i}`, subject: person(i), consent }),
    );
    expect((await f.query({ subject: person(i), grant })).ok).toBe(true);
  }
  expect(await f.service.query(await population("urn:blocked"))).toEqual(ruleNotAccepted);
  const unregistered = await f.declaration({ id: "urn:grant:unregistered" });
  expect(
    await f.query({ grant: await signStatement(f.holder, subjectGrantTyp, unregistered) }),
  ).toEqual(ruleNotAccepted);

  await f.service.withdrawConsent(firstConsent);
  expect(await f.service.query(await population("urn:after-withdrawal"))).toEqual(ruleNotAccepted);
  f.advance("2026-12-02T00:00:00.000Z");
  const resumedState = freshHolderState(f.options.holderState.store);
  const resumed = new LocalDatasetHolder({ ...f.options, holderState: resumedState });
  expect(Object.keys(resumedState.load().grants)).toHaveLength(0);
  expect(await resumed.query(await population("urn:after-expiry"))).toEqual(ruleNotAccepted);
  const control = new LocalDatasetHolder({
    ...f.options,
    holderState: freshHolderState(new MemoryStateStore()),
  });
  expect((await control.query(await population("urn:control"))).ok).toBe(true);
});

it("refuses a subject release that would let the reader isolate a tight population", async () => {
  const original = await subjectFixture();
  const f = await subjectFixture(undefined, original.options.rows.slice(0, 3));
  const otherService = new LocalDatasetHolder({ ...f.options, dataset: "urn:other-dataset" });
  const population = await f.grant({ minimumPeople: 2 });
  expect((await f.service.query(await f.request({ grant: population }))).ok).toBe(true);
  const consent = await f.consent(
    { id: "urn:consent:person-1", subject: person(1) },
    required(f.subjects[1]),
  );
  const first = await otherService.issueSubjectGrant(
    await f.declaration({
      id: "urn:first-subject",
      subject: person(1),
      consent,
      dataset: otherService.options.dataset,
    }),
  );
  const second = await otherService.issueSubjectGrant(
    await f.declaration({
      dataset: otherService.options.dataset,
    }),
  );
  expect((await f.query({ subject: person(1), grant: first }, otherService)).ok).toBe(true);
  expect(await f.query({ grant: second }, otherService)).toEqual(ruleNotAccepted);
  expect(otherService.count("urn:subject-grant")).toBe(0);
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "query-release-check",
      check: "disclosure",
      reason: "rule-not-accepted",
    }),
  );
});

it("excludes subjects from legacy grants for every reader even after the grants are pruned", async () => {
  const original = await subjectFixture();
  const store = new MemoryStateStore();
  const f = await subjectFixture(store, original.options.rows.slice(0, 2));
  const previousReader = "urn:previous-reader";
  const declaration = await f.declaration({
    validUntil: "2026-11-13T09:00:00Z",
    reader: { actor: "urn:previous-reader:actor", party: previousReader },
    consent: await f.consent({ reader: { party: previousReader } }),
  });
  const state = store.load();
  state.domain["subject-query-grants"] = {
    [digestOf(declaration)]: await signStatement(f.holder, subjectGrantTyp, declaration),
  };
  store.save(state);
  const resumed = new LocalDatasetHolder(f.options);
  expect(Object.keys(f.options.holderState.load().grants)).toHaveLength(0);
  const population = await f.grant({ minimumPeople: 2 });
  expect(await resumed.query(await f.request({ grant: population }))).toEqual(ruleNotAccepted);
});

it("refuses both grant kinds when legacy population history for the reader is unknown", async () => {
  const f = await subjectFixture();
  const prior = await f.grant({ minimumPeople: 2 });
  const state = f.options.holderState.store.load();
  state.domain["query:urn:grant"] = {
    grantDigest: digestOf(payload(prior)),
    count: 1,
    nonce: "legacy-population-release",
    requests: { "urn:earlier-request": digestOf("earlier request") },
  };
  f.options.holderState.store.save(state);
  const grant = await f.service.issueSubjectGrant(await f.declaration());
  expect(await f.query({ grant })).toEqual(ruleNotAccepted);
  const newPopulation = await f.grant({ id: "urn:current-population", minimumPeople: 2 });
  expect(await f.service.query(await f.request({ grant: newPopulation }))).toEqual(ruleNotAccepted);
  expect(f.service.count("urn:current-population")).toBe(0);
  expect(await f.query({ grant })).toEqual(ruleNotAccepted);
  expect(f.service.count(f.consentDigest)).toBe(0);
});

it("requires reader population history even for a legacy registry with only subject grants", async () => {
  const f = await subjectFixture();
  const declaration = await f.declaration();
  const state = f.options.holderState.store.load();
  state.domain["subject-query-grants"] = {
    [digestOf(declaration)]: await signStatement(f.holder, subjectGrantTyp, declaration),
  };
  f.options.holderState.store.save(state);
  const grant = await f.service.issueSubjectGrant(await f.declaration({ id: "urn:new-grant" }));
  expect(await f.query({ grant })).toEqual(ruleNotAccepted);
  const population = await f.grant({ minimumPeople: 2 });
  expect((await f.service.query(await f.request({ grant: population }))).ok).toBe(true);
  expect((await f.query({ grant })).ok).toBe(true);
});

it("preserves a spent legacy consent cap when release history is already present", async () => {
  const f = await subjectFixture();
  const state = f.options.holderState.store.load();
  state.domain["dataset-holder:urn:holder"] = { grants: {}, withdrawn: [], readers: {} };
  state.domain["query-consent:urn:consent"] = { digest: f.consentDigest, count: 1 };
  f.options.holderState.store.save(state);
  const grant = await f.service.issueSubjectGrant(await f.declaration());
  expect(await f.query({ grant })).toEqual(ruleNotAccepted);
});

it("fails closed when an earlier snapshot has only compact withdrawal digests", async () => {
  const f = await subjectFixture();
  const consent = await f.consent();
  const state = f.options.holderState.store.load();
  state.domain["dataset-holder:urn:holder"] = {
    grants: {},
    withdrawn: [digestBytes(consent)],
    readers: {},
  };
  f.options.holderState.store.save(state);
  await expect(
    f.service.issueSubjectGrant(await f.declaration({ consent: `${consent}\n` })),
  ).rejects.toThrow("Subject query consent is not accepted");
});

it("refuses new population releases when the reader's history reaches its limit", async () => {
  const f = await subjectFixture();
  const seedGrant = await f.grant({ id: "urn:history-seed", minimumPeople: 2 });
  expect((await f.service.query(await f.request({ grant: seedGrant }))).ok).toBe(true);
  const seeded = f.options.holderState.store.load();
  const registry = f.options.holderState.load(seeded);
  const releases = required(registry.readers["urn:reader"]);
  const entry = required(releases.populations[0]);
  releases.populations = Array.from({ length: 255 }, () => entry);
  f.options.holderState.save(seeded, registry);
  const grant = await f.grant({ minimumPeople: 2, relatedQueryCap: 3 });
  await duringAnswerSigning(
    (answer) => !(answer.derivation as JsonObject).subjectConsent,
    async () => expect((await f.service.query(await f.request({ grant }))).ok).toBe(true),
    async () =>
      expect(await f.service.query(await f.request({ grant }))).toMatchObject({
        reason: "limit-exceeded",
      }),
  );
  expect(await f.service.query(await f.request({ grant }))).toMatchObject({
    reason: "limit-exceeded",
  });
  expect(f.service.count("urn:grant")).toBe(2);
  expect(f.options.holderState.load().readers["urn:reader"]?.populations).toHaveLength(256);
});

it("refuses to start a dataset service with another party's registry", async () => {
  const f = await subjectFixture();
  const holderState = new DatasetHolderState("urn:other-holder", new MemoryStateStore());
  expect(() => new LocalDatasetHolder({ ...f.options, holderState })).toThrow(
    "Dataset holder state belongs to a different party",
  );
});

it("shares consent caps and subject releases across datasets of one holder", async () => {
  const original = await subjectFixture();
  const f = await subjectFixture(undefined, original.options.rows.slice(0, 2));
  const independentState = new DatasetHolderState("urn:holder", new MemoryStateStore());
  const otherService = new LocalDatasetHolder({
    ...f.options,
    holderState: independentState,
    dataset: "urn:other-dataset",
  });
  const a = await f.service.issueSubjectGrant(await f.declaration());
  const b = await otherService.issueSubjectGrant(
    await f.declaration({
      id: "urn:other-grant",
      dataset: otherService.options.dataset,
    }),
  );
  const askPopulation = async (id: string) =>
    f.request({
      grant: await f.grant({ id, dataset: otherService.options.dataset, minimumPeople: 2 }),
    });
  expect((await otherService.query(await askPopulation("urn:before-subject-release"))).ok).toBe(
    true,
  );
  // That release would block the subject. Use fresh holder state to check the opposite order.
  const holderState = freshHolderState(new MemoryStateStore());
  const subjectService = new LocalDatasetHolder({ ...f.options, holderState });
  const populationService = new LocalDatasetHolder({
    ...otherService.options,
    holderState: independentState,
  });
  expect(await subjectService.issueSubjectGrant(await f.declaration())).toBe(a);
  expect(
    await populationService.issueSubjectGrant(
      await f.declaration({
        id: "urn:other-grant",
        dataset: populationService.options.dataset,
      }),
    ),
  ).toBe(b);
  expect((await f.query({ grant: a }, subjectService)).ok).toBe(true);
  expect(await f.query({ grant: b }, populationService)).toEqual(ruleNotAccepted);
  expect(populationService.count(f.consentDigest)).toBe(1);
  expect(await populationService.query(await askPopulation("urn:after-subject-release"))).toEqual(
    ruleNotAccepted,
  );
});

it("counts only usable records toward the population minimum, including expiry", async () => {
  const original = await subjectFixture();
  const rows = original.options.rows.slice(0, 3);
  const expired = required(rows[2]);
  expired.claims[0] = { ...required(expired.claims[0]), validUntil: "2026-11-12T00:00:00Z" };
  const f = await subjectFixture(undefined, rows);
  expect((await f.query()).ok).toBe(true);
  const grant = await f.grant({ minimumPeople: 2 });
  expect(await f.service.query(await f.request({ grant }))).toEqual(ruleNotAccepted);
  const control = new LocalDatasetHolder({
    ...f.options,
    holderState: freshHolderState(new MemoryStateStore()),
  });
  const answer = await control.query(await f.request({ grant }));
  if (!answer.ok) throw new Error("missing answer");
  expect(payload(answer.jws).value).toBe(2);
});

function researchSum(rules: DerivationRule[]) {
  const base = rules.find((rule) => rule.template === "count");
  if (!base || !("completeness" in base.params)) throw new Error("missing aggregate rule");
  return { ...base, params: base.params, template: "sum" as const };
}

async function sumFixture(
  cohorts: number[][],
  {
    store,
    expires,
    secondInput = [],
    extraRecord,
    extraRecords = extraRecord ? [extraRecord] : [],
    date = "2026-11-01",
  }: {
    store?: StateStore;
    expires?: number;
    secondInput?: number[];
    extraRecord?: { person: number; value: number; date?: string; validUntil?: string };
    extraRecords?: { person: number; value: number; date?: string; validUntil?: string }[];
    date?: string;
  } = {},
) {
  const rows = Array.from({ length: Math.max(...cohorts.flat()) + 1 }, (_, i) => {
    const claim = {
      claimType: "research.measurement",
      date,
      value: (i + 1) * 10,
      ...(i === expires ? { validUntil: "2026-11-14T00:00:00Z" } : {}),
    };
    const claims = secondInput.includes(i)
      ? [claim, { ...claim, claimType: "research.second" }]
      : [claim];
    for (const { person, ...record } of extraRecords) {
      if (person === i) claims.push({ ...claim, ...record });
    }
    return {
      person: person(i),
      labels: Object.fromEntries(cohorts.map((members, j) => [`cohort-${j}`, members.includes(i)])),
      claims,
    };
  });
  const f = await subjectFixture(store, rows, (rules) => {
    const sum = researchSum(rules);
    const second = { ...sum, params: { ...sum.params, input: "research.second" } };
    return [rules, [sum], [second]];
  });
  const sum = researchSum(f.protocol.rules);
  const subjectProtocol = { rules: [sum], rule: sum.id };
  const populationProtocol = (cohort: number, rule: DerivationRule = sum) => ({
    rules: [rule],
    rule: rule.id,
    cohort: { field: `cohort-${cohort}`, equals: true },
  });
  let nextGrant = 0;
  async function population(
    cohort: number,
    minimumPeople = 2,
    service = f.service,
    rule: DerivationRule = sum,
  ) {
    const protocol = populationProtocol(cohort, rule);
    const grant = await f.grant({
      id: `urn:sum-grant:${++nextGrant}`,
      dataset: service.options.dataset,
      protocol: [protocol],
      minimumPeople,
    });
    return service.query(await f.request({ grant, protocol }));
  }
  function sumConsent(i: number, patch: Record<string, unknown> = {}, signer = i) {
    return f.consent(
      { id: `urn:sum-consent:${i}`, subject: person(i), rules: [digestOf(sum)], ...patch },
      required(f.subjects[signer]),
    );
  }
  async function subject(
    i: number,
    coConsents?: string[],
    service = f.service,
    rule: DerivationRule = sum,
  ) {
    const protocol = rule === sum ? subjectProtocol : { rules: [rule], rule: rule.id };
    const grant = await service.issueSubjectGrant(
      await f.declaration({
        id: `urn:sum-subject:${i}:${digestOf(rule).slice(8)}`,
        subject: person(i),
        protocol: [protocol],
        consent: await sumConsent(i, { rules: [digestOf(rule)] }),
        dataset: service.options.dataset,
      }),
    );
    return f.query({ grant, protocol, subject: person(i), coConsents }, service);
  }
  return { ...f, population, populationProtocol, subject, sumConsent, sum };
}

function expectSum(answer: Awaited<ReturnType<LocalDatasetHolder["query"]>>, value: number) {
  if (!answer.ok) throw new Error(`expected sum ${value}, got ${answer.reason}`);
  expect(payload(answer.jws).value).toBe(value);
}

it("refuses to load overlapping dataset cohorts that reuse a source under a second kind", async () => {
  const f = await sumFixture([
    [0, 1],
    [0, 1, 2],
  ]);
  const kind = f.sum.params.input;
  const source = required(f.options.inputSources[kind]);
  const copyRule = { ...f.sum, params: { ...f.sum.params, input: "research.copy" } };
  const copiedRows = f.options.rows.map((row) => ({
    ...row,
    claims: row.claims.map((claim) => ({ ...claim, claimType: copyRule.params.input })),
  }));
  const copied = {
    ...f.options,
    dataset: "urn:dataset:copy",
    rows: copiedRows,
    inputSources: { [copyRule.params.input]: source },
    ruleCatalogue: [...f.options.ruleCatalogue, [copyRule]],
  };
  expect(() => new LocalDatasetHolder(copied)).toThrow("rule-not-accepted");
  expectSum(await f.population(0), 30);
  const holderState = freshHolderState(f.options.holderState.store);
  expect(() => new LocalDatasetHolder({ ...copied, holderState })).toThrow("rule-not-accepted");
  const emptyHolderState = freshHolderState(new MemoryStateStore());
  expect(
    () =>
      new LocalDatasetHolder({
        ...copied,
        holderState: emptyHolderState,
        rows: [...f.options.rows, ...copiedRows],
        inputSources: { [kind]: source, ...copied.inputSources },
      }),
  ).toThrow("rule-not-accepted");
});

it("refuses to load rows whose input kind has no declared source", async () => {
  const f = await sumFixture([[0, 1]]);
  expect(() => new LocalDatasetHolder({ ...f.options, inputSources: {} })).toThrow(
    "rule-not-accepted",
  );
});

it.each([
  "population",
  "subject",
] as const)("refuses both query scopes when saved version 7 %s history has no source bindings", async (scope) => {
  const f = await sumFixture([
    [0, 1],
    [0, 1, 2],
  ]);
  if (scope === "population") expectSum(await f.population(0), 30);
  else expectSum(await f.subject(0), 10);

  const history = f.options.holderState.load();
  expect(history.version).toBe(7);
  const saved = f.options.holderState.store.load();
  const sourcesKey = "dataset-input-sources:urn:holder";
  delete saved.domain[sourcesKey];
  const store = MemoryStateStore.from(saved);
  const renamed = { ...f.sum, params: { ...f.sum.params, input: "research.renamed" } };
  const options = {
    ...f.options,
    rows: f.options.rows.map((row) => ({
      ...row,
      claims: row.claims.map((claim) => ({ ...claim, claimType: renamed.params.input })),
    })),
    inputSources: { [renamed.params.input]: required(f.options.inputSources[f.sum.params.input]) },
    ruleCatalogue: [[renamed]],
  };
  const resumed = new LocalDatasetHolder({ ...options, holderState: freshHolderState(store) });
  expect(await f.population(1, 2, resumed, renamed)).toEqual(ruleNotAccepted);
  expect(await f.subject(2, undefined, resumed, renamed)).toEqual(ruleNotAccepted);
  expect(store.load().domain[sourcesKey]).toBeUndefined();
  expect(resumed.options.holderState.load().readers).toEqual(history.readers);

  const fresh = new LocalDatasetHolder({
    ...options,
    holderState: freshHolderState(new MemoryStateStore()),
  });
  expectSum(await f.subject(2, undefined, fresh, renamed), 30);
  expectSum(await f.population(1, 2, fresh, renamed), 60);
});

it("groups a derived view with the raw input atoms of its dependencies", async () => {
  const f = await sumFixture([
    [0, 1],
    [0, 1, 2],
  ]);
  const sum = f.sum;
  const count: DerivationRule = {
    ...sum,
    id: "urn:research-count",
    output: "research.derived-count",
    template: "count",
  };
  const average: DerivationRule = {
    ...sum,
    id: "urn:research-average",
    output: "research.average",
    template: "ratio",
    params: { numerator: sum.output, denominator: count.output },
  };
  const protocol = { ...f.populationProtocol(1, average), rules: [sum, count, average] };
  const grant = await f.grant({ id: "urn:average-grant", protocol: [protocol], minimumPeople: 2 });
  expectSum(await f.service.query(await f.request({ grant, protocol })), 20);
  const releases = required(f.options.holderState.load().readers["urn:reader"]);
  const evaluations = required(releases.populations[0]).rules;
  expect(evaluations).toHaveLength(2);
  const atoms = [0, 1, 2].map((i) => ({
    person: person(i),
    kind: sum.params.input,
    values: { value: (i + 1) * 10 },
    ordinal: 1,
  }));
  expect(evaluations.map(({ records }) => records)).toEqual([atoms, atoms]);
  expect(await f.population(0)).toEqual(ruleNotAccepted);
  expectSum(await f.population(1), 60);
});

function consentSpend(service: LocalDatasetHolder, jws: string) {
  return service.options.holderState.store.load().domain[
    `query-consent-payload:${digestOf(payload(jws))}`
  ];
}

it("releases Sam with Alex's co-consent and durably records both people’s known records and caps", async () => {
  const dir = mkdtempSync(join(tmpdir(), "query-co-consent-"));
  const path = join(dir, "state.nq");
  const store = new FileStateStore(path);
  try {
    const f = await sumFixture(
      [
        [0, 1],
        [0, 1, 2],
      ],
      { store },
    );
    const sam = await f.sumConsent(0);
    const alex = await f.sumConsent(1);
    expectSum(await f.population(0), 30);
    expect(await f.subject(0)).toEqual(ruleNotAccepted);
    expectSum(await f.subject(0, [alex]), 10);

    const expectCommitted = (service: LocalDatasetHolder) => {
      const releases = service.options.holderState.load().readers["urn:reader"];
      expect(releases?.known.map(({ person }) => person)).toEqual([person(0), person(1)]);
      expect(consentSpend(service, sam)).toEqual({ count: 1 });
      expect(consentSpend(service, alex)).toEqual({ count: 1 });
    };
    expectCommitted(f.service);
    expectSum(await f.population(0), 30);
    expect(await f.population(1)).toEqual(ruleNotAccepted);
    store.close();
    const reopened = new FileStateStore(path);
    try {
      const resumed = new LocalDatasetHolder({
        ...f.options,
        holderState: freshHolderState(reopened),
      });
      expectCommitted(resumed);
      expectSum(await f.population(0, 2, resumed), 30);
      expect(await f.subject(1, undefined, resumed)).toEqual(ruleNotAccepted);
      expect(await f.population(1, 2, resumed)).toEqual(ruleNotAccepted);
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  ["reader", { reader: { party: "urn:another-reader" } }, 1, "not-authorised"],
  ["purpose", { purpose: "urn:another-purpose" }, 1, "purpose-not-permitted"],
  ["rules", { rules: [digestOf("unrelated rule")] }, 1, "purpose-not-permitted"],
  ["holder", { holder: "urn:another-holder" }, 1, "not-authorised"],
  ["expired", { validUntil: "2026-11-12T00:00:00Z" }, 1, "expired"],
  ["signature", {}, 0, "not-authorised"],
  ["unknown payload field", { unexpected: true }, 1, "malformed"],
] as const)("masks and logs a co-consent with invalid %s", async (_label, patch, signer, reason) => {
  const f = await sumFixture([[0, 1]]);
  expectSum(await f.population(0), 30);
  const events: TraceEventInput[] = [];
  const service = new LocalDatasetHolder({ ...f.options, sink: (event) => events.push(event) });
  expect(await f.subject(0, [await f.sumConsent(1, patch, signer)], service)).toEqual(
    ruleNotAccepted,
  );
  expect(events).toEqual([
    expect.objectContaining({
      part: "inbound-gate",
      kind: "decision",
      check: "authority",
      reason: "rule-not-accepted",
      outcome: "refuse",
    }),
  ]);
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "query-release-check", verdict: "fail", reason }),
  );
});

it("refuses a co-consent with a corrupted signature", async () => {
  const f = await sumFixture([[0, 1]]);
  expectSum(await f.population(0), 30);
  const [header, body, signature] = (await f.sumConsent(1)).split(".");
  const bad = `${header}.${body}.${signature?.startsWith("A") ? "B" : "A"}${signature?.slice(1)}`;
  expect(await f.subject(0, [bad])).toEqual(ruleNotAccepted);
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "query-release-check",
      verdict: "fail",
      reason: "bad-signature",
    }),
  );
});

it("rejects the subject, repeated people, and oversized co-consent arrays", async () => {
  const f = await sumFixture([[0, 1]]);
  expectSum(await f.population(0), 30);
  const alex = await f.sumConsent(1);
  for (const coConsents of [
    [await f.sumConsent(0), alex],
    [alex, alex],
    [alex, await f.sumConsent(1, { id: "urn:another-alex-consent" })],
    Array<string>(17).fill("x"),
  ]) {
    expect(await f.subject(0, coConsents)).toEqual(ruleNotAccepted);
    expect(consentSpend(f.service, alex)).toBeUndefined();
  }
  expectSum(await f.subject(0, [alex]), 10);
});

it("checks all co-consents even when they are unneeded, and leaves valid ones unspent", async () => {
  const f = await sumFixture([[0, 1]]);
  const wrongReader = await f.sumConsent(1, { reader: { party: "urn:another-reader" } });
  expect(await f.subject(0, [wrongReader])).toEqual(ruleNotAccepted);
  const alex = await f.sumConsent(1);
  expectSum(await f.subject(0, [alex]), 10);
  expect(
    f.options.holderState.load().readers["urn:reader"]?.known.map(({ person }) => person),
  ).toEqual([person(0)]);
  expect(consentSpend(f.service, alex)).toBeUndefined();
  expectSum(await f.subject(1), 20);
});

it("refuses withdrawn or capped co-consents even when they are unneeded", async () => {
  const f = await sumFixture([[0, 1]]);
  const withdrawn = await f.sumConsent(1, { id: "urn:withdrawn" });
  const capped = await f.sumConsent(1);
  await f.service.withdrawConsent(withdrawn);
  expectSum(await f.subject(1), 20);
  for (const [coConsent, reason] of [
    [withdrawn, "status-withdrawn"],
    [capped, "limit-exceeded"],
  ] as const) {
    expect(await f.subject(0, [coConsent])).toEqual(ruleNotAccepted);
    expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "query-release-check", verdict: "fail", reason }),
    );
  }
  expect(consentSpend(f.service, capped)).toEqual({ count: 1 });
});

it("uses both co-consents for a three-person group and refuses to split their joint value", async () => {
  const f = await sumFixture([
    [0, 1, 2],
    [0, 1],
  ]);
  expectSum(await f.population(0, 3), 60);
  const alex = await f.sumConsent(1);
  const kim = await f.sumConsent(2);
  expect(await f.subject(0, [alex])).toEqual(ruleNotAccepted);
  expect(consentSpend(f.service, alex)).toBeUndefined();
  expectSum(await f.subject(0, [alex, kim]), 10);
  const releases = required(f.options.holderState.load().readers["urn:reader"]);
  expect(releases).toMatchObject({
    known: [expect.objectContaining({ person: person(0) })],
    excludedPeople: [person(1), person(2)],
  });
  expect(releases.coConsented?.map(({ records }) => records.map(({ person }) => person))).toEqual([
    [person(1), person(2)],
  ]);
  expect(consentSpend(f.service, alex)).toEqual({ count: 1 });
  expect(consentSpend(f.service, kim)).toEqual({ count: 1 });
  expect(await f.population(1)).toEqual(ruleNotAccepted);
});

it("checks other groups before committing joint co-consenter exclusions", async () => {
  const f = await sumFixture(
    [
      [0, 1, 2],
      [1, 2, 3],
    ],
    { secondInput: [1, 2, 3] },
  );
  const secondary = {
    ...f.sum,
    id: "urn:secondary-sum",
    params: { ...f.sum.params, input: "research.second" },
  };
  expectSum(await f.population(0, 3), 60);
  expectSum(await f.population(1, 2, f.service, secondary), 90);
  const alex = await f.sumConsent(1);
  const kim = await f.sumConsent(2);
  expect(await f.subject(0, [alex, kim])).toEqual(ruleNotAccepted);
  expect(consentSpend(f.service, alex)).toBeUndefined();
  expect(consentSpend(f.service, kim)).toBeUndefined();
  expect(f.options.holderState.load().readers["urn:reader"]).toMatchObject({ known: [] });
});

it("refuses a subject release if Alex withdraws their co-consent during signing", async () => {
  const f = await sumFixture([[0, 1]]);
  expectSum(await f.population(0), 30);
  const sam = await f.sumConsent(0);
  const alex = await f.sumConsent(1);
  await duringAnswerSigning(
    (answer) => answer.subject === person(0),
    () => f.service.withdrawConsent(alex),
    async () => expect(await f.subject(0, [alex])).toEqual(ruleNotAccepted),
  );
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "query-release-check",
      verdict: "fail",
      reason: "status-withdrawn",
    }),
  );
  expect(
    f.options.holderState.load().readers["urn:reader"]?.known.map(({ person }) => person),
  ).toEqual([]);
  expect(consentSpend(f.service, sam)).toBeUndefined();
  expect(consentSpend(f.service, alex)).toBeUndefined();
});

it("rechecks a co-consent cap spent by another answer during signing", async () => {
  const f = await sumFixture([[0, 1]]);
  expectSum(await f.population(0), 30);
  const alex = await f.sumConsent(1);
  const otherSamConsent = await f.sumConsent(0, { id: "urn:other-sam-consent" });
  await duringAnswerSigning(
    (answer) => answer.subject === person(0),
    async () => expectSum(await f.subject(1, [otherSamConsent]), 20),
    async () => expect(await f.subject(0, [alex])).toEqual(ruleNotAccepted),
  );
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "query-release-check",
      verdict: "fail",
      reason: "limit-exceeded",
    }),
  );
  expect(consentSpend(f.service, alex)).toEqual({ count: 1 });
  expect(consentSpend(f.service, await f.sumConsent(0))).toBeUndefined();
});

it("leaves a co-consent unspent if another release makes it unnecessary during signing", async () => {
  const f = await sumFixture([[0, 1]]);
  expectSum(await f.population(0), 30);
  const alex = await f.sumConsent(1, { id: "urn:other-alex-consent" });
  const otherSamConsent = await f.sumConsent(0, { id: "urn:other-sam-consent" });
  await duringAnswerSigning(
    (answer) => answer.subject === person(0),
    async () => expectSum(await f.subject(1, [otherSamConsent]), 20),
    async () => expectSum(await f.subject(0, [alex]), 10),
  );
  expect(consentSpend(f.service, alex)).toBeUndefined();
});

it("requires the digests of the root and every dependency rule in a co-consent", async () => {
  const f = await sumFixture([[0, 1]]);
  const sum = f.sum;
  const ratio = {
    id: "urn:co-consent-ratio",
    output: "research.ratio",
    template: "ratio",
    inputsFrom: sum.inputsFrom,
    assurances: sum.assurances,
    params: { numerator: sum.output, denominator: sum.output },
  };
  const protocol = { rule: ratio.id, rules: [sum, ratio] };
  const rules = protocol.rules.map(digestOf);
  const grant = await f.service.issueSubjectGrant(
    await f.declaration({ protocol: [protocol], consent: await f.sumConsent(0, { rules }) }),
  );
  const withoutDependency = await f.sumConsent(1, { rules: [digestOf(ratio)] });
  expect(await f.query({ grant, protocol, coConsents: [withoutDependency] })).toEqual(
    ruleNotAccepted,
  );
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "query-release-check",
      verdict: "fail",
      reason: "purpose-not-permitted",
    }),
  );
  const withExtraRule = await f.sumConsent(1, { rules: [...rules, digestOf("another rule")] });
  expectSum(await f.query({ grant, protocol, coConsents: [withExtraRule] }), 1);
  expect(f.options.holderState.load().readers["urn:reader"]?.known).toEqual([
    expect.objectContaining({ person: person(0), aggregate: "other" }),
  ]);
  expect(consentSpend(f.service, withExtraRule)).toBeUndefined();
});

it("records and spends only the co-consenter whose records clear a failing group", async () => {
  const f = await sumFixture([
    [0, 1],
    [2, 3],
  ]);
  expectSum(await f.population(0), 30);
  expectSum(await f.population(1), 70);
  const alex = await f.sumConsent(1);
  const bob = await f.sumConsent(2);
  expectSum(await f.subject(0, [alex, bob]), 10);
  expect(consentSpend(f.service, alex)).toEqual({ count: 1 });
  expect(consentSpend(f.service, bob)).toBeUndefined();
  expect(
    f.options.holderState.load().readers["urn:reader"]?.known.map(({ person }) => person),
  ).toEqual([person(0), person(1)]);
});

it.each([
  false,
  true,
])("requires matching terms only for a relied-on co-consent (%s)", async (needed) => {
  const f = await sumFixture([[0, 1]]);
  if (needed) expectSum(await f.population(0), 30);
  const alex = await f.sumConsent(1, {
    terms: { policy: { ...terms.policy, id: "urn:other-terms" } },
  });
  const result = await f.subject(0, [alex]);
  if (needed) {
    expect(result).toEqual(ruleNotAccepted);
    expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "query-release-check", reason: "terms-not-acceptable" }),
    );
  } else expectSum(result, 10);
  expect(consentSpend(f.service, alex)).toBeUndefined();
});

it("refuses co-consents on a population query", async () => {
  const f = await sumFixture([[0, 1]]);
  const protocol = f.populationProtocol(0);
  const grant = await f.grant({ protocol: [protocol], minimumPeople: 2 });
  expect(await f.service.query(await f.request({ grant, protocol, coConsents: [] }))).toEqual(
    ruleNotAccepted,
  );
  expectSum(await f.service.query(await f.request({ grant, protocol })), 30);
});

it("refuses a subject sum after releasing the full and nested population totals", async () => {
  const f = await sumFixture([
    [0, 1, 2, 3],
    [0, 1],
  ]);
  expectSum(await f.population(0), 100);
  expectSum(await f.population(1), 30);
  expect(await f.subject(2)).toEqual(ruleNotAccepted);
});

it("refuses the nested population total after releasing the subject and full total", async () => {
  const f = await sumFixture([
    [0, 1, 2, 3],
    [0, 1],
  ]);
  expectSum(await f.subject(2), 30);
  expectSum(await f.population(0), 100);
  expect(await f.population(1)).toEqual(ruleNotAccepted);
});

it.each([
  [0, 1, 60],
  [1, 0, 30],
])("refuses the second total when cohorts %i and %i differ by one person", async (first, second, value) => {
  const f = await sumFixture([
    [0, 1, 2],
    [0, 1],
  ]);
  expectSum(await f.population(first), value);
  expect(await f.population(second)).toEqual(ruleNotAccepted);
});

it("refuses a repeat after expiry would change the sum from 60 to 30", async () => {
  const f = await sumFixture([[0, 1, 2]], { expires: 2 });
  const protocol = f.populationProtocol(0);
  const grant = await f.grant({ protocol: [protocol], minimumPeople: 2, relatedQueryCap: 2 });
  const ask = () => f.request({ grant, protocol }).then((request) => f.service.query(request));
  expectSum(await ask(), 60);
  f.advance("2026-11-14T00:00:00Z");
  expect(await ask()).toEqual(ruleNotAccepted);
  const control = new LocalDatasetHolder({
    ...f.options,
    holderState: freshHolderState(new MemoryStateStore()),
  });
  expectSum(await control.query(await f.request({ grant, protocol })), 30);
});

it.each([
  [0, 1, 60],
  [1, 0, 70],
])("refuses the second non-nested total for cohorts %i and %i", async (first, second, value) => {
  const f = await sumFixture([
    [0, 1, 2],
    [0, 1, 3],
  ]);
  expectSum(await f.population(first), value);
  expect(await f.population(second)).toEqual(ruleNotAccepted);
});

it.each([
  false,
  true,
])("blocks the re-review's overlapping totals with subject first = %s", async (subjectFirst) => {
  const f = await sumFixture([
    [0, 1, 2],
    [1, 2, 3],
  ]);
  if (subjectFirst) expectSum(await f.subject(0), 10);
  expectSum(await f.population(0), 60);
  expect(await f.population(1)).toEqual(ruleNotAccepted);
  if (!subjectFirst) expectSum(await f.subject(0), 10);
});

it("refuses every other Fano-plane line after the first line at minimum two", async () => {
  const lines = [
    [0, 1, 2],
    [0, 3, 4],
    [0, 5, 6],
    [1, 3, 5],
    [1, 4, 6],
    [2, 3, 6],
    [2, 4, 5],
  ];
  const f = await sumFixture(lines);
  expectSum(await f.population(0), 60);
  for (let i = 1; i < lines.length; i++) expect(await f.population(i)).toEqual(ruleNotAccepted);
});

it("uses one population history across two datasets of a holder", async () => {
  const f = await sumFixture([
    [0, 1, 2],
    [0, 1],
  ]);
  const other = new LocalDatasetHolder({ ...f.options, dataset: "urn:other-dataset" });
  expectSum(await f.population(0), 60);
  expect(await f.population(1, 2, other)).toEqual(ruleNotAccepted);
});

it("uses the largest minimum of the answers that counted a group", async () => {
  const f = await sumFixture([
    [0, 1, 2, 3, 4, 5],
    [0, 1],
  ]);
  expectSum(await f.population(0, 3), 210);
  expect(await f.population(1, 2)).toEqual(ruleNotAccepted);
});

it("allows an identical repeat and a disjoint cohort", async () => {
  const f = await sumFixture([
    [0, 1],
    [2, 3],
  ]);
  expectSum(await f.population(0), 30);
  expectSum(await f.population(0), 30);
  expectSum(await f.population(1), 70);
  expect(f.options.holderState.load().readers["urn:reader"]?.populations).toHaveLength(3);
});

it("allows groups whose members have all received subject answers", async () => {
  const f = await sumFixture([[0, 1, 2, 3], [0, 1], [2, 3], [2]]);
  expectSum(await f.subject(2), 30);
  expectSum(await f.subject(3), 40);
  expectSum(await f.population(0), 100);
  expectSum(await f.population(1), 30);
  expectSum(await f.population(2), 70);
  expect(await f.population(3)).toEqual({ ok: false, reason: "prohibited" });
});

it("allows a below-minimum group entirely covered by subject answers", async () => {
  const f = await sumFixture([
    [0, 1, 2, 3],
    [0, 1, 2],
  ]);
  expectSum(await f.subject(3), 40);
  expectSum(await f.population(0, 3), 100);
  expectSum(await f.population(1, 3), 60);
});

it.each([
  { secondInput: [0], value: undefined },
  { secondInput: [0, 1], value: 2 },
  { secondInput: [0, 1, 2], value: 1 },
])("checks each rule's input records in a compound answer (value = $value)", async ({
  secondInput,
  value,
}) => {
  const f = await sumFixture([[0, 1, 2]], { secondInput });
  const primary = f.populationProtocol(0);
  const sum = f.sum;
  const second = {
    ...sum,
    id: "urn:second-sum",
    output: "research.second-sum",
    params: { ...sum.params, input: "research.second", completeness: "research.second-complete" },
  };
  const protocol = {
    cohort: primary.cohort,
    rule: "urn:ratio",
    rules: [
      sum,
      second,
      {
        id: "urn:ratio",
        output: "research.ratio",
        template: "ratio",
        inputsFrom: sum.inputsFrom,
        assurances: sum.assurances,
        params: { numerator: sum.output, denominator: second.output },
      },
    ],
  };
  const grant = await f.grant({ id: "urn:compound-grant", protocol: [protocol], minimumPeople: 2 });
  const answer = await f.service.query(await f.request({ grant, protocol }));
  if (value !== undefined) {
    expectSum(answer, value);
    const releases = required(f.options.holderState.load().readers["urn:reader"]);
    expect(releases.populations).toHaveLength(1);
    const recorded = required(releases.populations[0]);
    expect(recorded.minimumPeople).toBe(2);
    const [first, other] = recorded.rules.map(({ records }) => records);
    const primaryInputs = [0, 1, 2].map((i) => ({
      person: person(i),
      kind: sum.params.input,
      values: { value: (i + 1) * 10 },
      ordinal: 1,
    }));
    const secondInputs = secondInput.map((i) => ({
      ...required(primaryInputs[i]),
      kind: second.params.input,
    }));
    expect(first).toEqual(primaryInputs);
    expect(other).toEqual(secondInputs);
  } else {
    expect(answer).toEqual(ruleNotAccepted);
    expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({
        type: "query-release-check",
        check: "disclosure",
        reason: "rule-not-accepted",
      }),
    );
  }
});

it("refuses January–February after January when only A added a record", async () => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecord: { person: 0, value: 7, date: "2026-02-01" },
  });
  const january = {
    ...f.sum,
    params: { ...f.sum.params, period: { start: "2026-01", end: "2026-01" } },
  };
  const throughFebruary = {
    ...january,
    id: "urn:longer-sum",
    params: { ...january.params, period: { start: "2026-01", end: "2026-02" } },
  };
  expectSum(await f.population(0, 2, f.service, january), 30);
  expect(await f.population(0, 2, f.service, throughFebruary)).toEqual(ruleNotAccepted);
  const control = new LocalDatasetHolder({
    ...f.options,
    holderState: freshHolderState(new MemoryStateStore()),
  });
  expectSum(await f.population(0, 2, control, throughFebruary), 37);
});

function periodRule(
  base: Awaited<ReturnType<typeof sumFixture>>["sum"],
  start: string,
  end: string,
  template: "sum" | "count" | "min" | "max" = "sum",
): Extract<DerivationRule, { params: { completeness: string } }> {
  return {
    ...base,
    id: `urn:${template}:${start}:${end}`,
    template,
    params: { ...base.params, period: { start, end } },
  };
}

it.each([
  "population-first",
  "subject-first",
] as const)("checks separate monthly totals against a combined subject sum (%s)", async (order) => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecords: [
      { person: 0, date: "2026-02-01", value: 5 },
      { person: 1, date: "2026-02-01", value: 6 },
    ],
  });
  const { service } = f;
  const january = periodRule(f.sum, "2026-01", "2026-01");
  const february = periodRule(f.sum, "2026-02", "2026-02");
  const both = periodRule(f.sum, "2026-01", "2026-02");
  const ownSum = () => f.subject(0, undefined, service, both);
  if (order === "population-first") {
    expectSum(await f.population(0, 2, service, january), 30);
    expectSum(await f.population(0, 2, service, february), 11);
    expect(await ownSum()).toEqual(ruleNotAccepted);
  } else {
    expectSum(await ownSum(), 15);
    expect(await f.population(0, 2, service, january)).toEqual(ruleNotAccepted);
    expect(await f.population(0, 2, service, february)).toEqual(ruleNotAccepted);
  }
});

it("refuses a two-person total after an answer about one of those people", async () => {
  const f = await sumFixture([[0, 1]]);
  expectSum(await f.subject(0), 10);
  expect(await f.population(0)).toEqual(ruleNotAccepted);
});

it("allows a subject answer after a ten-person average", async () => {
  const cohort = Array.from({ length: 10 }, (_, i) => i);
  const f = await sumFixture([cohort], { secondInput: cohort });
  const rows = f.options.rows.map((row) => ({
    ...row,
    claims: row.claims.map((claim) =>
      claim.claimType === "research.second" ? { ...claim, value: 1 } : claim,
    ),
  }));
  const service = new LocalDatasetHolder({ ...f.options, rows });
  const weight = {
    ...f.sum,
    id: "urn:weight-sum",
    output: "research.weight-sum",
    params: { ...f.sum.params, input: "research.second" },
  };
  const average: DerivationRule = {
    id: "urn:average",
    output: "research.average",
    template: "ratio",
    inputsFrom: f.sum.inputsFrom,
    assurances: f.sum.assurances,
    params: { numerator: f.sum.output, denominator: weight.output },
  };
  const protocol = {
    ...f.populationProtocol(0),
    rules: [average, f.sum, weight],
    rule: average.id,
  };
  const grant = await f.grant({ protocol: [protocol], minimumPeople: 9 });
  expectSum(await service.query(await f.request({ grant, protocol })), 55);
  expectSum(await f.subject(0, undefined, service), 10);
});

it("requires a singleton's subject aggregate to match each population calculation", async () => {
  const f = await sumFixture([[0, 1, 2]]);
  const max = periodRule(f.sum, "2026-11", "2026-11", "max");
  expectSum(await f.population(0), 60);
  expectSum(await f.population(0, 2, f.service, max), 30);
  expect(await f.subject(0)).toEqual(ruleNotAccepted);
});

it.each([
  "population-first",
  "subject-first",
] as const)("shares input records across a renamed rule (%s)", async (order) => {
  const f = await sumFixture([[0, 1]]);
  const renamed = { ...f.sum, id: "urn:renamed-sum", output: "research.renamed" };
  if (order === "population-first") {
    expectSum(await f.population(0), 30);
    expect(await f.subject(0, undefined, f.service, renamed)).toEqual(ruleNotAccepted);
    expect(await f.subject(0)).toEqual(ruleNotAccepted);
  } else {
    expectSum(await f.subject(0, undefined, f.service, renamed), 10);
    expect(await f.population(0)).toEqual(ruleNotAccepted);
  }
});

it.each([
  2, 3,
])("protects a three-person total against renamed subject rules at minimum %i", async (minimum) => {
  const f = await sumFixture([[0, 1, 2]]);
  const renamed = { ...f.sum, id: "urn:renamed-sum" };
  expectSum(await f.population(0, minimum), 60);
  const first = await f.subject(2, undefined, f.service, renamed);
  if (minimum === 2) expectSum(first, 30);
  else expect(first).toEqual(ruleNotAccepted);
  expect(await f.subject(1, undefined, f.service, renamed)).toEqual(ruleNotAccepted);
});

it("refuses the second subject period after a January–February population total", async () => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecords: [
      { person: 0, date: "2026-02-01", value: 5 },
      { person: 1, date: "2026-02-01", value: 6 },
    ],
  });
  const { service } = f;
  const january = periodRule(f.sum, "2026-01", "2026-01");
  const february = periodRule(f.sum, "2026-02", "2026-02");
  const both = periodRule(f.sum, "2026-01", "2026-02");
  expectSum(await f.population(0, 2, service, both), 41);
  expectSum(await f.subject(0, undefined, service, january), 10);
  expect(await f.subject(0, undefined, service, february)).toEqual(ruleNotAccepted);
});

it.each([
  false,
  true,
])("refuses the third-period sum (direct February comparison = %s)", async (direct) => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecords: [
      { person: 0, date: "2026-02-01", value: 5 },
      { person: 1, date: "2026-02-01", value: 6 },
      { person: 0, date: "2026-03-01", value: 7 },
    ],
  });
  const { service } = f;
  const january = periodRule(f.sum, "2026-01", "2026-01");
  const february = periodRule(f.sum, "2026-02", "2026-02");
  const janFeb = periodRule(f.sum, "2026-01", "2026-02");
  const febMar = periodRule(f.sum, "2026-02", "2026-03");
  if (direct) expectSum(await f.population(0, 2, service, february), 11);
  else {
    expectSum(await f.population(0, 2, service, january), 30);
    expectSum(await f.population(0, 2, service, janFeb), 41);
  }
  expect(await f.population(0, 2, service, febMar)).toEqual(ruleNotAccepted);
  const control = new LocalDatasetHolder({
    ...service.options,
    holderState: freshHolderState(new MemoryStateStore()),
  });
  expectSum(await f.population(0, 2, control, febMar), 18);
});

it.each([
  "count",
  "max",
] as const)("applies record grouping to a two-period %s", async (template) => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecord: { person: 0, value: 50, date: "2026-02-01" },
  });
  const january = periodRule(f.sum, "2026-01", "2026-01", template);
  const both = periodRule(f.sum, "2026-01", "2026-02", template);
  const candidate =
    template === "count"
      ? {
          ...both,
          params: { ...f.sum.params, period: { start: "2026-01", end: "2026-02" }, field: "note" },
        }
      : both;
  expectSum(await f.population(0, 2, f.service, january), template === "count" ? 2 : 20);
  expect(await f.population(0, 2, f.service, candidate)).toEqual(ruleNotAccepted);
});

it.each([
  ["sum", false, 30],
  ["sum", true, 40],
  ["count", false, 2],
  ["count", true, 3],
] as const)("refuses a %s after a duplicate occurrence changes (duplicate first = %s)", async (template, duplicateFirst, firstValue) => {
  const f = await sumFixture([[0, 1]]);
  const rows = structuredClone(f.options.rows) as DatasetRow[];
  const claims = required(rows[0]).claims;
  claims.push({ ...required(claims[0]) });
  const duplicate = new LocalDatasetHolder({ ...f.options, rows, dataset: "urn:duplicate" });
  const rule = periodRule(f.sum, "2026-11", "2026-11", template);
  const [first, second] = duplicateFirst ? [duplicate, f.service] : [f.service, duplicate];
  expectSum(await f.population(0, 2, first, rule), firstValue);
  expect(await f.population(0, 2, second, rule)).toEqual(ruleNotAccepted);
});

it.each([
  ["sum", 50, 30],
  ["count", 50, 2],
  ["max", 50, 20],
  ["min", 5, 10],
] as const)("uses %s contributions when an export relabels units and adds a record", async (template, extra, firstValue) => {
  const f = await sumFixture([[0, 1]]);
  const makeExport = (unit: string): DatasetRow[] =>
    f.options.rows.map((row) => ({
      ...row,
      claims: row.claims.map((claim) => ({ ...claim, unit })),
    }));
  const original = new LocalDatasetHolder({ ...f.options, rows: makeExport("first") });
  const rows = makeExport("second");
  const relabelled = new LocalDatasetHolder({ ...f.options, rows, dataset: "urn:relabelled" });
  const expandedRows = structuredClone(rows);
  const claims = required(expandedRows[0]).claims;
  claims.push({ ...required(claims[0]), value: extra });
  const expanded = new LocalDatasetHolder({
    ...f.options,
    rows: expandedRows,
    dataset: "urn:expanded",
  });
  const rule = periodRule(f.sum, "2026-11", "2026-11", template);
  expectSum(await f.population(0, 2, original, rule), firstValue);
  expect(await f.population(0, 2, expanded, rule)).toEqual(ruleNotAccepted);
  expectSum(await f.population(0, 2, relabelled, rule), firstValue);
});

it.each([
  ["validUntil", "2027-01-01T00:00:00Z", "2027-02-01T00:00:00Z"],
  ["date", "2026-11-02", "2026-11-18"],
  ["currency", "USD", "EUR"],
  ["unit", "hours", "minutes"],
  ["unaggregatedScore", 11, 29],
] as const)("refuses counts of five and nine across exports that change %s", async (field, before, after) => {
  for (const expandedFirst of [false, true]) {
    const f = await sumFixture(
      [
        [0, 1],
        [0, 1, 2],
      ],
      {
        extraRecords: [0, 0, 1, 2, 2, 2].map((person) => ({ person, value: 10 })),
      },
    );
    const exportRows = (annotation: string | number) =>
      f.options.rows.map((row) => ({
        ...row,
        claims: row.claims.map((claim) => ({ ...claim, [field]: annotation })),
      }));
    const narrow = new LocalDatasetHolder({ ...f.options, rows: exportRows(before) });
    const wide = new LocalDatasetHolder({
      ...f.options,
      dataset: "urn:expanded",
      rows: exportRows(after),
    });
    const count = periodRule(f.sum, "2026-11", "2026-11", "count");
    const releases = [
      { cohort: 0, holder: narrow, value: 5 },
      { cohort: 1, holder: wide, value: 9 },
    ];
    if (expandedFirst) releases.reverse();
    const first = required(releases[0]);
    const second = required(releases[1]);
    expectSum(await f.population(first.cohort, 2, first.holder, count), first.value);
    expect(await f.population(second.cohort, 2, second.holder, count)).toEqual(ruleNotAccepted);
  }
});

it.each([
  ["2026-01", 2],
  ["2026-02", 3],
] as const)("checks the January and January–February sums against a count through %s", async (end, countValue) => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecord: { person: 0, value: 7, date: "2026-02-01" },
  });
  const count = periodRule(f.sum, "2026-01", end, "count");
  const january = periodRule(f.sum, "2026-01", "2026-01");
  const both = periodRule(f.sum, "2026-01", "2026-02");
  expectSum(await f.population(0, 2, f.service, count), countValue);
  const januaryAnswer = await f.population(0, 2, f.service, january);
  if (end === "2026-01") expectSum(januaryAnswer, 30);
  else expect(januaryAnswer).toEqual(ruleNotAccepted);
  if (end === "2026-02") {
    expectSum(await f.population(0, 2, f.service, both), 37);
    return;
  }
  expect(await f.population(0, 2, f.service, both)).toEqual(ruleNotAccepted);
});

it("sums the same atoms across exports despite cancellation", async () => {
  const f = await sumFixture([[0, 1, 2, 3, 4]]);
  const values = [Number.MAX_VALUE, -Number.MAX_VALUE, 1, Number.MAX_VALUE, -Number.MAX_VALUE];
  const view = (dataset: string, order: number[]) =>
    new LocalDatasetHolder({
      ...f.options,
      dataset,
      rows: order.map((i) => {
        const row = required(f.options.rows[i]);
        return {
          ...row,
          claims: row.claims.map((claim) => ({
            ...claim,
            value: required(values[i]),
            note: dataset,
          })),
        };
      }),
    });
  expectSum(await f.population(0, 2, view("urn:forward", [0, 1, 2, 3, 4])), 1);
  expectSum(await f.population(0, 2, view("urn:reverse", [4, 3, 2, 1, 0])), 1);
});

it("compares a count with a sum of ones over a wider cohort", async () => {
  const f = await sumFixture([
    [0, 1],
    [0, 1, 2],
  ]);
  const sum = { ...f.sum, params: { ...f.sum.params, field: "weight" } };
  const service = new LocalDatasetHolder({
    ...f.options,
    ruleCatalogue: [...f.options.ruleCatalogue, [sum]],
    rows: f.options.rows.map((row) => ({
      ...row,
      claims: row.claims.map((claim) => ({ ...claim, weight: 1 })),
    })),
  });
  const count = periodRule(f.sum, "2026-11", "2026-11", "count");
  expectSum(await f.population(0, 2, service, count), 2);
  expect(await f.population(1, 2, service, sum)).toEqual(ruleNotAccepted);
});

it.each([
  "count",
  "sum",
] as const)("blocks the five-record count and eighteen-unit fixed-weight sum (%s first)", async (first) => {
  const f = await sumFixture(
    [
      [0, 1],
      [0, 1, 2],
    ],
    {
      extraRecords: [0, 0, 1, 2, 2, 2].map((person) => ({ person, value: 10 })),
    },
  );
  const count = periodRule(f.sum, "2026-11", "2026-11", "count");
  const sum = { ...f.sum, params: { ...f.sum.params, field: "weight" } };
  const service = new LocalDatasetHolder({
    ...f.options,
    ruleCatalogue: [...f.options.ruleCatalogue, [sum]],
    rows: f.options.rows.map((row) => ({
      ...row,
      claims: row.claims.map((claim) => ({ ...claim, weight: 2 })),
    })),
  });
  const run = (aggregate: "count" | "sum") =>
    aggregate === "count" ? f.population(0, 2, service, count) : f.population(1, 2, service, sum);
  expectSum(await run(first), first === "count" ? 5 : 18);
  expect(await run(first === "count" ? "sum" : "count")).toEqual(ruleNotAccepted);
});

it("shares count atoms with an all-ones field", async () => {
  const f = await sumFixture(
    [
      [0, 1],
      [0, 2],
    ],
    {
      extraRecord: { person: 0, value: 50 },
    },
  );
  const rows = f.options.rows.map((row) => ({
    ...row,
    claims: row.claims.map((claim) => ({ ...claim, unit: 1 })),
  }));
  const count = periodRule(f.sum, "2026-11", "2026-11", "count");
  const unit = { ...f.sum, params: { ...f.sum.params, field: "unit" } };
  const service = new LocalDatasetHolder({
    ...f.options,
    ruleCatalogue: [...f.options.ruleCatalogue, [unit]],
    rows,
  });

  expectSum(await f.population(0, 2, service, count), 3);
  expect(await f.population(1, 2, service, unit)).toEqual(ruleNotAccepted);
  expectSum(await f.population(0, 2, service, unit), 3);
  expectSum(await f.population(0, 2, service, f.sum), 80);
  expect(await f.population(1, 2, service, f.sum)).toEqual(ruleNotAccepted);
});

it("records the same full vectors when aggregating different numeric fields", async () => {
  const f = await sumFixture([
    [0, 1],
    [0, 2],
  ]);
  const rows = f.options.rows.map((row) => ({
    ...row,
    claims: row.claims.map((claim) => ({ ...claim, unit: Number(claim.value) + 1 })),
  }));
  const unit = { ...f.sum, params: { ...f.sum.params, field: "unit" } };
  const service = new LocalDatasetHolder({
    ...f.options,
    ruleCatalogue: [...f.options.ruleCatalogue, [unit]],
    rows,
  });
  expectSum(await f.population(0, 2, service), 30);
  expect(await f.population(1, 2, service, unit)).toEqual(ruleNotAccepted);
  expectSum(await f.population(0, 2, service, unit), 32);
  const [first, second] = required(
    service.options.holderState.load().readers["urn:reader"],
  ).populations;
  const value = required(first).rules[0];
  const units = required(second).rules[0];
  expect(required(value).records).toEqual(required(units).records);
  expect(required(units).records).toEqual(
    [10, 20].map((value, i) => ({
      values: { unit: value + 1, value },
      person: person(i),
      kind: f.sum.params.input,
      ordinal: 1,
    })),
  );
});

it("recognizes a known sum when another field has equal values on the same atoms", async () => {
  const f = await sumFixture([
    [0, 1, 2],
    [0, 1],
  ]);
  const other = { ...f.sum, params: { ...f.sum.params, field: "other" } };
  const service = new LocalDatasetHolder({
    ...f.options,
    ruleCatalogue: [...f.options.ruleCatalogue, [other]],
    rows: f.options.rows.map((row) => ({
      ...row,
      claims: row.claims.map((claim) => ({ ...claim, other: required(claim.value) })),
    })),
  });
  expectSum(await f.subject(2, undefined, service, other), 30);
  expectSum(await f.population(0, 2, service), 60);
  expectSum(await f.population(1, 2, service), 30);
});

it("refuses to treat a sum of different values as known merely because its atoms match", async () => {
  const f = await sumFixture([[0, 1, 2]]);
  const other = { ...f.sum, params: { ...f.sum.params, field: "other" } };
  const service = new LocalDatasetHolder({
    ...f.options,
    ruleCatalogue: [...f.options.ruleCatalogue, [other]],
    rows: f.options.rows.map((row) => ({
      ...row,
      claims: row.claims.map((claim) => ({ ...claim, other: Number(claim.value) + 1 })),
    })),
  });
  expectSum(await f.subject(2, undefined, service, other), 31);
  expect(await f.population(0, 2, service)).toEqual(ruleNotAccepted);
});

it("uses the historical aggregate's operand to check current co-consented inputs", async () => {
  const f = await sumFixture([[0, 1]]);
  const other = { ...f.sum, params: { ...f.sum.params, field: "other" } };
  const service = new LocalDatasetHolder({
    ...f.options,
    ruleCatalogue: [...f.options.ruleCatalogue, [other]],
    rows: f.options.rows.map((row, i) => ({
      ...row,
      claims: row.claims.map((claim) => ({
        ...claim,
        other: i === 0 ? required(claim.value) : 50,
      })),
    })),
  });
  expectSum(await f.population(0, 2, service), 30);
  const consent = await f.sumConsent(1, { rules: [digestOf(other)] });
  expectSum(await f.subject(0, [consent], service, other), 10);
  expect(consentSpend(service, consent)).toEqual({ count: 1 });
  expectSum(await f.population(0, 2, service), 30);
});

it("keeps changes to a numeric contribution visible after a count release", async () => {
  const f = await sumFixture([[0, 1]]);
  const count = periodRule(f.sum, "2026-11", "2026-11", "count");
  const rows = structuredClone(f.options.rows) as DatasetRow[];
  const claims = required(rows[0]).claims;
  claims[0] = { ...required(claims[0]), value: 50 };
  const changed = new LocalDatasetHolder({ ...f.options, rows, dataset: "urn:changed" });
  expectSum(await f.population(0, 2, f.service, count), 2);
  expectSum(await f.population(0), 30);
  expect(await f.population(0, 2, changed)).toEqual(ruleNotAccepted);
});

it.each([
  "count",
  "max",
] as const)("does not treat a subject %s as a multi-record sum", async (template) => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecords: [
      { person: 0, date: "2026-02-01", value: 5 },
      { person: 1, date: "2026-02-01", value: 6 },
    ],
  });
  const sum = periodRule(f.sum, "2026-01", "2026-02");
  const other = periodRule(f.sum, "2026-01", "2026-02", template);
  expectSum(await f.subject(0, undefined, f.service, other), template === "count" ? 2 : 10);
  expectSum(await f.subject(1, undefined, f.service, sum), 26);
  expect(await f.population(0, 2, f.service, sum)).toEqual(ruleNotAccepted);
});

it("matches an annualised subject sum to the same unscaled population inputs", async () => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecords: [
      { person: 0, date: "2026-02-01", value: 5 },
      { person: 1, date: "2026-02-01", value: 6 },
    ],
  });
  const rows = f.options.rows.map((row) => ({
    ...row,
    claims: row.claims.map((claim) => ({ ...claim, month: String(claim.date).slice(0, 7) })),
  }));
  const service = new LocalDatasetHolder({ ...f.options, rows });
  const sum = periodRule(f.sum, "2026-01", "2026-02");
  const annualised: DerivationRule = {
    ...sum,
    id: "urn:annualised",
    template: "annualise-consecutive-months",
    params: { input: sum.params.input, field: "value", months: 2, period: sum.params.period },
  };
  expectSum(await f.subject(0, undefined, service, annualised), 90);
  expect(await f.population(0, 2, service, sum)).toEqual(ruleNotAccepted);
  expectSum(await f.subject(1, undefined, service, sum), 26);
  expectSum(await f.population(0, 2, service, sum), 41);
});

it("keeps a January co-consenter protected after consenting to a January–February total", async () => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecords: [
      { person: 0, date: "2026-02-01", value: 5 },
      { person: 1, date: "2026-02-01", value: 6 },
    ],
  });
  const january = periodRule(f.sum, "2026-01", "2026-01");
  const both = periodRule(f.sum, "2026-01", "2026-02");
  expectSum(await f.population(0, 2, f.service, both), 41);
  const alex = await f.sumConsent(1, { rules: [digestOf(both)] });
  expectSum(await f.subject(0, [alex], f.service, both), 15);
  expectSum(await f.population(0, 2, f.service, both), 41);
  expect(await f.population(0, 2, f.service, january)).toEqual(ruleNotAccepted);
  expect(await f.subject(0, undefined, f.service, january)).toEqual(ruleNotAccepted);
});

it("does not infer a co-consenter's record from a population maximum bounded by the subject", async () => {
  const f = await sumFixture([[0, 1]]);
  const max = periodRule(f.sum, "2026-11", "2026-11", "max");
  expectSum(await f.population(0, 2, f.service, max), 20);
  const sam = await f.sumConsent(0, { rules: [digestOf(max)] });
  expectSum(await f.subject(1, [sam], f.service, max), 20);
  const releases = required(f.options.holderState.load().readers["urn:reader"]);
  expect(releases.known.map(({ person }) => person)).toEqual([person(1)]);
  expect(releases.excludedPeople).toEqual([person(0)]);
  expect(await f.population(0)).toEqual(ruleNotAccepted);
});

it("matches input records across datasets despite metadata changes", async () => {
  const f = await sumFixture([[0, 1]]);
  const rows = structuredClone(f.options.rows) as DatasetRow[];
  const claims = required(rows[0]).claims;
  claims[0] = { ...required(claims[0]), id: "urn:reimported", note: "re-imported" };
  const other = new LocalDatasetHolder({ ...f.options, rows, dataset: "urn:other-dataset" });
  expectSum(await f.population(0), 30);
  expect(await f.subject(0)).toEqual(ruleNotAccepted);
  expect(await f.subject(0, undefined, other)).toEqual(ruleNotAccepted);
  expectSum(await f.population(0, 2, other), 30);
});

it("matches monthly input records across overlapping rules and claim packaging", async () => {
  const f = await sumFixture([[0, 1]], { date: "2026-01-01" });
  const rows = f.options.rows.map(({ person, labels }, index) => ({
    person,
    labels,
    claims: [
      {
        claimType: f.sum.params.input,
        monthly: [
          { month: "2026-01", value: 10 * (index + 1), note: "first import" },
          { month: "2026-02", value: 5 + index, note: "second import" },
        ],
      },
    ],
  }));
  const january = periodRule(f.sum, "2026-01", "2026-01");
  const february = periodRule(f.sum, "2026-02", "2026-02");
  const both = periodRule(f.sum, "2026-01", "2026-02");
  const service = new LocalDatasetHolder({ ...f.options, rows });
  const other = new LocalDatasetHolder({
    ...f.options,
    dataset: "urn:unpacked",
    rows: rows.map(({ person, labels, claims }) => ({
      person,
      labels,
      claims: claims.flatMap(({ claimType, monthly }) =>
        monthly.map(({ month, value }) => ({ claimType, month, value })),
      ),
    })),
  });
  expectSum(await f.population(0, 2, service, both), 41);
  expectSum(await f.subject(0, undefined, other, january), 10);
  expect(await f.subject(0, undefined, other, february)).toEqual(ruleNotAccepted);
});

it("refuses a release when one person adds a record and only another person's metadata changes", async () => {
  const f = await sumFixture([[0, 1]]);
  const rows = structuredClone(f.options.rows) as DatasetRow[];
  const first = required(rows[0]).claims;
  const second = required(rows[1]).claims;
  first.push({ ...required(first[0]), date: "2026-11-02", value: 7 });
  second[0] = { ...required(second[0]), note: "re-imported" };
  const other = new LocalDatasetHolder({ ...f.options, rows, dataset: "urn:other-dataset" });
  expectSum(await f.population(0), 30);
  expect(await f.population(0, 2, other)).toEqual(ruleNotAccepted);
});

it("uses the current records of a co-consenter for the input kind named by the candidate rule", async () => {
  const f = await sumFixture([[0, 1]], {
    date: "2026-01-01",
    extraRecord: { person: 1, value: 6, date: "2026-02-01" },
  });
  const january = periodRule(f.sum, "2026-01", "2026-01");
  const both = periodRule(f.sum, "2026-01", "2026-02");
  expectSum(await f.population(0, 2, f.service, both), 36);
  const alex = await f.sumConsent(1, { rules: [digestOf(january)] });
  expectSum(await f.subject(0, [alex], f.service, january), 10);
  expect(f.options.holderState.load().readers["urn:reader"]?.known).toEqual([
    expect.objectContaining({ person: person(0), aggregate: "sum", records: [expect.any(Object)] }),
    expect.objectContaining({
      person: person(1),
      aggregate: "sum",
      records: [expect.any(Object), expect.any(Object)],
    }),
  ]);
  expect(consentSpend(f.service, alex)).toEqual({ count: 1 });
  expectSum(await f.population(0, 2, f.service, both), 36);
});

it("refuses a 37-to-30 repeat when C loses a record and both people still contribute", async () => {
  const f = await sumFixture([[0, 1]], {
    extraRecord: { person: 1, value: 7, validUntil: "2026-11-14T00:00:00Z" },
  });
  expectSum(await f.population(0), 37);
  f.advance("2026-11-14T00:00:00Z");
  expect(await f.population(0)).toEqual(ruleNotAccepted);
  const control = new LocalDatasetHolder({
    ...f.options,
    holderState: freshHolderState(new MemoryStateStore()),
  });
  expectSum(await f.population(0, 2, control), 30);
});

it("keeps X input records known and protects the same person's Y records", async () => {
  const f = await sumFixture(
    [
      [0, 1, 2],
      [0, 1],
    ],
    { secondInput: [0, 1, 2] },
  );
  const y = { ...f.sum, id: "urn:rule-y", params: { ...f.sum.params, input: "research.second" } };
  expectSum(await f.subject(2), 30);
  expectSum(await f.population(0, 2, f.service, y), 60);
  expect(await f.population(1, 2, f.service, y)).toEqual(ruleNotAccepted);
  expectSum(await f.population(0), 60);
  expectSum(await f.population(1), 30);
});

it("allows a population group known under X and protects Y after an X co-consent", async () => {
  const f = await sumFixture([[0, 1]], { secondInput: [0, 1] });
  const y = { ...f.sum, id: "urn:rule-y", params: { ...f.sum.params, input: "research.second" } };
  expectSum(await f.population(0), 30);
  expectSum(await f.population(0, 2, f.service, y), 30);
  expectSum(await f.subject(0, [await f.sumConsent(1)]), 10);
  expectSum(await f.population(0), 30);
  expect(await f.subject(0, undefined, f.service, y)).toEqual(ruleNotAccepted);
});

it("refuses a co-consent when the person's current inputs differ from their recorded inputs", async () => {
  const f = await sumFixture(
    [
      [0, 1, 2],
      [0, 1],
    ],
    {
      extraRecord: { person: 1, value: 7, validUntil: "2026-11-14T00:00:00Z" },
    },
  );
  expectSum(await f.population(1), 37);
  f.advance("2026-11-14T00:00:00Z");
  const alex = await f.sumConsent(1);
  expect(await f.subject(0, [alex])).toEqual(ruleNotAccepted);
  expect(consentSpend(f.service, alex)).toBeUndefined();
});

it("excludes C from the minimum and refuses a nested group with only that legacy subject", async () => {
  const f = await sumFixture([
    [0, 1],
    [0, 1, 2],
  ]);
  const declaration = await f.declaration({ subject: person(2), consent: await f.sumConsent(2) });
  const store = f.options.holderState.store;
  const state = store.load();
  state.domain["subject-query-grants"] = {
    [digestOf(declaration)]: await signStatement(f.holder, subjectGrantTyp, declaration),
  };
  store.save(state);
  expectSum(await f.population(0), 30);
  expect(await f.population(1)).toEqual(ruleNotAccepted);
});

it("preserves old population releases and refuses queries with their incomplete record history", async () => {
  const f = await sumFixture([[0, 1]]);
  const store = f.options.holderState.store;
  const state = store.load();
  const old = [{ minimumPeople: 2, contributors: [[person(0), person(1)]] }];
  state.domain["dataset-holder:urn:holder"] = {
    version: 2,
    grants: {},
    withdrawn: [],
    readers: { "urn:reader": { subjects: [person(0)], populations: old } },
  };
  store.save(state);
  expect(await f.population(0)).toEqual(ruleNotAccepted);
  expect(await f.subject(0)).toEqual(ruleNotAccepted);
  expect(f.options.holderState.load().readers["urn:reader"]).toMatchObject({
    known: [],
    legacySubjects: [person(0)],
    legacyPopulations: old,
  });
});

it("preserves rule-era history and refuses both grants when it cannot recover individual records", async () => {
  const f = await sumFixture([[0, 1]]);
  const consent = await f.sumConsent(0);
  const grant = await f.service.issueSubjectGrant(
    await f.declaration({ protocol: [{ rules: [f.sum], rule: f.sum.id }], consent }),
  );
  const store = f.options.holderState.store;
  const state = store.load();
  const registry = f.options.holderState.load(state);
  const legacy = { person: person(0), rule: digestOf(f.sum), records: digestOf([10]) };
  const old = [{ minimumPeople: 2, rules: [{ contributions: [legacy] }] }];
  state.domain["dataset-holder:urn:holder"] = {
    ...registry,
    version: 3,
    readers: { "urn:reader": { known: [legacy], populations: old } },
  };
  store.save(state);
  expect(await f.population(0)).toEqual(ruleNotAccepted);
  expect(await f.query({ grant, protocol: { rules: [f.sum], rule: f.sum.id } })).toEqual(
    ruleNotAccepted,
  );
  expect(f.options.holderState.load()).toMatchObject({
    version: 7,
    grants: registry.grants,
    readers: {
      "urn:reader": {
        known: [],
        legacySubjects: [person(0)],
        legacyPopulations: old,
        legacyKnown: [legacy],
      },
    },
  });
});

it("retains version 4 history and refuses releases without projection or multiplicity data", async () => {
  const f = await sumFixture([[0, 1]]);
  const consent = await f.sumConsent(0);
  const grant = await f.service.issueSubjectGrant(
    await f.declaration({ protocol: [{ rules: [f.sum], rule: f.sum.id }], consent }),
  );
  const store = f.options.holderState.store;
  const state = store.load();
  const registry = f.options.holderState.load(state);
  const record = { person: person(0), kind: f.sum.params.input, digest: digestOf(10) };
  const old = [{ minimumPeople: 2, rules: [{ records: [record] }] }];
  state.domain["dataset-holder:urn:holder"] = {
    ...registry,
    version: 4,
    readers: {
      "urn:reader": { known: [record], populations: old, excludedPeople: [person(1)] },
    },
  };
  store.save(state);
  expect(await f.population(0)).toEqual(ruleNotAccepted);
  expect(await f.query({ grant, protocol: { rules: [f.sum], rule: f.sum.id } })).toEqual(
    ruleNotAccepted,
  );
  expect(f.options.holderState.load().readers["urn:reader"]).toMatchObject({
    known: [],
    legacySubjects: [person(0)],
    excludedPeople: [person(1)],
    legacyPopulations: old,
    legacyKnown: [record],
  });
});

it.each([
  5, 6,
] as const)("retains version %i release records and refuses queries without vectors", async (version) => {
  const f = await sumFixture([[0, 1]]);
  const store = f.options.holderState.store;
  const state = store.load();
  const record = (i: number) => {
    const contribution = (i + 1) * 10;
    return {
      person: person(i),
      kind: f.sum.params.input,
      ordinal: 1,
      ...(version === 6
        ? { contribution }
        : { projection: ["row.value"], fields: { "row.value": digestOf([contribution]) } }),
    };
  };
  const old = [
    {
      minimumPeople: 2,
      rules: [{ aggregate: "sum", field: "value", records: [record(0), record(1)] }],
    },
  ];
  const known = [{ person: person(0), ...required(old[0]?.rules[0]), records: [record(0)] }];
  const coConsented = [{ records: [record(1)] }];
  state.domain["dataset-holder:urn:holder"] = {
    version,
    grants: {},
    withdrawn: [],
    readers: {
      "urn:reader": { known, populations: old, coConsented, excludedPeople: [person(1)] },
    },
  };
  store.save(state);
  expect(await f.population(0)).toEqual(ruleNotAccepted);
  expect(await f.subject(0)).toEqual(ruleNotAccepted);
  expect(f.options.holderState.load().readers["urn:reader"]).toMatchObject({
    known: [],
    populations: [],
    legacySubjects: [person(0), person(1)],
    legacyPopulations: old,
    legacyKnown: known,
    legacyCoConsented: coConsented,
  });
});

it.each([
  "population",
  "subject",
] as const)("refuses both query scopes after the catalogue changes with %s history", async (scope) => {
  const f = await sumFixture([[0, 1]], { secondInput: [0, 1] });
  const kind = f.sum.params.input;
  const count = periodRule(f.sum, "2026-11", "2026-11", "count");
  if (scope === "population") expectSum(await f.population(0, 2, f.service, count), 2);
  else expectSum(await f.subject(0, undefined, f.service, count), 1);
  const store = f.options.holderState.store;
  const registry = f.options.holderState.load();
  expect(registry.readers["urn:reader"]?.aggregableFields).toEqual({ [kind]: digestOf(["value"]) });
  const extra = { ...f.sum, params: { ...f.sum.params, field: "weight" } };
  const changed = new LocalDatasetHolder({
    ...f.options,
    holderState: freshHolderState(store),
    ruleCatalogue: [...f.options.ruleCatalogue, [extra]],
  });
  expect(await f.population(0, 2, changed, count)).toEqual(ruleNotAccepted);
  expect(await f.subject(1, undefined, changed, count)).toEqual(ruleNotAccepted);
  expect(changed.options.holderState.load().readers["urn:reader"]?.aggregableFields).toEqual({
    [kind]: digestOf(["value"]),
  });
  const second = { ...f.sum, params: { ...f.sum.params, input: "research.second" } };
  expectSum(await f.population(0, 2, changed, second), 30);
});

it("keeps population release history on file-store reopen and after grant expiry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "population-history-"));
  const path = join(dir, "state.nq");
  const store = new FileStateStore(path);
  try {
    const f = await sumFixture(
      [
        [0, 1, 2],
        [0, 1],
      ],
      { store },
    );
    expectSum(await f.population(0), 60);
    store.close();
    const reopened = new FileStateStore(path);
    try {
      const resumed = new LocalDatasetHolder({
        ...f.options,
        holderState: freshHolderState(reopened),
      });
      f.advance("2026-12-02T00:00:00Z");
      const protocol = f.populationProtocol(1);
      const grant = await f.grant({
        id: "urn:after-restart",
        protocol: [protocol],
        minimumPeople: 2,
        validUntil: "2027-01-01T00:00:00Z",
      });
      expect(await resumed.query(await f.request({ grant, protocol }))).toEqual(ruleNotAccepted);
      expect(resumed.options.holderState.load().readers["urn:reader"]?.populations).toHaveLength(1);
    } finally {
      reopened.close();
    }
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("rechecks population groups when another total is released during signing", async () => {
  const f = await sumFixture([
    [0, 1, 2],
    [0, 1],
  ]);
  await duringAnswerSigning(
    () => true,
    async () => expectSum(await f.population(1), 30),
    async () => expect(await f.population(0)).toEqual(ruleNotAccepted),
  );
  expect(f.options.holderState.load().readers["urn:reader"]?.populations).toHaveLength(1);
});

it.each([
  "subject",
  "grant",
  "consent",
  "task",
  "no presented grant",
])("refuses a forwarded compact answer with a mismatched %s", async (mismatch) => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "mortgage-income-answer");
  const intake = required(scenario.trust.sources["north-agent"]);
  required(intake.find((r) => r.source === "https://paywell.example/#org")).subjects = "any";
  scenario.branches = [];
  scenario.expect = [];
  const query = LocalDatasetHolder.prototype.query;
  let forwarded: string | undefined;
  const enter = vi.spyOn(GateMemory.prototype, "enter");
  const holder = vi.spyOn(LocalDatasetHolder.prototype, "query").mockImplementation(async function (
    this: LocalDatasetHolder,
    request: string,
  ) {
    const answer = await query.call(this, request);
    if (!answer.ok) throw new Error("the fixture should reach Paywell's answer");
    const wrong = payload(answer.jws);
    if (mismatch === "subject") wrong.subject = "https://alex.example/#me";
    if (mismatch === "grant") wrong.derivation.queryGrant = digestOf("different grant");
    if (mismatch === "consent") wrong.derivation.subjectConsent = digestOf("different consent");
    forwarded = await signStatement(this.options.key, TYP.statement, wrong);
    return answer;
  });
  try {
    const control = required((await runScenario(profile, scenario, { compare: false }))[0]);
    expect(required(control.trace).events).toContainEqual(
      expect.objectContaining({
        agent: "north-agent",
        outcome: "admit",
        part: "inbound-gate",
      }),
    );
    if (mismatch === "task")
      expect(
        enter.mock.calls
          .filter(([, item]) => item.claimType === "income.gross.annual")
          .map(([task]) => task),
      ).toEqual(["urn:scenario:mortgage-income-answer:ask-payroll"]);
  } finally {
    holder.mockRestore();
    enter.mockRestore();
  }
  const admit = scenario.script.find((step) => step.type === "admit-derived");
  if (admit?.type !== "admit-derived") throw new Error("missing admission step");
  admit.jws = required(forwarded);
  if (mismatch === "no presented grant") scenario.script = [admit];
  else if (mismatch !== "task") admit.queryStep = "ask-payroll";
  scenario.result = { outcome: "refuse", check: "source", reason: "source-not-authoritative" };
  const run = required((await runScenario(profile, scenario, { compare: false }))[0]);
  expect(required(run.trace).events).toContainEqual(
    expect.objectContaining({
      agent: "north-agent",
      check: "source",
      verdict: "fail",
      reason: "source-not-authoritative",
      rule: expect.objectContaining({ id: "DA-13" }),
    }),
  );
  expect(
    required(run.trace).events.some(
      (event) =>
        event.outcome === "admit" && event.agent === "north-agent" && event.part === "inbound-gate",
    ),
  ).toBe(false);
});

it("checks the issuer and task of a relayed origin-hosted subject answer", async () => {
  const at = "2026-11-13T09:00:00.000Z";
  const register = "https://register.example/";
  const issuer = "https://paywell.example/#org";
  const other = "https://harbour.example/#org";
  const subject = "https://sam.example/#me";
  const taskId = "urn:payroll-task";
  const key = await testKey("query/relayed-register");
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:reader",
    keys: [
      { kid: key.kid, alg: key.alg, publicJwk: key.publicJwk, role: "issuer", subject: register },
    ],
    sourceAuthority: [
      {
        id: "urn:register-rule",
        version: "1",
        source: register,
        claimTypes: ["source.address"],
        subjects: [issuer, other],
      },
      ...[issuer, other].map((source, index) => ({
        id: `urn:rule:${index}`,
        version: "1",
        source,
        claimTypes: ["mortgage.product"],
        subjects: [subject],
      })),
    ],
  });
  const directory = new FictionalOriginDirectory({ identity: register, key }, at);
  const grant = digestOf("presented grant");
  const consent = digestOf("consent");
  for (const [source, host] of [
    [issuer, "paywell"],
    [other, "harbour"],
  ] as const)
    await directory.publish(`https://${host}.example/income`, {
      id: `urn:answer:${host}`,
      issuer: source,
      subject,
      claimType: "mortgage.product",
      method: "published-by-lender",
      issuedAt: at,
      derivation: { queryGrant: grant, subjectConsent: consent },
    });
  const gate = new InboundGate({
    identity: { actor: "urn:reader:actor", party: "urn:reader" },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => at,
    record: () => {},
    gate: { originHosted: new OriginHostedVerifier(register, directory.fetch) },
    memory: new GateMemory(),
    agreementTerms: () => undefined,
    presentedSubjectGrant: (digest, task) =>
      digest === grant ? { issuer, subject, consent, taskMatches: task === taskId } : undefined,
  });
  const assess = (host: string, task: string) =>
    gate.assessClaim(
      {
        role: "credential",
        format: "origin-hosted",
        value: directory.locator(`urn:answer:${host}`),
      },
      subject,
      undefined,
      task,
    );
  expect(await assess("paywell", taskId)).toMatchObject({ verdict: "pass" });
  for (const checked of [
    await assess("harbour", taskId),
    await assess("paywell", "urn:other-task"),
  ])
    expect(checked).toMatchObject({
      verdict: "fail",
      reason: "source-not-authoritative",
      rule: { id: "DA-13" },
    });
});

it("runs a consent withdrawal step and refuses the later dataset query", async () => {
  const root = join(import.meta.dirname, "..");
  const { profile, scenario } = loadCase(root, "mortgage-income-answer");
  const query = required(scenario.script.find((step) => step.type === "dataset-query"));
  scenario.branches = [];
  scenario.expect = [];
  scenario.stress = ["authority"];
  scenario.script = [
    {
      id: "withdraw-consent",
      agent: query.agent,
      type: "withdraw-subject-consent",
      holder: "paywell",
      consent: "sam-payroll-consent",
    },
    query,
  ];
  scenario.result = { outcome: "refuse", check: "authority", reason: "rule-not-accepted" };
  const raw = JSON.parse(readFileSync(join(root, "scenarios/mortgage-income-answer.json"), "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "withdraw-subject-consent-"));
  try {
    const path = join(dir, "mortgage-income-answer.json");
    writeFileSync(path, JSON.stringify({ ...raw, script: scenario.script, branches: [] }));
    const { dataset } = await readCaseGraph(path);
    expect(
      dataset.countQuads(
        null,
        "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
        "https://w3id.org/jeswr/awp/scenario#WithdrawSubjectConsentStep",
        null,
      ),
    ).toBe(1);
    const run = required(
      (
        await runScenario(
          profile,
          { ...scenario, script: loadScenario(path).script },
          { compare: false },
        )
      )[0],
    );
    const events = required(run.trace).events.filter((event) => event.agent === "paywell");
    expect(events).toEqual([
      expect.objectContaining({
        outcome: "refuse",
        check: "authority",
        reason: "rule-not-accepted",
      }),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("refuses consent terms that allow another purpose or wider sharing", async () => {
  const f = await subjectFixture();
  for (const permission of [
    { ...terms.policy.permissions[0], constraints: [] },
    {
      type: "permission",
      action: "distribute",
      constraints: terms.policy.permissions[0]?.constraints,
    },
    {
      type: "permission",
      action: "distribute",
      constraints: [
        ...required(terms.policy.permissions[0]).constraints,
        {
          leftOperand: "recipient",
          operator: "isAnyOf",
          rightOperand: ["urn:reader", "urn:other"],
        },
      ],
    },
  ]) {
    const broad = { policy: { ...terms.policy, permissions: [permission] } };
    const declaration = await f.declaration({ consent: await f.consent({ terms: broad }) });
    await expect(f.service.issueSubjectGrant(declaration)).rejects.toThrow();
    expect(
      await f.query({ grant: await signStatement(f.holder, subjectGrantTyp, declaration) }),
    ).toEqual(ruleNotAccepted);
  }
});

it("releases just one answer for simultaneous queries using the same consent", async () => {
  const f = await subjectFixture();
  const grant = await f.service.issueSubjectGrant(await f.declaration());
  const select = vi.spyOn(
    LocalDatasetHolder.prototype as unknown as {
      subjectRows(subject: string): DatasetRow[];
    },
    "subjectRows",
  );
  try {
    await duringAnswerSigning(
      (answer) => Boolean((answer.derivation as JsonObject).subjectConsent),
      async () =>
        expect(await f.query({ grant }, new LocalDatasetHolder(f.options))).toEqual(
          ruleNotAccepted,
        ),
      async () => expect((await f.query({ grant })).ok).toBe(true),
    );
    expect(f.service.count(f.consentDigest)).toBe(1);
    expect(select).toHaveBeenCalledTimes(1);
  } finally {
    select.mockRestore();
  }
});

it("does not repeat a released query number after an earlier concurrent refusal", async () => {
  const f = await subjectFixture();
  const consent = await f.consent({ maxAnswers: 2 });
  const grant = await f.service.issueSubjectGrant(
    await f.declaration({ consent, relatedQueryCap: 2 }),
  );
  async function queryNumber() {
    const answer = await f.query({ grant });
    if (!answer.ok) throw new Error("missing answer");
    return payload(answer.jws).derivation.query;
  }
  let firstReleased: number | undefined;
  await duringAnswerSigning(
    (answer) => Boolean((answer.derivation as JsonObject).subjectConsent),
    async () => {
      firstReleased = await queryNumber();
      throw new Error("injected earlier signing failure");
    },
    async () => expect(await f.query({ grant })).toEqual(ruleNotAccepted),
  );
  expect(firstReleased).toBe(2);
  expect(await queryNumber()).toBe(3);
  expect(await f.query({ grant })).toEqual(ruleNotAccepted);
});

it("reverifies consent with the current pin even for a registered grant", async () => {
  const f = await subjectFixture();
  const grant = await f.service.issueSubjectGrant(await f.declaration());
  const trust = await TrustStore.load({
    ...f.options.trust.data,
    keys: f.options.trust.data.keys.filter((key) => key.subject !== person(0)),
  });
  const service = new LocalDatasetHolder({ ...f.options, trust });
  expect(await f.query({ grant }, service)).toEqual(ruleNotAccepted);
  expect(service.count(f.consentDigest)).toBe(0);
  expect((await f.query({ grant })).ok).toBe(true);
});

it("binds the subject grant to the reader actor, reader party and dataset", async () => {
  const f = await subjectFixture();
  const other = await testKey("query/other-actor");
  const trust = await TrustStore.load({
    ...f.options.trust.data,
    keys: [...f.options.trust.data.keys, f.pin(other, "actor", "urn:reader:actor", person(1))],
  });
  const service = new LocalDatasetHolder({ ...f.options, trust });
  const otherDataset = new LocalDatasetHolder({ ...f.options, dataset: "urn:other-dataset" });
  const actorGrant = await service.issueSubjectGrant(
    await f.declaration({
      reader: { actor: "urn:different-actor", party: "urn:reader" },
    }),
  );
  expect(await f.query({ grant: actorGrant }, service)).toEqual(ruleNotAccepted);

  const grant = await service.issueSubjectGrant(await f.declaration({ id: "urn:bound-grant" }));
  const rep = await signStatement(required(f.subjects[1]), TYP.representation, {
    type: "RepresentationStatement",
    id: "urn:other-rep",
    party: person(1),
    actor: "urn:reader:actor",
    actorKid: other.kid,
    operations: ["urn:op:dataset-query"],
    validFrom: "2026-11-13T00:00:00Z",
    validUntil: expiry,
    issuedAt: f.options.now(),
  });
  const incoming = payload(
    await f.request({
      grant,
      representation: rep,
      subject: person(0),
      party: person(1),
      protocol: f.protocol,
    }),
  );
  expect(
    await service.query(await signStatement(other, "awp-dataset-query+jws", incoming)),
  ).toEqual(ruleNotAccepted);
  expect(await f.query({ grant }, otherDataset)).toEqual(ruleNotAccepted);
  expect((await f.query({ grant }, service)).ok).toBe(true);
});

it("checks that subject grants authorize only holder inputs and by-source rules", async () => {
  const f = await subjectFixture();
  for (const patch of [
    { inputsFrom: ["urn:holder", "urn:foreign"] },
    { assurances: ["recomputed"] },
  ]) {
    const rule = { ...required(f.protocol.rules[0]), ...patch };
    const protocol = { ...f.protocol, rules: [rule] };
    const consent = await f.consent({ rules: [digestOf(rule)] });
    const declaration = await f.declaration({ protocol: [protocol], consent });
    const token = await signStatement(f.holder, subjectGrantTyp, declaration);
    const holderState = f.options.holderState;
    const state = holderState.store.load();
    const registry = holderState.load(state);
    registry.grants[digestOf(declaration)] = expiry;
    holderState.save(state, registry);
    expect(await f.query({ grant: token, protocol })).toEqual(ruleNotAccepted);
    await expect(f.service.issueSubjectGrant(declaration)).rejects.toThrow(
      "consent is not accepted",
    );
  }
});

it("rejects a foreign row even when subject selection returns it", async () => {
  const f = await subjectFixture();
  const selection = vi.spyOn(
    f.service as unknown as { subjectRows(subject: string): DatasetRow[] },
    "subjectRows",
  );
  selection.mockReturnValue(
    f.options.rows
      .slice(0, 2)
      .map((row, i) =>
        i === 0
          ? row
          : { ...row, claims: [{ ...required(row.claims[0]), claimType: "unrelated.kind" }] },
      ),
  );
  expect(await f.query()).toEqual(ruleNotAccepted);
  expect(selection).toHaveBeenCalledWith(person(0));
  expect(f.service.count(f.consentDigest)).toBe(0);
});

it.each(["withdrawal", "expiry"])("rechecks subject %s after signing", async (event) => {
  const f = await subjectFixture();
  const consent = await f.consent();
  const grant = await f.service.issueSubjectGrant(await f.declaration({ consent }));
  await duringAnswerSigning(
    (answer) => Boolean((answer.derivation as JsonObject).subjectConsent),
    async () => {
      if (event === "withdrawal") await f.service.withdrawConsent(consent);
      else f.advance(expiry);
    },
    async () => {
      expect(await f.query({ grant })).toEqual(ruleNotAccepted);
      expect(f.service.count(f.consentDigest)).toBe(0);
    },
  );
});

it("rechecks the subject release registry after signing a population answer", async () => {
  const original = await subjectFixture();
  const f = await subjectFixture(undefined, original.options.rows.slice(0, 2));
  const subjectGrant = await f.service.issueSubjectGrant(await f.declaration());
  const populationGrant = await f.grant({ minimumPeople: 2 });
  await duringAnswerSigning(
    (answer) => !(answer.derivation as JsonObject).subjectConsent,
    async () => expect((await f.query({ grant: subjectGrant })).ok).toBe(true),
    async () =>
      expect(await f.service.query(await f.request({ grant: populationGrant }))).toEqual(
        ruleNotAccepted,
      ),
  );
});

it("rechecks prior population releases after signing a subject answer", async () => {
  const original = await subjectFixture();
  const f = await subjectFixture(undefined, original.options.rows.slice(0, 2));
  const subjectGrant = await f.service.issueSubjectGrant(await f.declaration());
  const populationGrant = await f.grant({ minimumPeople: 2 });
  await duringAnswerSigning(
    (answer) => Boolean((answer.derivation as JsonObject).subjectConsent),
    async () =>
      expect((await f.service.query(await f.request({ grant: populationGrant }))).ok).toBe(true),
    async () => {
      expect(await f.query({ grant: subjectGrant })).toEqual(ruleNotAccepted);
      expect(f.service.count(f.consentDigest)).toBe(0);
    },
  );
});

it("refuses a population answer when the grant expires during signing", async () => {
  const f = await fixture();
  const grant = await f.grant({ validUntil: expiry });
  await duringAnswerSigning(
    () => true,
    () => f.advance(expiry),
    async () => {
      expect(await f.service.query(await f.request({ grant }))).toEqual({
        ok: false,
        reason: "expired",
      });
    },
  );
  expect(f.options.holderState.load().readers["urn:reader"]).toBeUndefined();
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "query-release-check", verdict: "fail", reason: "expired" }),
  );
});

it.each([
  "subject",
  "population",
])("returns a committed %s answer if the trace sink throws", async (kind) => {
  const f = await subjectFixture();
  const service = new LocalDatasetHolder({
    ...f.options,
    sink: () => {
      throw new Error("injected trace failure");
    },
  });
  const result =
    kind === "subject" ? await f.query({}, service) : await service.query(await f.request());
  expect(result.ok).toBe(true);
  expect(service.count(kind === "subject" ? f.consentDigest : "urn:grant")).toBe(1);
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "query-trace-sink-failed",
      part: "outbound-gate",
      kind: "decision",
    }),
  );
});

it.each([
  { issuer: "urn:other-holder" },
  { dataset: "urn:other-dataset" },
  { reader: { actor: "urn:other-actor", party: "urn:reader" } },
  { reader: { actor: "urn:reader:actor", party: "urn:other-party" } },
])("masks population grant binding failures and records the reason (%j)", async (patch) => {
  const f = await fixture();
  const grant = await f.grant(patch);
  expect(await f.service.query(await f.request({ grant }))).toEqual(ruleNotAccepted);
  expect(f.options.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "service-check", verdict: "fail", reason: "not-authorised" }),
  );
});

it("checks the protected typ with an otherwise valid population grant payload", async () => {
  const f = await fixture();
  const good = await f.grant();
  const wrong = await signStatement(f.holder, "awp-unrelated+jws", payload(good));
  expect(await f.service.query(await f.request({ grant: wrong }))).toEqual(ruleNotAccepted);
  expect((await f.service.query(await f.request({ grant: good }))).ok).toBe(true);
});

it("emits one generic sink event for subject refusals while keeping private checks", async () => {
  const original = await subjectFixture();
  const f = await subjectFixture(undefined, original.options.rows.slice(1));
  const events: TraceEventInput[] = [];
  const service = new LocalDatasetHolder({ ...f.options, sink: (event) => events.push(event) });
  const consent = await f.consent();
  const grant = await service.issueSubjectGrant(await f.declaration({ consent }));
  const expectMasked = () => {
    expect(events.splice(0)).toEqual([
      {
        part: "inbound-gate",
        kind: "decision",
        check: "authority",
        verdict: "fail",
        outcome: "refuse",
        reason: "rule-not-accepted",
        caption: "The holder refuses the query.",
        gateRun: expect.any(Number),
      },
    ]);
  };
  expect(await f.query({ grant, subject: person(1) }, service)).toEqual(ruleNotAccepted);
  expectMasked();
  expect(await f.query({ grant }, service)).toEqual(ruleNotAccepted);
  expectMasked();
  await f.service.withdrawConsent(consent);
  expect(await f.query({ grant }, service)).toEqual(ruleNotAccepted);
  expectMasked();
  expect(f.options.ledger.entries().map(({ record }) => record)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "service-check", reason: "not-authorised" }),
      expect.objectContaining({ type: "query-release-check", reason: "prohibited" }),
      expect.objectContaining({ type: "subject-query-consent", reason: "status-withdrawn" }),
    ]),
  );
});

async function duringAnswerSigning(
  shouldPause: (answer: JsonObject) => boolean,
  runWhileSigning: () => unknown | Promise<unknown>,
  query: () => Promise<unknown>,
) {
  const sign = statements.signStatement;
  let paused = false;
  const mock = vi.spyOn(statements, "signStatement").mockImplementation(async (key, typ, value) => {
    const token = await sign(key, typ, value);
    if (!paused && typ === TYP.statement && shouldPause(value as JsonObject)) {
      paused = true;
      await runWhileSigning();
    }
    return token;
  });
  try {
    await query();
    expect(paused).toBe(true);
  } finally {
    mock.mockRestore();
  }
}

it("reads co-consent references from scenario JSON-LD and passes them to the holder", async () => {
  const root = join(import.meta.dirname, "..");
  const { profile, scenario } = loadCase(root, "mortgage-income-answer");
  const query = required(scenario.script.find((step) => step.type === "dataset-query"));
  const coConsents = ["sam-payroll-consent"];
  const raw = JSON.parse(readFileSync(join(root, "scenarios/mortgage-income-answer.json"), "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "query-co-consent-fixture-"));
  try {
    const path = join(dir, "mortgage-income-answer.json");
    writeFileSync(
      path,
      JSON.stringify({ ...raw, script: [{ ...query, coConsents }], branches: [] }),
    );
    const { dataset } = await readCaseGraph(path);
    const [list] = dataset.getQuads(
      null,
      "https://w3id.org/jeswr/awp/scenario#coConsents",
      null,
      null,
    );
    const [reference] = dataset.getQuads(
      required(list).object,
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#first",
      null,
      null,
    );
    expect(reference?.object.value).toBe(coConsents[0]);
    const authored = loadScenario(path);
    expect(authored.script).toEqual([{ ...query, coConsents }]);
    const run = required(
      (
        await runScenario(
          profile,
          {
            ...authored,
            expect: [],
            stress: ["authority"],
            result: { outcome: "refuse", check: "authority", reason: "rule-not-accepted" },
          },
          { compare: false },
        )
      )[0],
    );
    // The holder rejects Sam's own consent when the runner forwards it as a co-consent.
    expect(required(run.trace).events.filter((event) => event.agent === "paywell")).toEqual([
      expect.objectContaining({
        outcome: "refuse",
        check: "authority",
        reason: "rule-not-accepted",
      }),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function required<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("required capability value is missing");
  return value;
}

// AUTHORED-BY OpenAI Codex GPT-6
it.each([
  "derive",
  "use",
] as const)("counts answers for a %s consent, independently of aggregate size", async (action) => {
  const f = await subjectFixture();
  const purpose = "https://answerableagents.org/ns/purpose/marketing";
  const service = new LocalDatasetHolder({
    ...f.options,
    configuration: {
      ...BASELINE,
      versions: { "usage-control": "0.2" },
      vocabularies: ["uses", "purposes"].map(
        (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
      ),
    },
  });
  const permission = {
    type: "permission",
    action,
    constraints: [
      { leftOperand: "purpose", operator: "eq", rightOperand: purpose },
      { leftOperand: "count", operator: "lteq", rightOperand: 1 },
      { leftOperand: "dateTime", operator: "lteq", rightOperand: expiry },
    ],
  };
  const consent = await f.consent({
    purpose,
    maxAnswers: 2,
    terms: {
      policy: {
        ...terms.policy,
        permissions:
          action === "derive"
            ? [
                permission,
                {
                  type: "permission",
                  action: "aggregate",
                  constraints: [permission.constraints[0]],
                },
              ]
            : [permission],
      },
    },
  });
  const grant = await service.issueSubjectGrant(
    await f.declaration({ purpose, consent, relatedQueryCap: 2 }),
  );
  expect((await f.query({ grant, purpose }, service)).ok).toBe(true);
  expect((await f.query({ grant, purpose }, service)).ok).toBe(false);
  expect(
    f.options.ledger
      .entries()
      .some(
        ({ record }) =>
          record.type === "subject-query-consent" && record.reason === "indeterminate-policy",
      ),
  ).toBe(true);
});

it.each([
  "derive",
  "use",
  "aggregate",
])("refuses a subject's count rule with a prohibition of %s", async (action) => {
  const f = await subjectFixture();
  const purpose = "https://answerableagents.org/ns/purpose/marketing";
  const service = new LocalDatasetHolder({
    ...f.options,
    configuration: {
      ...BASELINE,
      versions: { "usage-control": "0.2" },
      vocabularies: ["uses", "purposes"].map(
        (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
      ),
    },
  });
  const consent = await f.consent({
    purpose,
    terms: {
      policy: {
        ...terms.policy,
        permissions: [
          {
            type: "permission",
            action: "use",
            constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: purpose }],
          },
        ],
        prohibitions: [{ type: "prohibition", action }],
      },
    },
  });
  await expect(
    service.issueSubjectGrant(await f.declaration({ purpose, consent })),
  ).rejects.toThrow("consent is not accepted");
});

// AUTHORED-BY Codex GPT-6.2 Sol
it("requires aggregate permission and gives the reader a count-free, purpose-bound answer", async () => {
  const base = await subjectFixture();
  const row = required(base.options.rows.find((entry) => entry.person === person(0)));
  const f = await subjectFixture(
    undefined,
    Array.from({ length: 10 }, () => structuredClone(row)),
  );
  const purpose = "https://answerableagents.org/ns/purpose/marketing";
  const configuration = {
    ...BASELINE,
    versions: { "usage-control": "0.2" },
    vocabularies: ["uses", "purposes"].map(
      (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
    ),
  };
  const service = new LocalDatasetHolder({ ...f.options, configuration });
  const permission = (action: string) => ({
    type: "permission",
    action,
    constraints: [
      { leftOperand: "purpose", operator: "eq", rightOperand: purpose },
      { leftOperand: "count", operator: "eq", rightOperand: action === "aggregate" ? 10 : 1 },
    ],
  });
  const issue = async (actions: string[]) =>
    service.issueSubjectGrant(
      await f.declaration({
        purpose,
        consent: await f.consent({
          purpose,
          terms: { policy: { ...terms.policy, permissions: actions.map(permission) } },
        }),
      }),
    );
  await expect(issue(["derive"])).rejects.toThrow("consent is not accepted");
  const grant = await issue(["derive", "aggregate"]);
  const answer = await f.query({ grant, purpose }, service);
  if (!answer.ok) throw new Error("No answer");
  const statement = payload(answer.jws);
  expect(statement.terms.policy.permissions).toMatchObject([
    {
      action: "use",
      constraints: [
        { leftOperand: "purpose", rightOperand: purpose },
        { leftOperand: "dateTime", rightOperand: expiry },
      ],
    },
  ]);
  expect(JSON.stringify(statement.terms)).not.toContain("count");
  const use = {
    agent: "urn:reader:actor",
    party: "urn:reader",
    action: "use" as const,
    target: statement.id,
    purpose,
    at: f.options.now(),
  };
  const check = (need: Parameters<typeof evaluateItemTerms>[1]) =>
    evaluateItemTerms(statement.terms, need, undefined, configuration).verdict;
  expect(check(use)).toBe("pass");
  expect(check({ ...use, party: "urn:other" })).not.toBe("pass");
  expect(check({ ...use, at: "2027-01-01T00:00:00Z" })).not.toBe("pass");
  expect(check({ ...use, action: "distribute", recipient: "urn:other" })).not.toBe("pass");
});

it("applies subject-targeted permissions and deletion to the reader's answer", async () => {
  const f = await subjectFixture();
  const target = person(0);
  const purpose = "https://answerableagents.org/ns/purpose/marketing";
  const configuration = {
    ...BASELINE,
    versions: { "usage-control": "0.2" },
    vocabularies: ["uses", "purposes"].map(
      (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
    ),
  };
  const service = new LocalDatasetHolder({ ...f.options, configuration });
  const consent = await f.consent({
    purpose,
    terms: {
      policy: {
        ...terms.policy,
        permissions: terms.policy.permissions.map((rule) => ({
          ...rule,
          target,
          constraints: rule.constraints.map((c) => ({ ...c, rightOperand: purpose })),
        })),
        obligations: [
          {
            action: "delete",
            target,
            constraints: [
              {
                leftOperand: "elapsedTime",
                operator: "lteq",
                rightOperand: "P5D",
                datatype: "http://www.w3.org/2001/XMLSchema#duration",
              },
            ],
          },
        ],
      },
    },
  });
  const grant = await service.issueSubjectGrant(await f.declaration({ consent, purpose }));
  const answer = await f.query({ grant, purpose }, service);
  if (!answer.ok) throw new Error("No answer");
  const statement = payload(answer.jws);
  expect(statement.terms.policy.permissions[0].target).toBeUndefined();
  expect(statement.terms.policy.obligations[0].target).toBeUndefined();
  expect([...deletionDuties(statement.terms, statement.id, f.options.now())]).toMatchObject([
    { due: new Date(Date.parse(f.options.now()) + 5 * 86400000).toISOString() },
  ]);
  expect(
    evaluateItemTerms(
      statement.terms,
      {
        agent: "urn:reader:actor",
        party: "urn:reader",
        action: "use",
        target: statement.id,
        purpose,
        at: f.options.now(),
        admittedAt: f.options.now(),
      },
      undefined,
      configuration,
    ).verdict,
  ).toBe("pass");
});
