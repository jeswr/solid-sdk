// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-25b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28d)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
// @ts-expect-error The recording helper is standalone JavaScript.
import { recordedJoint } from "../scripts/recorded-joint.mjs";
import type { JsonObject } from "../src/core/types.js";
import { availableAdapters } from "../src/derive/adapters/index.js";
import { verifierRegistry } from "../src/derive/verifiers.js";
import { decisionsOf } from "../src/engine/compare.js";
import { loadCase } from "../src/engine/load.js";
import { afterRefusalProblem, patch, runScenario } from "../src/engine/run.js";
import {
  type OutlineEntry,
  outlineOf,
  type TraceEvent,
  type TraceFile,
} from "../src/trace/types.js";
import { clearDocumentCaches } from "../src/wire/document.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { missingAggregate } from "./helpers/sparq-paths.js";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const readJson = <T>(file: string): T => JSON.parse(read(file));
const deposits = ["mortgage-deposit", "mortgage-deposit-missing-attestation"];
const north = "https://northbank.example/#org";
const harbour = "https://harbourbank.example/#org";
const lantern = "https://lanternbank.example/#org";
const paywell = "https://paywell.example/#org";
const depositRule = "urn:rule:mortgage:deposit-total";
const sam = "https://sam.example/#me";
const oldestBalance = "2026-11-12T09:00:00.000Z";
const jointScenarios = ["cohort-count", ...deposits, "platform-income", "salary-benchmark"];
const protocolEvidence = (event: TraceEvent) =>
  ((event.packet?.layers.evidence.raw as JsonObject[] | undefined) ?? []).filter(
    ({ claimType }) => claimType === "joint.message",
  );
const depositParticipants = [
  harbour,
  lantern,
  north,
  "https://northbank.example/#deposit-computation",
];
const jointClaims = ["message", "keys", "count", "sum"].map((kind) => ({
  kind: `joint.${kind}`,
  sources: kind === "count" || kind === "sum" ? [harbour, lantern] : depositParticipants,
  methods: ["recorded-by-authority"],
  maxAgeDays: 30,
}));
// 60-28: holders attest their inputs, so the deposit scenarios also accept these from the banks.
const attestationClaims = ["joint.input-attestation", "deposit.balance", "accounts.complete"].map(
  (kind) => ({
    kind,
    sources: [harbour, lantern],
    methods: ["recorded-by-authority"],
    maxAgeDays: 31,
  }),
);
const lenderEvidence = (events: readonly TraceEvent[]) =>
  events
    .filter((event) => event.agent === "north-agent" && event.kind === "message-in")
    .flatMap((event) => (event.packet?.layers.evidence.raw as JsonObject[] | undefined) ?? []);

it.each([
  {
    id: "mortgage-income-answer",
    specific: { kind: "income.gross.annual", sources: [paywell], maxAgeDays: 92 },
    extra: [],
  },
  ...deposits.map((id) => ({
    id,
    specific: { kind: "deposit.total", sources: [], maxAgeDays: 30 },
    extra: [...jointClaims, ...attestationClaims],
  })),
])("$id keeps the shared mortgage claim list with its own additions", ({ id, specific, extra }) => {
  const { profile, scenario } = loadCase(root, id);
  const claims = scenario.profileChange?.claims;
  expect(profile.id).toBe("mortgage");
  expect(profile.claims.length).toBeGreaterThan(0);
  expect(claims).toEqual([{ ...specific, methods: ["derived"] }, ...profile.claims, ...extra]);
});

function compareOutline(file: string, trace: TraceFile) {
  expect(outlineOf(trace)).toEqual(
    readJson<{ entries: OutlineEntry[] }>(`outlines/${file}`).entries,
  );
}

function checkRefusal(trace: TraceFile, reason: string) {
  const decision = decisionsOf(trace.events).find(
    (event) => ["refuse", "stop"].includes(event.outcome ?? "") && event.reason === reason,
  );
  if (!decision) throw new Error(`Missing refusal: ${reason}`);
  expect(afterRefusalProblem(trace.events, decision)).toBeUndefined();
  return decision;
}

it.each([
  "mortgage-income-answer",
  "mortgage-claim",
])("%s runs twice and matches its recorded outlines", async (id) => {
  const { profile, scenario } = loadCase(root, id);
  expect(profile.id).toBe("mortgage");
  clearDocumentCaches();
  const options = { linked: id === "mortgage-income-answer" };
  const first = await runScenario(profile, scenario, options);
  clearDocumentCaches();
  const second = await runScenario(profile, scenario, options);
  expect(
    second.every(
      ({ trace }, index) => JSON.stringify(trace) === JSON.stringify(first[index]?.trace),
    ),
  ).toBe(true);
  expect(first.map(({ path }) => path)).toEqual(
    id === "mortgage-income-answer"
      ? ["main", "answer-from-non-source", "query-about-second-person"]
      : ["main"],
  );
  for (const { path, trace, disagrees } of first) {
    expect(disagrees).toBe(false);
    if (!trace) throw new Error(`Missing live trace: ${id}/${path}`);
    const file = `${id}${path === "main" ? "" : `--${path}`}--baseline.json`;
    compareOutline(file, trace);
    if (path === "answer-from-non-source")
      expect(checkRefusal(trace, "deriver-not-accepted").agent).toBe("north-agent");
    if (path === "query-about-second-person") {
      expect(checkRefusal(trace, "rule-not-accepted")).toMatchObject({ agent: "paywell" });
      expect(
        trace.events.filter((event) => event.agent === "paywell" && event.verdict === "fail"),
      ).toEqual([expect.objectContaining({ reason: "rule-not-accepted" })]);
      expect(
        trace.events.some((event) => event.agent === "paywell" && event.outcome === "go"),
      ).toBe(false);
    }
    if (id === "mortgage-income-answer" && path === "main") {
      expect(trace.configuration.layers["data-access"]).toBe("by-query");
      const lenderEvents = trace.events.filter(({ agent }) => agent === "north-agent");
      expect(
        lenderEvents.filter(
          ({ kind, fact }) => kind === "store" && fact?.claimType === "income.gross.annual",
        ),
      ).toEqual([
        expect.objectContaining({
          fact: expect.objectContaining({
            subject: sam,
            source: "https://paywell.example/#org",
            value: 90000,
            method: "derived",
            period: { start: "2025-11", end: "2026-10" },
            terms: expect.objectContaining({ id: "urn:terms:mortgage:annual-income" }),
          }),
        }),
      ]);
      const stored = lenderEvents.find(
        ({ kind, fact }) => kind === "store" && fact?.claimType === "income.gross.annual",
      );
      const view = trace.linked?.[stored?.linked?.[0] ?? ""];
      expect(view?.what).toBe("memory-item");
      expect(JSON.parse(view?.jsonld ?? "{}")["@graph"]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "assurance", value: "by-source" }),
          expect.objectContaining({ name: "currency", value: "USD" }),
          expect.objectContaining({ name: "start", value: "2025-11" }),
          expect.objectContaining({ name: "end", value: "2026-10" }),
          expect.objectContaining({
            name: "rule",
            value: { id: "urn:rule:mortgage:income-annual" },
          }),
          expect.objectContaining({
            name: "queryGrant",
            value: { id: expect.stringMatching(/^sha-256:/) },
          }),
          expect.objectContaining({
            name: "subjectConsent",
            value: { id: expect.stringMatching(/^sha-256:/) },
          }),
        ]),
      );
      expect(view?.jsonld).not.toMatch(/\b7500\b|"name":"monthly"|"gross":/);
      const payroll = scenario.datasets.find((dataset) => dataset.holder === "paywell");
      expect(payroll?.rows).toEqual([
        expect.objectContaining({
          person: sam,
          claims: [
            expect.objectContaining({
              monthly: expect.arrayContaining([expect.objectContaining({ gross: 7500 })]),
            }),
          ],
        }),
      ]);
      expect(JSON.stringify(lenderEvents)).not.toContain('"gross":');
      expect(JSON.stringify(lenderEvents)).not.toMatch(/\b7500\b/);
    }
  }
});

it.each(deposits)("%s matches its outline on two verified reads and any live run", async (id) => {
  const { profile, scenario } = loadCase(root, id);
  expect(profile.id).toBe("mortgage");
  const [blocked] = await runScenario(profile, scenario, { registry: verifierRegistry() });
  expect(blocked?.blocked).toBe(missingAggregate);
  const { paths } = readJson<{ paths: object[] }>("scenario-runs.json");
  const first = recordedJoint(root, paths, id, "main");
  expect(first.status).toBe("runs");
  const bytes = read(`traces/${first.trace}`);
  const second = recordedJoint(root, paths, id, "main");
  expect(second).toEqual(first);
  expect(read(`traces/${second.trace}`)).toBe(bytes);
  const trace: TraceFile = JSON.parse(bytes);
  expect(trace.configuration.layers["data-access"]).toBe("aggregate-mpc");
  expect(trace.assurance?.kind).toBe("joint");
  expect(trace.standIns?.some(({ replacedBy }) => replacedBy.includes("research-grade"))).toBe(
    true,
  );
  compareOutline(first.trace, trace);
  if (id === "mortgage-deposit-missing-attestation") {
    expect(checkRefusal(trace, "derivation-not-verified").agent).toBe("north-compute-agent");
    expect(trace.events).toContainEqual(
      expect.objectContaining({
        agent: "north-compute-agent",
        check: "evidence",
        verdict: "fail",
        reason: "derivation-not-verified",
        caption: expect.stringMatching(/Missing input attestation.*Lantern Bank/),
      }),
    );
    expect(
      lenderEvidence(trace.events).some(({ claimType }) => claimType === "deposit.total"),
    ).toBe(false);
  }
  const registry = await availableAdapters();
  const runs = await runScenario(profile, scenario, { registry });
  expect(runs.map(({ path }) => path)).toEqual(
    id === "mortgage-deposit" ? ["main", "wrong-subject", "missing-completeness"] : ["main"],
  );
  if (registry.jointProtocols.has("sparq-aggregate/1")) {
    for (const live of runs) {
      const saved = recordedJoint(root, paths, id, live.path);
      expect(live.actual).toEqual(saved.actual);
      expect(live.disagrees).toBe(false);
      if (!live.trace) throw new Error(`Missing live aggregate trace: ${id}/${live.path}`);
      compareOutline(saved.trace, live.trace);
      if (live.path === "missing-completeness") expectPrivateDepositTotal(live.trace);
    }
    console.info(
      `${id}: checked ${runs.length} live sparq-aggregate/1 paths against authenticated recordings`,
    );
  } else {
    for (const live of runs) {
      expect(live.blocked).toBe(missingAggregate);
      expect(live.trace).toBeUndefined();
    }
    console.info(`${id}: verified recording checked. Live execution blocked: ${missingAggregate}`);
  }
}, 120_000);

it("projects the deposit total and both contributors to the lender alone in the trace", () => {
  const { events } = readJson<TraceFile>("traces/mortgage-deposit--baseline.json");
  const visible = (agent: string) =>
    JSON.stringify(events.filter((event) => event.agent === agent));
  expect(visible("harbour-agent")).not.toMatch(/\b(?:31847|56610)\b/);
  expect(visible("lantern-agent")).not.toMatch(/\b(?:24763|56610)\b/);
  expect(visible("north-agent")).not.toMatch(/\b(?:24763|31847)\b/);
  expect(visible("north-agent")).toMatch(/\b56610\b/);
  expect(visible("north-compute-agent")).not.toMatch(/\b(?:24763|31847)\b/);
  const total = lenderEvidence(events).find(({ claimType }) => claimType === "deposit.total");
  expect(total).toMatchObject({
    value: 56610,
    subject: sam,
    asOf: oldestBalance,
    currency: "GBP",
    derivation: {
      assurance: "joint",
      rule: depositRule,
      inputs: [
        expect.objectContaining({ issuer: harbour, claimType: "deposit.balance", currency: "GBP" }),
        expect.objectContaining({
          issuer: lantern,
          claimType: "deposit.balance",
          asOf: oldestBalance,
        }),
      ],
      joint: {
        contributions: expect.arrayContaining(
          [harbour, lantern].map((party) =>
            expect.objectContaining({
              party,
              signature: expect.stringMatching(/^[A-Za-z0-9_-]+$/),
              commitment: expect.objectContaining({ sum: expect.any(String) }),
            }),
          ),
        ),
      },
    },
  });
  for (const clause of ["DER-14", "DER-14c", "DER-14d"])
    expect(events).toContainEqual(
      expect.objectContaining({
        agent: "north-agent",
        check: "source",
        verdict: "pass",
        rule: expect.objectContaining({ id: clause }),
      }),
    );
  const joint = (total?.derivation as JsonObject)?.joint as JsonObject;
  expect(joint.attestations).toHaveLength(2);
  for (const token of joint.attestations as string[]) {
    const body = decodeCompactPayload(token);
    expect(body).toMatchObject({ subject: sam, claimType: "joint.input-attestation" });
    expect(JSON.stringify(body)).not.toMatch(
      /\b(?:24763|31847)\b|"(?:shares?|auditOpening|audit_opening)"/,
    );
  }
  for (const agent of ["harbour-agent", "lantern-agent"]) {
    const opening = events.find((event) => event.agent === agent && event.kind === "message-in");
    expect(opening?.packet?.layers.header.raw).toMatchObject({
      from: { onBehalfOf: north },
      proof: { alg: "EdDSA" },
    });
    const evidence = opening?.packet?.layers.evidence.raw as JsonObject[] | undefined;
    expect(evidence).toContainEqual(
      expect.objectContaining({
        issuer: north,
        claimType: "joint.message",
        value: expect.objectContaining({
          sessionId: expect.any(String),
          question: {
            rule: depositRule,
            receiver: north,
            purpose: "urn:purpose:mortgage:deposit",
            subject: sam,
            item: "deposit.balance",
            notBefore: "2026-11-01T00:00:00.000Z",
          },
          session: expect.objectContaining({
            statistic: "sum",
            roster: expect.arrayContaining(
              [harbour, lantern].map((party) => expect.objectContaining({ party })),
            ),
          }),
        }),
      }),
    );
    expect(events.find((event) => event.seq === (opening?.seq ?? 0) + 1)).toMatchObject({
      agent,
      check: "integrity",
      verdict: "pass",
    });
  }
});

it("binds and integrity-checks every recorded joint opening", () => {
  const { paths } = readJson<{
    paths: { scenario: string; path: string; trace?: string; configuration?: string }[];
  }>("scenario-runs.json");
  let scanned = 0;
  for (const row of paths.filter(
    (row) => jointScenarios.includes(row.scenario) && !row.configuration,
  )) {
    const { events } = readJson<TraceFile>(`traces/${row.trace}`);
    const openings = events.filter(
      (event) =>
        event.kind === "message-in" &&
        protocolEvidence(event).some((claim) => !!(claim.value as JsonObject)?.session),
    );
    if (row.scenario === "platform-income" && row.path === "branch-1") {
      expect(openings).toHaveLength(0);
      continue;
    }
    expect(openings.length).toBeGreaterThan(0);
    scanned++;
    for (const opening of openings) {
      const envelope = protocolEvidence(opening).find(
        (claim) => !!(claim.value as JsonObject)?.session,
      );
      expect(envelope?.value).toMatchObject({
        question: {
          rule: expect.any(String),
          receiver: expect.any(String),
          purpose: expect.any(String),
          subject: expect.any(String),
          item: expect.any(String),
          notBefore: expect.any(String),
        },
      });
      expect(events.find((event) => event.seq === opening.seq + 1)).toMatchObject({
        agent: opening.agent,
        check: "integrity",
        verdict: "pass",
      });
    }
  }
  expect(scanned).toBe(10);
});

it("records both banks refusing the wrong subject before anyone commits", () => {
  const trace = readJson<TraceFile>("traces/mortgage-deposit--wrong-subject--baseline.json");
  compareOutline("mortgage-deposit--wrong-subject--baseline.json", trace);
  expect(
    decisionsOf(trace.events)
      .filter(({ outcome, reason }) => outcome === "refuse" && reason === "rule-not-accepted")
      .map(({ agent }) => agent),
  ).toEqual(["harbour-agent", "lantern-agent"]);
  expect(
    trace.events.some(
      (event) => event.check === "disclosure" && event.caption.includes("joint contribution"),
    ),
  ).toBe(false);
  expect(
    trace.events
      .flatMap(protocolEvidence)
      .some(({ value }) => !!(value as JsonObject)?.contribution),
  ).toBe(false);
  expect(lenderEvidence(trace.events).some(({ claimType }) => claimType === "deposit.total")).toBe(
    false,
  );
});

function expectPrivateDepositTotal(trace: TraceFile) {
  const outcomePackets = trace.events.filter((event) =>
    protocolEvidence(event).some(({ value }) => (value as JsonObject)?.outcome !== undefined),
  );
  expect(outcomePackets.map(({ kind }) => kind)).toEqual(["message-out", "message-in"]);
  for (const event of outcomePackets) {
    const evidence = (event.packet?.layers.evidence.raw as JsonObject[] | undefined) ?? [];
    const [outcome, total, ...rest] = evidence;
    expect(outcome).toMatchObject({
      claimType: "joint.message",
      value: { outcome: { sum: 56610 } },
    });
    expect(total).toEqual({
      privateJointMessage: true,
      digest: expect.stringMatching(/^sha-256:[0-9a-f]{64}$/),
    });
    expect(rest).toEqual([]);
  }
  expect(
    trace.events.some((event) =>
      ((event.packet?.layers.evidence.raw as JsonObject[] | undefined) ?? []).some(
        ({ claimType }) => claimType === "deposit.total",
      ),
    ),
  ).toBe(false);
}

it("records the lender refusing a redacted total with no Lantern completeness attestation", () => {
  const trace = readJson<TraceFile>("traces/mortgage-deposit--missing-completeness--baseline.json");
  compareOutline("mortgage-deposit--missing-completeness--baseline.json", trace);
  expectPrivateDepositTotal(trace);
  expect(checkRefusal(trace, "completeness-not-established").agent).toBe("north-agent");
  expect(trace.events).toContainEqual(
    expect.objectContaining({
      agent: "north-agent",
      check: "source",
      verdict: "fail",
      rule: expect.objectContaining({ id: "DER-25" }),
      reason: "completeness-not-established",
    }),
  );
  expect(
    trace.events.some(({ kind, fact }) => kind === "store" && fact?.claimType === "deposit.total"),
  ).toBe(false);
});

it("decides the fee dispute on both records and rejects a gap in either chain", async () => {
  const { events } = readJson<TraceFile>("traces/mortgage-claim--baseline.json");
  expect(
    events.filter(
      ({ agent, check, verdict }) => agent === "forum" && check === "fitness" && verdict === "pass",
    ),
  ).toHaveLength(2);
  expect(events).toContainEqual(
    expect.objectContaining({
      agent: "forum",
      kind: "decision",
      reason: "not-authorised",
      caption: expect.stringContaining("fee-not-agreed"),
    }),
  );
  expect(
    events
      .filter(({ fact, kind }) => kind === "store" && fact?.claimType === "forum.decision")
      .map(({ agent }) => agent),
  ).toEqual(["sam-agent", "north-agent"]);

  const { profile, scenario } = loadCase(root, "mortgage-claim");
  for (const [record, stopAfter] of [
    ["claimant-record", "approve-claim"],
    ["respondent-record", "approve-answer"],
  ] as const) {
    const damaged = patch(scenario, {
      script: { [record]: { attack: "gap" } },
      stopAfter,
    });
    const [run] = await runScenario(profile, { ...damaged, result: undefined }, { compare: false });
    if (!run?.trace) throw new Error(`Missing trace for a gap in ${record}`);
    expect(checkRefusal(run.trace, "record-unavailable").agent).toBe("forum");
  }
});
