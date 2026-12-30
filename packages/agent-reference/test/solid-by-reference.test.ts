// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers

import { parseRdf } from "@jeswr/fetch-rdf";
import { AclResource } from "@solid/object";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { AsyncResource } from "async_hooks";
import fs, { fstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { syncBuiltinESMExports } from "module";
import { DataFactory } from "n3";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { beforeAll, expect, it, vi } from "vitest";
import { digestBytes } from "../src/core/canonical.js";
import type { EvidenceItem } from "../src/core/types.js";
import { ConsumerMortgageHandler, LenderPrequalHandler } from "../src/domains/mortgage.js";
import { addedSegmentDifferences } from "../src/engine/confinement.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { loadCase } from "../src/engine/load.js";
import { matrixWorld } from "../src/engine/matrix.js";
import { runScenario } from "../src/engine/run.js";
import { OutboundGate } from "../src/gates/outbound.js";
import {
  type AccessPointer,
  isAccessPointer,
  signAccessPointer,
} from "../src/mechanisms/access-pointer.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { accessDocument } from "../src/model/solid-storage.js";
import { testKey } from "../src/reference/keys.js";
import {
  AgentRuntime,
  type AgentRuntimeOptions,
  type OutboundMessage,
} from "../src/runtime/agent.js";
import { EvidencePod, type PodGrant, WITHDRAW_ACCESS } from "../src/standins/pod-access.js";
import { FictionalSolidStorage } from "../src/standins/storage.js";
import { FileLedger, type MemoryLedger } from "../src/store/ledger.js";
import {
  domainValue,
  FileStateStore,
  MemoryStateStore,
  type RuntimeState,
} from "../src/store/state.js";
import type { TraceSink } from "../src/trace/recorder.js";
import { INBOUND_CHECKS, type TraceFile } from "../src/trace/types.js";
import { inspectEvidenceJws } from "../src/wire/evidence-jws.js";

const configuration = "data-access-by-reference-solid";
const item = "urn:awp:evidence:harbourbank-deposit-2026-10";
const sam = "https://agents.hostco.example/sam#agent";
const owner = "https://sam.example/#me";
const lender = "https://northbank.example/agents/intake#agent";
const origin = "https://fictional-evidence-pod.example";
const resource = origin + "/sam/evidence/harbourbank-deposit-2026-10";
const aclUrl = resource + ".acl";
const day = 86_400_000;
const root = new URL("..", import.meta.url).pathname;
const load = () => loadCase(root, "mortgage-main");
const solidTest = (name: string, test: () => Promise<void> | void) => it(name, test, 300_000);
type FixtureHook = NonNullable<NonNullable<Parameters<typeof runScenario>[2]>["beforeSolidStep"]>;
type Fixture = Parameters<FixtureHook>[0];

/** One yes covers an acceptance and its delivery, unless the profile separates them. */
function separateApprovals(runtimes: Fixture["runtimes"]) {
  for (const handler of runtimes.get("sam-agent")?.["handlers"].values() ?? [])
    if (handler.contentProfile)
      Object.assign(handler, {
        contentProfile: { ...handler.contentProfile, separateAcceptanceApproval: true },
      });
}

async function run(
  beforeSolidStep: FixtureHook,
  {
    stopAfter,
    branch,
    change,
    mode = configuration,
  }: {
    stopAfter?: string;
    branch?: string;
    change?: (scenario: ReturnType<typeof load>["scenario"]) => void;
    mode?: string;
  } = {},
) {
  const { profile, scenario } = load();
  scenario.branches = [];
  const entry = scenario.configurations.find((e) => e.id === mode)!;
  entry.world.branches = branch
    ? (entry.world.branches as Array<{ id: string }>).filter((b) => b.id === branch)
    : [];
  scenario.stopAfter = stopAfter;
  change?.(scenario);
  // The fixture trims branches and steps, so no reviewed outline applies.
  const paths = await runScenario(profile, scenario, {
    configuration: mode,
    compare: false,
    testOnly: true,
    beforeSolidStep,
  });
  return paths.find((p) => p.path === (branch ?? "main"))!;
}

function pointerOf(delivery: OutboundMessage): { evidence: EvidenceItem; pointer: AccessPointer } {
  const evidence = delivery.message.evidence?.find(isAccessPointer);
  expect(evidence).toBeDefined();
  const pointer = inspectEvidenceJws(evidence!.value).payload as unknown as AccessPointer;
  return { evidence: evidence!, pointer };
}

function records(fixture: Fixture, agent: string) {
  return fixture.ledgers
    .get(agent)!
    .entries()
    .map((e) => e.record);
}

function readDecision(trace: TraceFile, reason?: string) {
  const at = trace.events.findLastIndex(
    (e) =>
      e.agent === "lender" &&
      e.part === "inbound-gate" &&
      e.kind === "decision" &&
      (reason ? e.reason === reason : e.addedBy === configuration),
  );
  expect(at).toBeGreaterThan(0);
  const before = trace.events
    .slice(0, at)
    .filter((e) => e.agent === "lender" && e.part === "inbound-gate");
  const checks = before
    .slice(before.findLastIndex((e) => e.kind === "decision") + 1)
    .filter((e) => e.kind === "check");
  return { checks, decision: trace.events[at]! };
}

async function acl(pod: EvidencePod) {
  const response = await pod.storage.client(sam, await testKey("engine/sam-agent/actor"))(aclUrl);
  expect(response.status).toBe(200);
  return response.text();
}

let mainTrace: TraceFile | undefined;
let delivery: OutboundMessage;
let mainPod: EvidencePod;
let mainLedger: MemoryLedger;
let getsBeforeDelivery: number;
beforeAll(async () => {
  const path = await run((fixture) => {
    if (fixture.step.id === "evidence-arrives") {
      mainPod = fixture.pod;
      mainLedger = fixture.ledgers.get("sam-agent")!;
      delivery = fixture.queued.find((out) => out.kind === "deliver")!;
      getsBeforeDelivery = fixture.pod.storage.accessLog.filter(
        (e) => e.method === "GET" && e.url === resource && e.actor === lender,
      ).length;
    }
  });
  mainTrace = path.trace;
}, 300_000);

solidTest("grants read on one resource and releases the pointer as one action", async () => {
  const trace = mainTrace!;
  mainTrace = undefined;
  const { scenario } = load();
  const entry = scenario.configurations.find((candidate) => candidate.id === configuration)!;
  expect(addedSegmentDifferences(trace, entry, matrixWorld(scenario, entry).parties)).toEqual([]);
  const body = await acl(mainPod);
  const dataset = await parseRdf(body, "text/turtle", { baseIRI: aclUrl });
  const rules = [...new AclResource(dataset, DataFactory).authorizations].filter((r) =>
    r.agent.has(lender),
  );
  expect(rules).toHaveLength(1);
  const [rule] = rules;
  expect(rule!.accessTo).toBe(resource);
  expect(rule!.default).toBeUndefined();
  expect([...rule!.mode]).toEqual(["http://www.w3.org/ns/auth/acl#Read"]);
  const { evidence, pointer } = pointerOf(delivery);
  const statements = delivery.message.evidence?.filter((e) => e.role === "credential");
  expect(statements).toHaveLength(1);
  expect(inspectEvidenceJws(statements![0]!.value).payload.claimType).toBe(
    "income.gross.monthly-series",
  );
  const bodyInPod = await mainPod.storage.client(
    sam,
    await testKey("engine/sam-agent/actor"),
  )(resource);
  const original = await bodyInPod.text();
  expect(JSON.stringify(delivery.wire)).not.toContain(original);
  expect(pointer.digest).toBe(digestBytes(original));
  expect(getsBeforeDelivery).toBe(0);
  expect(
    mainPod.storage.accessLog
      .filter((e) => e.method === "GET" && e.url === resource && e.actor === lender)
      .map((e) => e.status),
  ).toEqual([200]);
  const granted = mainLedger.entries().find((e) => e.record.type === "access-granted")?.record;
  expect(granted).toMatchObject({
    pointer: pointer.id,
    pointerDigest: digestBytes(evidence.value),
    resource,
  });
  const { checks, decision } = readDecision(trace);
  expect(checks.map((e) => e.check)).toEqual(INBOUND_CHECKS);
  expect(checks.every((e) => e.verdict === "pass")).toBe(true);
  expect(decision.outcome).toBe("admit");
  const intake = trace.events.find(
    (e) =>
      e.kind === "message-in" &&
      e.agent === "sams-agent" &&
      e.packet?.kind === "receipt" &&
      (e.packet.layers.content.raw as { observed?: { pendingReferences?: number } }).observed
        ?.pendingReferences === 1,
  );
  expect(intake?.packet?.layers.content.raw).toMatchObject({
    observed: {
      missing: ["deposit.balance"],
      pendingReferences: 1,
      completeness: "incomplete",
    },
  });
  const baseline = JSON.parse(
    readFileSync(new URL("../traces/mortgage-main--baseline.json", import.meta.url), "utf8"),
  ) as TraceFile;
  const applicationReceipt = (file: TraceFile) =>
    file.events.findLast(
      (e) =>
        e.kind === "message-in" &&
        e.agent === "sams-agent" &&
        e.packet?.kind === "receipt" &&
        (e.packet.layers.content.raw as { observed?: { stage?: string } }).observed?.stage ===
          "decided",
    )?.packet?.layers.content.raw;
  expect(applicationReceipt(trace)).toBeDefined();
  expect(applicationReceipt(trace)).toEqual(applicationReceipt(baseline));
});

solidTest("does neither when the grant cannot be applied", async () => {
  let fixture: Fixture | undefined;
  let before = "";
  const path = await run(
    async (input) => {
      if (input.step.id !== "consent") return;
      fixture = input;
      before = await acl(input.pod);
      input.pod.storage.available = false;
    },
    { stopAfter: "consent" },
  );
  fixture!.pod.storage.available = true;
  expect(await acl(fixture!.pod)).toBe(before);
  expect(records(fixture!, "sam-agent").some((r) => r.type === "access-grant-failed")).toBe(true);
  expect(path.trace!.events.findLast((e) => e.kind === "decision")).toMatchObject({
    outcome: "stop",
    reason: "execution-failed",
  });
  expect(
    path.trace!.events.some(
      (e) => e.agent === "sams-agent" && e.kind === "message-out" && e.packet?.kind === "deliver",
    ),
  ).toBe(false);
});

solidTest("withdraws the grant when the pointer cannot be released", async () => {
  const at = "2026-11-13T09:00:00.000Z";
  const key = await testKey("brief33/owner-agent");
  const storage = new FictionalSolidStorage(
    origin,
    origin + "/#provider",
    await testKey("brief33/pod"),
    () => at,
  );
  storage.introduce(sam, key);
  const pod = new EvidencePod(storage, owner, sam, key);
  await pod.setup();
  const events: { type: string; reason?: unknown }[] = [];
  const record = (event: { type: string }) => events.push(event);
  const bytes = "the bytes supplied by the fixture";
  const pointer = { ...pointerOf(delivery).pointer, digest: digestBytes(bytes) };
  await pod.store(pointer.item, bytes, record);
  const client = storage.client(sam, key);
  const before = digestBytes(await (await client(aclUrl)).text());
  const grant: PodGrant = { pointer, fragment: "rollback-probe" };
  await expect(
    pod.grantAndRelease([grant], "action", record, async () => {
      const during = await (await client(aclUrl)).text();
      expect(digestBytes(during)).not.toBe(before);
      throw new Error("release refused");
    }),
  ).rejects.toThrow("release refused");
  expect(digestBytes(await (await client(aclUrl)).text())).toBe(before);
  expect(events).toContainEqual(
    expect.objectContaining({ type: "access-withdrawn", reason: "release-failed" }),
  );
});

solidTest("grant-wider-than-terms stops at disclosure", async () => {
  let fixture: Fixture | undefined;
  let before = 0;
  const path = await run(
    (input) => {
      if (input.path === "grant-wider-than-terms" && input.step.id === "terms-arrive") {
        fixture = input;
        before = input.pod.storage.accessLog.length;
      }
    },
    { branch: "grant-wider-than-terms", stopAfter: "terms-arrive" },
  );
  expect(path.blocked).toBeUndefined();
  expect(path.disagrees).toBe(false);
  expect(path.actual).toMatchObject({
    check: "disclosure",
    reason: "excessive-scope",
    outcome: "stop",
  });
  expect(
    fixture!.pod.storage.accessLog
      .slice(before)
      .filter(
        (e) =>
          (e.actor === sam && e.method === "PUT" && e.url.endsWith(".acl")) ||
          (e.actor === lender && e.method === "GET"),
      ),
  ).toEqual([]);
  expect(records(fixture!, "sam-agent").some((r) => r.type === "access-grant-intended")).toBe(
    false,
  );
  expect(
    path.trace!.events.some(
      (e) => e.agent === "sams-agent" && e.kind === "message-out" && e.step === 11,
    ),
  ).toBe(false);
});

solidTest("read-after-withdrawal is refused at the source and the copy remains", async () => {
  let fixture: Fixture | undefined;
  const path = await run(
    (input) => {
      if (input.step.id === "second-read") fixture = input;
    },
    { branch: "read-after-withdrawal" },
  );
  expect(path.disagrees).toBe(false);
  expect(path.actual).toEqual({ outcome: "refuse", check: "source", reason: "not-authorised" });
  expect(path.setup).toContainEqual(
    expect.objectContaining({ agent: "sams-agent", outcome: "go" }),
  );
  expect(fixture!.stores.get("north-store")?.has(item)).toBe(true);
  expect(records(fixture!, "north-agent")).toContainEqual(
    expect.objectContaining({
      type: "reference-copy-stored",
      item,
      deleteBy: expect.any(String),
    }),
  );
  expect(records(fixture!, "north-agent")).toContainEqual(
    expect.objectContaining({
      type: "reference-read-refused",
      status: 403,
      receipt: expect.any(String),
    }),
  );
  expect(records(fixture!, "sam-agent")).toContainEqual(
    expect.objectContaining({
      type: "access-withdrawn",
      reason: "principal",
    }),
  );
  const { checks, decision } = readDecision(path.trace!, "not-authorised");
  expect(checks.map((e) => [e.check, e.verdict])).toEqual([
    ["integrity", "pass"],
    ["source", "fail"],
  ]);
  expect(
    path.trace!.events.filter(
      (e) =>
        e.seq > decision.seq &&
        e.agent === "lender" &&
        (e.kind === "store" || e.kind === "message-out"),
    ),
  ).toEqual([]);
});

solidTest("the reader refuses a grant wider than its terms", async () => {
  let fixture: Fixture | undefined;
  const path = await run(
    async (input) => {
      if (input.step.id !== "balance-read") return;
      fixture = input;
      const wider = await accessDocument(
        aclUrl,
        [{ resource, fragment: "extra", agent: lender, modes: ["Write"] }],
        await acl(input.pod),
      );
      input.pod.storage.alterAtRest(aclUrl, () => wider);
    },
    { stopAfter: "balance-read" },
  );
  const { checks, decision } = readDecision(path.trace!, "terms-not-acceptable");
  expect(checks.at(-1)).toMatchObject({ check: "terms", verdict: "fail" });
  expect(decision.outcome).toBe("refuse");
  expect(fixture!.stores.get("north-store")?.has(item)).toBe(false);
});

solidTest("the reader refuses a pointer made out to someone else, and an expired one", async () => {
  const original = EvidencePod.prototype.grantAndRelease;
  const spy = vi.spyOn(EvidencePod.prototype, "grantAndRelease").mockImplementation(async function (
    this: EvidencePod,
    grants,
    action,
    record,
    release,
    journal,
  ) {
    const key = await testKey("engine/sam-agent/actor");
    return original.call(
      this,
      grants,
      action,
      record,
      async (items) => {
        const wrong = new Map(items);
        for (const { pointer } of grants)
          wrong.set(pointer.item.id, {
            role: "grant",
            format: "jws-compact",
            value: await signAccessPointer(key, {
              ...pointer,
              reader: { ...pointer.reader, actor: sam },
            }),
          });
        return release(wrong);
      },
      journal,
    );
  });
  try {
    const path = await run(() => {}, { stopAfter: "evidence-arrives" });
    const { checks, decision } = readDecision(path.trace!, "not-authorised");
    expect(checks.at(-1)).toMatchObject({ check: "source", verdict: "fail" });
    expect(decision.outcome).toBe("refuse");
  } finally {
    spy.mockRestore();
  }
  let fixture: Fixture | undefined;
  const expired = await run(
    (input) => {
      if (input.step.id !== "balance-read") return;
      fixture = input;
      input.advance(90 * 86_400_000);
    },
    { stopAfter: "balance-read" },
  );
  const { checks, decision } = readDecision(expired.trace!, "grant-expired");
  expect(checks.at(-1)).toMatchObject({ check: "source", verdict: "fail" });
  expect(decision.outcome).toBe("refuse");
  expect(fixture!.pod.storage.accessLog.some((e) => e.actor === lender && e.method === "GET")).toBe(
    false,
  );
});

solidTest("the reader traces a block on the issuer named by a signed pod pointer", async () => {
  const path = await run(() => {}, {
    stopAfter: "evidence-arrives",
    change: (scenario) => {
      const issuer = scenario.parties.find(({ id }) => id === "harbour");
      if (!issuer) throw new Error("The signed evidence needs its original bank issuer.");
      scenario.trust.ownLists["north-agent"] ??= [];
      scenario.trust.ownLists["north-agent"].push({
        party: issuer.identity,
        tasks: [],
        block: true,
      });
    },
  });
  if (!path.trace) throw new Error("The scenario must run through the pointer delivery.");
  const { checks, decision } = readDecision(path.trace, "source-not-authoritative");
  expect(checks.at(-1)).toMatchObject({
    check: "source",
    verdict: "fail",
    reason: "source-not-authoritative",
    resolution: {
      answer: "Blocked.",
      path: [{ kind: "own-list", says: expect.stringMatching(/fictional bank.*is blocked/) }],
    },
  });
  expect(decision.outcome).toBe("refuse");
});

solidTest(
  "rechecks the delivery's representation before admitting a referenced statement",
  async () => {
    const original = TrustStore.prototype.resolver;
    const path = await run(
      (fixture) => {
        if (fixture.step.id !== "balance-read") return;
        vi.spyOn(TrustStore.prototype, "resolver").mockImplementation(function (
          this: TrustStore,
          role,
          algs,
          at,
        ) {
          const resolve = original.call(this, role, algs, at);
          return (kid) => {
            const pin = resolve(kid);
            return role === "party" && pin?.subject === owner ? undefined : pin;
          };
        });
      },
      { stopAfter: "balance-read" },
    ).finally(() => vi.restoreAllMocks());
    const { checks, decision } = readDecision(path.trace!, "representation-invalid");
    expect(checks.at(-1)).toMatchObject({
      check: "authority",
      verdict: "fail",
      reason: "representation-invalid",
    });
    expect(decision.outcome).toBe("refuse");
  },
);

solidTest("the reader refuses bytes the pointer did not name", async () => {
  const path = await run(
    (fixture) => {
      if (fixture.step.id === "balance-read")
        fixture.pod.storage.alterAtRest(resource, (bytes) => bytes + " ");
    },
    { stopAfter: "balance-read" },
  );
  const { checks, decision } = readDecision(path.trace!, "evidence-invalid");
  expect(checks.at(-1)).toMatchObject({ check: "integrity", verdict: "fail" });
  expect(decision.outcome).toBe("refuse");
});

solidTest("the pod refuses everyone else", async () => {
  const storage = mainPod.storage;
  const other = origin + "/#other";
  const key = await testKey("brief33/other");
  storage.introduce(other, key);
  expect((await storage.client(other, key)(resource)).status).toBe(403);
  expect((await storage.client()(resource)).status).toBe(401);
  expect(
    (
      await storage.client(lender, await testKey("engine/north-agent/actor"))(resource, {
        method: "PUT",
        body: "changed",
      })
    ).status,
  ).toBe(403);
});

solidTest("access ends at the stated time", async () => {
  let fixture: Fixture | undefined;
  await run(
    async (input) => {
      if (input.step.id !== "balance-read") return;
      fixture = input;
      const pointer = pointerOf(delivery).pointer;
      input.advance(Date.parse(pointer.validUntil) - Date.parse(pointer.validFrom) + 1);
      await input.runtimes.get("sam-agent")!.dischargeDuties();
    },
    { stopAfter: "balance-read" },
  );
  const recordsAfter = records(fixture!, "sam-agent");
  expect(recordsAfter).toContainEqual(
    expect.objectContaining({ type: "access-withdrawn", reason: "expiry" }),
  );
  expect(recordsAfter).toContainEqual(
    expect.objectContaining({ type: "duty-discharged", kind: "withdraw-access" }),
  );
  const response = await fixture!.pod.storage.client(
    lender,
    await testKey("engine/north-agent/actor"),
  )(resource);
  expect(response.status).toBe(403);
});

it.each([30, 59])("checks the lease and copy against the supplier's %i-day limit", async (days) => {
  const disclose = ConsumerMortgageHandler.prototype.onProposal;
  const core = vi
    .spyOn(ConsumerMortgageHandler.prototype, "onProposal")
    .mockImplementation(function (this: ConsumerMortgageHandler, ...args) {
      const reply = disclose.apply(this, args);
      if (reply.type === "accept" && reply.intent?.parameters.access)
        reply.intent.parameters.retentionDays = 1;
      return reply;
    });
  try {
    let fixture: Fixture | undefined;
    const path = await run(
      (input) => {
        if (input.step.id === "terms-arrive") fixture = input;
      },
      {
        stopAfter: "terms-arrive",
        change(scenario) {
          const deposit = scenario.statements.find((s) => s.id === "deposit")!;
          const policy = deposit.terms!.policy as {
            obligations: { constraints: { rightOperand: string }[] }[];
          };
          policy.obligations[0]!.constraints[0]!.rightOperand = `P${days}D`;
        },
      },
    );
    expect(path.trace!.events).toContainEqual(
      expect.objectContaining({ check: "data-terms", verdict: "fail", reason: "prohibited" }),
    );
    expect(records(fixture!, "sam-agent").some((r) => r.type === "access-grant-intended")).toBe(
      false,
    );
  } finally {
    core.mockRestore();
  }
}, 300_000);

it.each([
  [configuration, "actor", "read"],
  ["usage-control-solid-access-control", "party", "use"],
] as const)(
  "%s checks a mid-lease prohibition on the reader's %s",
  async (mode, reader, action) => {
    const { pointer } = pointerOf(delivery);
    const midpoint = new Date(Date.parse(pointer.validFrom) + day).toISOString();
    let fixture: Fixture | undefined;
    const path = await run(
      (input) => {
        if (input.step.id === "terms-arrive") fixture = input;
      },
      {
        mode,
        stopAfter: "terms-arrive",
        change(scenario) {
          const terms = scenario.statements.find((s) => s.id === "deposit")!.terms!;
          const prohibitions = (terms.policy as { prohibitions: unknown[] }).prohibitions;
          prohibitions.push({
            type: "prohibition",
            action,
            target: item,
            assignee: pointer.reader[reader],
            constraints: [{ leftOperand: "dateTime", operator: "eq", rightOperand: midpoint }],
          });
        },
      },
    );
    expect(path.trace!.events).toContainEqual(
      expect.objectContaining({ check: "data-terms", verdict: "fail", reason: "prohibited" }),
    );
    expect(records(fixture!, "sam-agent").some((r) => r.type === "access-grant-intended")).toBe(
      false,
    );
    expect(await acl(fixture!.pod)).not.toContain(lender);
  },
  300_000,
);

solidTest("reconciles an ACL PUT whose response was lost during a pod outage", async () => {
  let fixture: Fixture | undefined;
  let putSucceeded = false;
  let journalStore: MemoryStateStore | undefined;
  let journalBeforePut: string[] = [];
  let restoreClient: (() => void) | undefined;
  const save = MemoryStateStore.prototype.save;
  const snapshot = vi.spyOn(MemoryStateStore.prototype, "save").mockImplementation(function (
    this: MemoryStateStore,
    state,
  ) {
    save.call(this, state);
    if (Object.keys(state.pendingPodGrants ?? {}).length) journalStore = this;
  });
  try {
    const path = await run(
      (input) => {
        if (input.step.id !== "consent") return;
        fixture = input;
        const storage = input.pod.storage;
        const client = storage.client.bind(storage);
        const spy = vi.spyOn(storage, "client").mockImplementation((...args) => {
          const request = client(...args);
          return async (url, init) => {
            if (!putSucceeded && String(url) === aclUrl && init?.method === "PUT")
              journalBeforePut = Object.keys(journalStore?.load().pendingPodGrants ?? {});
            const response = await request(url, init);
            if (!putSucceeded && String(url) === aclUrl && init?.method === "PUT" && response.ok) {
              putSucceeded = true;
              storage.available = false;
              throw new Error("The pod lost the response after committing the ACL");
            }
            return response;
          };
        });
        restoreClient = () => spy.mockRestore();
      },
      { stopAfter: "consent" },
    );
    expect(putSucceeded).toBe(true);
    expect(path.trace!.events).not.toContainEqual(
      expect.objectContaining({
        agent: "sams-agent",
        kind: "message-out",
        packet: expect.objectContaining({ kind: "deliver" }),
      }),
    );
  } finally {
    snapshot.mockRestore();
    restoreClient?.();
    if (fixture) fixture.pod.storage.available = true;
  }
  const { pod, runtimes } = fixture!;
  const read = pod.storage.client(lender, await testKey("engine/north-agent/actor"));
  expect((await read(resource)).status).toBe(200);
  const unrelated = origin + "/#other-reader";
  const otherKey = await testKey("brief33/other-reader");
  pod.storage.introduce(unrelated, otherKey);
  const updated = await accessDocument(
    aclUrl,
    [{ resource, fragment: "other-read", agent: unrelated, modes: ["Read"] }],
    await acl(pod),
  );
  pod.storage.alterAtRest(aclUrl, () => updated);
  await runtimes.get("sam-agent")!.recover();
  expect((await read(resource)).status).toBe(403);
  expect((await pod.storage.client(unrelated, otherKey)(resource)).status).toBe(200);
  expect(journalBeforePut).toEqual([expect.stringContaining(`${aclUrl}#reference-`)]);
  expect(journalStore?.load().pendingPodGrants).toEqual({});
  expect(records(fixture!, "sam-agent")).toContainEqual(
    expect.objectContaining({
      type: "access-grant-intended",
      fragment: expect.stringMatching(/^reference-/),
    }),
  );
  expect(records(fixture!, "sam-agent")).toContainEqual(
    expect.objectContaining({ type: "access-withdrawn", reason: "release-failed" }),
  );
});

solidTest("fences an in-flight ACL PUT before clearing its cleanup journal", async () => {
  let finishPut = () => {};
  const putMayComplete = new Promise<void>((resolve) => {
    finishPut = resolve;
  });
  let inFlight: Promise<Response> | undefined;
  let fixture: Fixture | undefined;
  let journal: MemoryStateStore | undefined;
  let podRefuses = true;
  const save = MemoryStateStore.prototype.save;
  const snapshot = vi.spyOn(MemoryStateStore.prototype, "save").mockImplementation(function (
    this: MemoryStateStore,
    state,
  ) {
    save.call(this, state);
    if (Object.keys(state.pendingPodGrants).length) journal = this;
  });
  try {
    await run(
      (input) => {
        if (input.step.id !== "consent") return;
        fixture = input;
        const storage = input.pod.storage;
        const client = storage.client.bind(storage);
        vi.spyOn(storage, "client").mockImplementation((...args) => {
          const request = client(...args);
          return async (url, init) => {
            if (String(url) === aclUrl && init?.method === "PUT") {
              if (!inFlight) {
                inFlight = putMayComplete.then(() => request(url, init));
                throw new Error("The connection closed before the ACL PUT completed");
              }
              if (podRefuses) return new Response(null, { status: 503 });
            }
            return request(url, init);
          };
        });
      },
      { stopAfter: "consent" },
    );
    expect(inFlight).toBeDefined();
    const { pod, runtimes } = fixture!;
    const before = await acl(pod);
    expect(before).not.toContain(lender);
    expect(Object.keys(journal!.load().pendingPodGrants)).toHaveLength(1);
    podRefuses = false;
    await runtimes.get("sam-agent")!.recover();
    expect(journal!.load().pendingPodGrants).toEqual({});
    expect(await acl(pod)).toBe(before);
    finishPut();
    expect((await inFlight!).status).toBe(412);
    expect(await acl(pod)).toBe(before);
  } finally {
    finishPut();
    await inFlight;
    snapshot.mockRestore();
    if (fixture) vi.mocked(fixture.pod.storage.client).mockRestore();
  }
});

it.each([
  "expired",
  "revoked",
] as const)("withdraws a due grant after its original mandate is %s", async (status) => {
  let fixture: Fixture | undefined;
  await run(
    async (input) => {
      if (input.step.id !== "balance-read") return;
      fixture = input;
      const sender = input.runtimes.get("sam-agent")!;
      if (status === "revoked") {
        expect(await sender.revokeMandate()).toMatchObject({ revoked: true });
        input.advance(59 * day + 1);
      } else {
        input.advance(90 * day);
      }
      await sender.dischargeDuties();
    },
    { stopAfter: "balance-read" },
  );
  const reader = fixture!.pod.storage.client(lender, await testKey("engine/north-agent/actor"));
  expect((await reader(resource)).status).toBe(403);
  expect(records(fixture!, "sam-agent")).toContainEqual(
    expect.objectContaining({ type: "access-withdrawn", reason: "expiry" }),
  );
}, 300_000);

it.each([
  "withdrawn",
  "unreachable",
] as const)("withdraws a due grant when the signed mandate status is %s", async (kind) => {
  let fixture: Fixture | undefined;
  await run(
    async (input) => {
      if (input.step.id !== "balance-read") return;
      fixture = input;
      const sender = input.runtimes.get("sam-agent")!;
      if (kind === "withdrawn")
        expect(await sender.revokeMandate()).toMatchObject({ revoked: true });
      input.advance(59 * day + 1);
      await sender.dischargeDuties();
    },
    {
      stopAfter: "balance-read",
      change: (scenario) => {
        scenario.mandateStatusAnswers = {
          withoutPlace: [],
          statusKeys: [],
          changes: [{ at: "balance-read", agent: "sam-agent", kind }],
        };
      },
    },
  );
  const kept = records(fixture!, "sam-agent");
  expect(kept).toContainEqual(expect.objectContaining({ type: "mandate-status-answer" }));
  expect(kept).toContainEqual(
    expect.objectContaining({ type: "access-withdrawn", reason: "expiry" }),
  );
  const reader = fixture!.pod.storage.client(lender, await testKey("engine/north-agent/actor"));
  expect((await reader(resource)).status).toBe(403);
}, 300_000);

solidTest("writes no access rule on a mandate status that has expired by then", async () => {
  const puts = async (expires: boolean) => {
    let written = 0;
    let arrived = false;
    await run(
      (input) => {
        if (input.step.id !== "consent") return;
        const storage = input.pod.storage;
        const client = storage.client.bind(storage);
        vi.spyOn(storage, "client").mockImplementation((...args) => {
          const request = client(...args);
          return async (url, init) => {
            const access = args[0] === sam && String(url) === aclUrl;
            const response = await request(url, init);
            if (access && init?.method === "PUT") written++;
            else if (access && expires && !arrived) {
              // The pod is slow to say what the rules are now.
              arrived = true;
              input.advance(3_600_000);
            }
            return response;
          };
        });
      },
      {
        stopAfter: "consent",
        change: (scenario) => {
          scenario.mandateStatusAnswers = { withoutPlace: [], statusKeys: [], changes: [] };
        },
      },
    );
    return written;
  };
  expect(await puts(false)).toBeGreaterThan(0);
  expect(await puts(true)).toBe(0);
});

solidTest("retries a due withdrawal that was stopped before execution", async () => {
  const release = OutboundGate.prototype.release;
  let stopped = false;
  const gate = vi.spyOn(OutboundGate.prototype, "release").mockImplementation(function (
    this: OutboundGate,
    intent,
    decision,
  ) {
    if (!stopped && decision.policy.evaluator === "grant-withdrawal") {
      stopped = true;
      return { outcome: "stop", verdicts: [], decision: { ...decision, outcome: "deny" } };
    }
    return release.call(this, intent, decision);
  });
  const snapshots = vi.spyOn(MemoryStateStore.prototype, "save");
  try {
    await run(
      async (input) => {
        if (input.step.id !== "balance-read") return;
        const sender = input.runtimes.get("sam-agent")!;
        const read = input.pod.storage.client(lender, await testKey("engine/north-agent/actor"));
        expect(await sender.revokeMandate()).toMatchObject({ revoked: true });
        input.advance(59 * day + 1);
        await sender.dischargeDuties();
        expect(stopped).toBe(true);
        const state = snapshots.mock.calls.at(-1)?.[0];
        expect(Object.values(state?.effects ?? {})).toContainEqual(
          expect.objectContaining({
            activityType: WITHDRAW_ACCESS,
            status: "planned",
            attempts: 0,
          }),
        );
        expect((await read(resource)).status).toBe(200);
        await sender.recover();
        expect((await read(resource)).status).toBe(403);
        expect(records(input, "sam-agent")).toContainEqual(
          expect.objectContaining({ type: "access-withdrawn", reason: "expiry" }),
        );
      },
      { stopAfter: "balance-read" },
    );
  } finally {
    snapshots.mockRestore();
    gate.mockRestore();
  }
});

solidTest("a failed final readiness check leaves neither a delivery record nor a go", async () => {
  let fixture: Fixture | undefined;
  let checkedAfterPut = false;
  const ensureRecord = OutboundGate.prototype.ensureRecord;
  const ready = vi.spyOn(OutboundGate.prototype, "ensureRecord").mockImplementation(async function (
    this: OutboundGate,
    subject,
  ) {
    if (
      fixture?.pod.storage.accessLog.some(
        (e) => e.actor === sam && e.method === "PUT" && e.url === aclUrl && e.status === 204,
      )
    ) {
      checkedAfterPut = true;
      return false;
    }
    return ensureRecord.call(this, subject);
  });
  try {
    const path = await run(
      (input) => {
        if (input.step.id === "consent") fixture = input;
      },
      { stopAfter: "consent" },
    );
    expect(checkedAfterPut).toBe(true);
    expect(records(fixture!, "sam-agent")).not.toContainEqual(
      expect.objectContaining({ type: "message-out", kind: "deliver" }),
    );
    expect(path.trace!.events).not.toContainEqual(
      expect.objectContaining({
        agent: "sams-agent",
        outcome: "go",
        caption: expect.stringContaining("deliver"),
      }),
    );
    expect(await acl(fixture!.pod)).not.toContain(lender);
  } finally {
    ready.mockRestore();
  }
});

type LostRow = {
  type?: string;
  check?: string;
  verdict?: string;
  outcome?: string;
  gateRun?: number;
};
it.each([
  ["delivery row", (row: LostRow) => row.type === "message-out"],
  ["last check", (row: LostRow) => row.check === "evidence" && row.verdict === "pass"],
  ["go", (row: LostRow) => row.type === "gate-decision" && row.outcome === "go"],
  ["save after its go", undefined],
  ["save after the go that a person approved", undefined],
] as const)(
  "keeps a delivery back, and closes its access, when its %s fails, also after a restart (CORE-OUT-9a)",
  async (what, lost) => {
    let fixture: Fixture | undefined;
    let failures = 0;
    /** The approvals that the delivery uses. */
    const approvals: string[] = [];
    const byPerson = what.includes("a person");
    let intended: string | undefined;
    let over = false;
    let exposed = false;
    let store: MemoryStateStore | undefined;
    const save = MemoryStateStore.prototype.save;
    const snapshots = vi.spyOn(MemoryStateStore.prototype, "save").mockImplementation(function (
      this: MemoryStateStore,
      state,
    ) {
      if (Object.keys(state.pendingPodGrants).length) store = this;
      if (!lost && intended && state.outbox[intended]) {
        exposed ||= !!fixture!.runtimes.get("sam-agent")!["state"].outbox[intended];
        failures++;
        throw new Error("Fictional save failure");
      }
      save.call(this, state);
    });
    try {
      const running = run(
        (input) => {
          if (byPerson) separateApprovals(input.runtimes);
          if (input.step.id !== "consent" || fixture) return;
          fixture = input;
          const agent = input.runtimes.get("sam-agent")!;
          if (byPerson)
            for (const gate of [agent["options"].gates, agent["outbound"]["deps"].gate])
              Object.assign(gate!, { personDecisions: [{ action: "distribute" }] });
          const ledger = input.ledgers.get("sam-agent")!;
          const append = ledger.append.bind(ledger);
          ledger.append = (record, ...rest) => {
            const row = record as LostRow & { id?: string };
            if (row.type === "message-release-sealed") intended = row.id;
            if (intended && row.type === "approval-consumed") approvals.push(String(row.id));
            exposed ||= !!intended && !!input.runtimes.get("sam-agent")!["state"].outbox[intended];
            // The fault ends with the delivery: the withdrawal of its access is recorded too.
            if (row.type === "gate-decision" && row.outcome === "stop") over = true;
            if (intended && !over && lost?.(row)) {
              failures++;
              throw new Error("Fictional append failure");
            }
            return append(record, ...rest);
          };
        },
        { stopAfter: "consent" },
      );
      const path = await running;
      if (byPerson) {
        const agent = fixture!.runtimes.get("sam-agent")!;
        const { actionDigest, conversation } = agent.pendingApprovals()[0]!;
        const at = agent["now"]();
        const approval = await signApproval(await testKey("engine/sam-agent/owner"), {
          type: "OwnerApproval",
          id: "urn:approval:delivery",
          issuer: agent.identity.party!,
          actor: agent.identity.actor,
          conversation,
          actionDigest,
          decision: "approve",
          issuedAt: at,
          validUntil: new Date(Date.parse(at) + 3_600_000).toISOString(),
        });
        await agent.submitApproval(approval);
      }
      expect(failures).toBeGreaterThan(0);
      expect(exposed).toBe(false);
      const sender = fixture!.runtimes.get("sam-agent")!;
      const ledger = fixture!.ledgers.get("sam-agent")!;
      expect(sender["state"].outbox).not.toHaveProperty([intended!]);
      // The use of an approval is recorded with the save, after the rows that the other cases lose.
      const used = byPerson ? "urn:approval:delivery" : expect.stringContaining("-approval:");
      expect(approvals).toEqual(lost ? [] : [used]);
      for (const id of approvals) expect(sender["state"].usedApprovals).not.toHaveProperty([id]);
      expect(sender["state"].pendingPodGrants).toEqual({});
      expect(Object.values(sender["state"].duties.work)).toEqual([]);
      expect(await acl(fixture!.pod)).not.toContain(lender);
      const events = path.trace!.events.filter(({ agent }) => agent === "sams-agent");
      expect(events).not.toContainEqual(
        expect.objectContaining({
          kind: "message-out",
          packet: expect.objectContaining({ kind: "deliver" }),
        }),
      );
      // The trace of the path ends before the person approves.
      const written = [...(byPerson ? [] : [events]), records(fixture!, "sam-agent")];
      for (const rows of written as LostRow[][]) {
        const run = rows.filter(({ gateRun }) => gateRun !== undefined);
        // The delivery stops, and the end of the access it had opened is a run of its own.
        expect(run.filter(({ outcome }) => outcome).slice(-2)).toMatchObject([
          { outcome: "stop", reason: "record-unavailable" },
          { outcome: "go" },
        ]);
        expect(run.filter(({ check }) => check === "evidence").slice(-2)).toMatchObject([
          { verdict: "indeterminate", reason: "record-unavailable" },
          { verdict: "pass" },
        ]);
      }
      expect(gateRunProblems(path.trace!.events)).toEqual([]);
      // The process ends here, and another opens what was saved.
      snapshots.mockRestore();
      const saved = store!.load();
      expect(saved.outbox).not.toHaveProperty([intended!]);
      for (const id of approvals) expect(saved.usedApprovals).not.toHaveProperty([id]);
      const { options, presentationSink: sink } = sender as unknown as {
        options: AgentRuntimeOptions;
        presentationSink: TraceSink;
      };
      sender.close();
      const reopened = await AgentRuntime.create({
        ...options,
        gates: { ...options.gates!, sink },
        trackHandOff: true,
        store: store!,
        ledger,
      });
      expect(reopened.undeliveredOutbound().map(({ message }) => message.id)).not.toContain(
        intended,
      );
      await reopened.recover();
      expect(await acl(fixture!.pod)).not.toContain(lender);
      expect(reopened["state"].pendingPodGrants).toEqual({});
      for (const id of approvals) expect(reopened["state"].usedApprovals).not.toHaveProperty([id]);
    } finally {
      snapshots.mockRestore();
    }
  },
  300_000,
);

solidTest(
  "leaves both grant attempts for recovery when the second journal sync fails",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "awp-grant-save-"));
    const statePath = join(dir, "state");
    const ledgerPath = join(dir, "ledger");
    const ledger = new FileLedger(ledgerPath);
    const store = new FileStateStore(statePath);
    let created: AgentRuntimeOptions | undefined;
    let fixture: Fixture | undefined;
    const create = AgentRuntime.create.bind(AgentRuntime);
    using creating = vi.spyOn(AgentRuntime, "create").mockImplementation((setup, messages) => {
      if (setup.identity.actor !== sam) return create(setup, messages);
      created = { ...setup, store, ledger, trackHandOff: true };
      return create(created, messages);
    });
    let reopened: AgentRuntime | undefined;
    try {
      await run(
        (input) => {
          separateApprovals(input.runtimes);
          if (input.step.id !== "consent") return;
          fixture = input;
          const agent = input.runtimes.get("sam-agent")!;
          for (const gate of [agent["options"].gates, agent["outbound"]["deps"].gate])
            Object.assign(gate!, { personDecisions: [{ action: "distribute" }] });
        },
        { stopAfter: "consent" },
      );
      creating.mockRestore();
      const { pod, runtimes } = fixture!;
      const agent = runtimes.get("sam-agent")!;
      const { actionDigest, conversation } = agent.pendingApprovals()[0]!;
      const original = pod.stored(item)!;
      const secondItem = {
        id: "urn:test:second-grant",
        issuer: original.issuer,
        claimType: original.claimType,
      };
      await pod.store(secondItem, "Second test statement", () => {});
      const second = pod.stored(secondItem.id)!;
      const outbound = agent["outbound"];
      const grants = outbound.accessGrants.bind(outbound);
      using granting = vi.spyOn(outbound, "accessGrants").mockImplementation((intent) => {
        const checked = grants(intent);
        if (!checked?.length) return checked;
        const { pointer, fragment } = checked[0]!;
        return [
          ...checked,
          {
            fragment,
            pointer: {
              ...pointer,
              item: secondItem,
              resource: second.resource,
              digest: second.digest,
              id: `${second.resource}.acl#${fragment}`,
            },
          },
        ];
      });
      const at = agent["now"]();
      const approval = await signApproval(await testKey("engine/sam-agent/owner"), {
        type: "OwnerApproval",
        id: "urn:approval:two-grants",
        issuer: owner,
        actor: sam,
        conversation,
        actionDigest,
        decision: "approve",
        issuedAt: at,
        validUntil: new Date(Date.parse(at) + 3_600_000).toISOString(),
      });
      const save = store.save.bind(store);
      const fsync = fs.fsyncSync;
      let requestsAtFailure: number | undefined;
      const cause = new Error("Directory sync failed");
      using saving = vi.spyOn(store, "save").mockImplementation((state) => {
        if (requestsAtFailure !== undefined || Object.keys(state.pendingPodGrants).length !== 2)
          return save(state);
        const sync = vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => {
          if (fstatSync(fd).isDirectory()) {
            requestsAtFailure = pod.storage.accessLog.length;
            throw cause;
          }
          fsync(fd);
        });
        syncBuiltinESMExports();
        try {
          save(state);
        } finally {
          sync.mockRestore();
          syncBuiltinESMExports();
        }
      });
      const result = await agent.submitApproval(approval).catch((error: unknown) => error);
      expect(requestsAtFailure).toBeDefined();
      expect.soft(result).toMatchObject({ name: "SnapshotNotSyncedError", cause });
      expect.soft(pod.storage.accessLog.slice(requestsAtFailure)).toEqual([]);
      expect.soft(ledger.head()).toEqual(store.load().ledgerAuditHead);
      const saved = store.load();
      expect(
        Object.values(saved.pendingPodGrants).map(({ grant }) => grant.pointer.resource),
      ).toEqual([resource, second.resource]);
      const read = pod.storage.client(lender, await testKey("engine/north-agent/actor"));
      expect.soft((await read(resource)).status).toBe(200);
      expect((await read(second.resource)).status).toBe(403);
      agent.close();

      const again = new FileStateStore(statePath);
      reopened = await create({ ...created!, store: again, ledger: new FileLedger(ledgerPath) });
      reopened.recoverRecord();
      await reopened.recover();
      expect((await read(resource)).status).toBe(403);
      expect((await read(second.resource)).status).toBe(403);
      const settled = again.load();
      expect(settled.pendingPodGrants).toEqual({});
      expect(settled.usedApprovals["urn:approval:two-grants"]).toBeUndefined();
      expect(Object.values(settled.outbox).some(({ kind }) => kind === "deliver")).toBe(false);
      expect(Object.values(settled.duties.work)).toEqual([]);
    } finally {
      reopened?.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it.each([
  "new snapshot survives",
  "old snapshot survives",
] as const)("settles an approved delivery after a directory sync failure (%s)", async (outcome) => {
  const dir = mkdtempSync(join(tmpdir(), "awp-release-save-"));
  const statePath = join(dir, "state");
  const ledgerPath = join(dir, "ledger");
  const ledger = new FileLedger(ledgerPath);
  let store = new FileStateStore(statePath);
  let runtime: AgentRuntime | undefined;
  let options: AgentRuntimeOptions | undefined;
  const create = AgentRuntime.create.bind(AgentRuntime);
  const creating = vi.spyOn(AgentRuntime, "create").mockImplementation((setup, messages) => {
    if (setup.identity.actor !== sam) return create(setup, messages);
    options = { ...setup, store, ledger, trackHandOff: true };
    return create(options, messages);
  });
  try {
    await run(
      ({ step, runtimes }) => {
        separateApprovals(runtimes);
        if (step.id !== "consent") return;
        runtime = runtimes.get("sam-agent")!;
        for (const gate of [runtime["options"].gates, runtime["outbound"]["deps"].gate])
          Object.assign(gate!, { personDecisions: [{ action: "distribute" }] });
      },
      { stopAfter: "consent" },
    );
    creating.mockRestore();
    const agent = runtime!;
    const { actionDigest, conversation } = agent.pendingApprovals()[0]!;
    const approvalId = "urn:approval:failed-delivery-save";
    const at = agent["now"]();
    const approval = await signApproval(await testKey("engine/sam-agent/owner"), {
      type: "OwnerApproval",
      id: approvalId,
      issuer: owner,
      actor: sam,
      conversation,
      actionDigest,
      decision: "approve",
      issuedAt: at,
      validUntil: new Date(Date.parse(at) + 3_600_000).toISOString(),
    });
    const failure = new Error("Fictional snapshot write failure");
    const save = store.save.bind(store);
    let before: Buffer | undefined;
    let id: string | undefined;
    const saving = vi.spyOn(store, "save").mockImplementation((state) => {
      const delivery = Object.values(state.outbox).find((entry) => entry.kind === "deliver");
      if (before || !delivery) return save(state);
      before = readFileSync(statePath);
      const sync = fs.fsyncSync;
      const fault = vi.spyOn(fs, "fsyncSync").mockImplementation((fd) => {
        if (!id && fstatSync(fd).isDirectory()) {
          id = delivery.id;
          throw failure;
        }
        sync(fd);
      });
      syncBuiltinESMExports();
      try {
        save(state);
      } catch (cause) {
        if (outcome === "old snapshot survives")
          throw new Error("Release checkpoint failed", { cause });
        throw cause;
      } finally {
        fault.mockRestore();
        syncBuiltinESMExports();
      }
    });
    const takingBack = vi.spyOn(ledger, "takeBack");
    const attempt = await agent.submitApproval(approval).catch((error: unknown) => error);
    saving.mockRestore();
    expect(id).toBeDefined();
    expect(agent.undeliveredOutbound().map(({ id }) => id)).not.toContain(id);
    const completed = () =>
      ledger
        .entries()
        .filter(({ record }) => record.type === "approval-consumed" && record.id === approvalId);
    expect(takingBack).not.toHaveBeenCalled();
    expect(completed()).toHaveLength(1);
    expect(store.load().usedApprovals[approvalId]).toBe(true);
    expect(store.load().pending[actionDigest]).toBeUndefined();
    await expect(agent.checkpoint()).rejects.toThrow(/reopen.*runtime/i);
    expect(attempt).toMatchObject(
      outcome === "new snapshot survives"
        ? { name: "SnapshotNotSyncedError", cause: failure }
        : { cause: { name: "SnapshotNotSyncedError", cause: failure } },
    );
    const savedHead = store.load().ledgerAuditHead!;
    expect(ledger.entries().find(({ seq }) => seq === savedHead.seq)?.hash).toBe(savedHead.hash);
    agent.close();
    if (outcome === "old snapshot survives") writeFileSync(statePath, before!);
    store = new FileStateStore(statePath);
    const reopenedLedger = new FileLedger(ledgerPath);
    runtime = await create({ ...options!, store, ledger: reopenedLedger });
    runtime.recoverRecord();
    await runtime.recover();
    const queued = runtime.undeliveredOutbound().map(({ id }) => id);
    if (outcome === "new snapshot survives") {
      expect(queued.filter((queuedId) => queuedId === id)).toHaveLength(1);
      await runtime.markHandedOff([id!]);
      await runtime.recover();
      expect(runtime.undeliveredOutbound().map(({ id }) => id)).not.toContain(id);
    } else {
      expect(queued).not.toContain(id);
      expect(
        reopenedLedger
          .entries()
          .some(({ record }) => record.type === "approval-consumed" && record.id === approvalId),
      ).toBe(false);
    }
  } finally {
    creating.mockRestore();
    runtime?.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 300_000);

it.each([
  ["gives false", "record-unavailable"],
  ["throws", "record-unavailable"],
  ["gives false and recovers", undefined],
  ["waits for a stop", "stopped-by-principal"],
  ["gives false and recovers after a stop", "stopped-by-principal"],
] as const)(
  "ends a delivery in one decision when a mirror write %s (CORE-OUT-9a)",
  async (how, reason) => {
    /** Lose the mirror write with this number, and give the number of writes. */
    const attempt = async (failing: number) => {
      let fixture: Fixture | undefined;
      let from = 0;
      let writes = 0;
      let stopping: Promise<unknown> | undefined;
      const path = await run(
        async (input) => {
          if (input.step.id !== "consent") return;
          fixture = input;
          from = records(input, "sam-agent").length;
          const sender = input.runtimes.get("sam-agent")!;
          const at = sender["now"]();
          const instruction = await signPrincipalInstruction(
            await testKey("engine/sam-agent/owner"),
            {
              type: "PrincipalInstruction",
              action: "stop",
              sequence: 1,
              issuer: sender.identity.party!,
              actor: sender.identity.actor,
              issuedAt: at,
              validUntil: new Date(Date.parse(at) + 3_600_000).toISOString(),
            },
          );
          // The stop comes from outside the step that is waiting.
          const stop = AsyncResource.bind(async () => {
            stopping = sender.stop(instruction);
            await vi.waitFor(() => expect(sender["stopped"]).toBe(true));
          });
          Object.assign(sender["outbound"]["deps"].gate, {
            recordMirror: {
              flush: async () => {
                if (++writes !== failing) return true;
                if (how === "throws") throw new Error("Fictional mirror failure");
                if (how !== "waits for a stop") return false;
                await stop();
                return true;
              },
              ...(how.includes("recovers") && {
                recover: async () => {
                  if (how.endsWith("stop")) await stop();
                },
                maxWaitMs: 60_000,
              }),
            },
          });
        },
        { stopAfter: "consent" },
      );
      await stopping;
      const sender = fixture!.runtimes.get("sam-agent")!;
      const events = path.trace!.events.filter(
        ({ agent, part }) => agent === "sams-agent" && part === "outbound-gate",
      );
      const rows = records(fixture!, "sam-agent");
      return {
        writes,
        problems: gateRunProblems(path.trace!.events),
        decision: events.findLast(({ kind }) => kind === "decision"),
        decisions: events.filter(({ kind }) => kind === "decision").length,
        recorded: rows.filter(
          ({ type, gate }) => type === "gate-decision" && gate === "outbound-gate",
        ).length,
        delivered: rows.slice(from).some((r) => r.type === "message-out" && r.kind === "deliver"),
        queued: Object.values(sender["state"].outbox).filter(({ message }) =>
          message?.evidence?.some(isAccessPointer),
        ).length,
        grants: Object.keys(sender["state"].pendingPodGrants).length,
        open: (await acl(fixture!.pod)).includes(lender),
      };
    };
    const whole = await attempt(0);
    const sent = { queued: 1, delivered: true, open: true };
    expect(whole).toMatchObject({ ...sent, problems: [], decision: { outcome: "go" } });
    // The delivery makes the last three writes: one after its checks, two after the access opens.
    for (let failing = whole.writes - 2; failing <= whole.writes; failing++) {
      const { decision, ...found } = await attempt(failing);
      expect.soft(found, `write ${failing}`).toMatchObject({
        ...(reason ? { queued: 0, delivered: false, open: false } : sent),
        grants: 0,
        problems: [],
        decisions: whole.decisions,
        recorded: whole.recorded,
      });
      expect
        .soft(decision, `write ${failing}`)
        .toMatchObject(reason ? { outcome: "stop", reason } : { outcome: "go" });
    }
  },
  300_000,
);

solidTest("flushes the confirmed grant and seal before committing the outbox", async () => {
  let fixture: Fixture | undefined;
  let flush: { grant: boolean; sealed: boolean; outbox: boolean } | undefined;
  const snapshots = vi.spyOn(MemoryStateStore.prototype, "save");
  const ensureRecord = OutboundGate.prototype.ensureRecord;
  const ready = vi.spyOn(OutboundGate.prototype, "ensureRecord").mockImplementation(async function (
    this: OutboundGate,
    subject,
  ) {
    if (fixture) {
      const ledger = records(fixture, "sam-agent");
      if (ledger.some((r) => r.type === "message-release-sealed" && r.id === subject)) {
        flush = {
          grant: ledger.some((r) => r.type === "access-granted" && r.pointer && r.pointerDigest),
          sealed: ledger.some(
            (r) => r.type === "message-release-sealed" && r.id === subject && r.wireDigest,
          ),
          outbox: snapshots.mock.calls.some(([state]) => !!state.outbox[subject]),
        };
        return false;
      }
    }
    return ensureRecord.call(this, subject);
  });
  try {
    const path = await run(
      (input) => {
        if (input.step.id === "consent") fixture = input;
      },
      { stopAfter: "consent" },
    );
    expect(flush).toEqual({ grant: true, sealed: true, outbox: false });
    expect(path.trace!.events).not.toContainEqual(
      expect.objectContaining({
        agent: "sams-agent",
        kind: "message-out",
        packet: expect.objectContaining({ kind: "deliver" }),
      }),
    );
    expect(records(fixture!, "sam-agent")).toContainEqual(
      expect.objectContaining({ type: "message-release-aborted" }),
    );
    expect(await acl(fixture!.pod)).not.toContain(lender);
  } finally {
    ready.mockRestore();
    snapshots.mockRestore();
  }
});

solidTest("erases both the purpose-store copy and the gate statement at deleteBy", async () => {
  let fixture: Fixture | undefined;
  await run(
    (input) => {
      if (input.step.id === "balance-read") fixture = input;
    },
    { stopAfter: "balance-read" },
  );
  const { runtimes, stores, advance } = fixture!;
  const reader = runtimes.get("north-agent")!;
  const store = stores.get("north-store")!;
  const held = () => reader.admittedStatements().find((fact) => fact.id === item);
  expect(held()).toMatchObject({ balance: 90000 });
  expect(store.has(item)).toBe(true);
  const { pointer } = pointerOf(delivery);
  advance(Date.parse(pointer.copy.deleteBy) - Date.parse(pointer.validFrom) - day);
  await reader.dischargeDuties();
  expect(held()).toBeDefined();
  expect(store.has(item)).toBe(true);
  // A replacement delivery changes the pointer used for the next read. The older copy
  // keeps its own deletion deadline even after that lookup changes.
  const state = Reflect.get(reader, "state") as RuntimeState;
  const key = `_reference:${item}`;
  const original = domainValue(state.domain[key]) as { pointer: AccessPointer } & Record<
    string,
    unknown
  >;
  const { pointer: first } = original;
  const replacement = {
    ...first,
    terms: { ...first.terms, grant: { ...first.terms.grant, id: "urn:replacement:grant" } },
  };
  state.domain[key] = {
    ...original,
    pointer: replacement,
  } as unknown as RuntimeState["domain"][string];
  advance(day);
  const snapshots = vi.spyOn(MemoryStateStore.prototype, "save");
  try {
    await reader.dischargeDuties();
    const saved = snapshots.mock.calls.at(-1)?.[0];
    const retained = Object.values(saved?.contextItems ?? {})
      .flat()
      .filter((entry) => entry.id === item);
    expect(retained).toContainEqual(expect.objectContaining({ accepted: false, kind: "memory" }));
    expect(
      retained.every((entry) => entry.statement === undefined && entry.original === undefined),
    ).toBe(true);
    expect(saved?.precedenceHolds[item]).toBeUndefined();
    expect(saved?.duties.work).toEqual(
      expect.objectContaining({
        [Object.values(state.duties.work).find(
          (duty) => duty.referenceCopy?.grant === first.terms.grant.id,
        )!.id]: expect.objectContaining({ status: "discharged" }),
      }),
    );
  } finally {
    snapshots.mockRestore();
  }
  expect({ stored: store.has(item), retained: held() !== undefined }).toEqual({
    stored: false,
    retained: false,
  });
  expect(store.tombstones()).toContainEqual(expect.objectContaining({ id: item }));
  expect(records(fixture!, "north-agent")).toContainEqual(
    expect.objectContaining({ type: "duty-discharged", kind: "delete", items: [item] }),
  );
});

solidTest("refuses to retain a reference when its operation cannot erase the copy", async () => {
  let fixture: Fixture | undefined;
  const prototype = LenderPrequalHandler.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "eraseReferenceCopy")!;
  try {
    await run(
      (input) => {
        if (input.step.id !== "balance-read") return;
        fixture = input;
        Object.defineProperty(prototype, "eraseReferenceCopy", { ...descriptor, value: undefined });
      },
      { stopAfter: "balance-read" },
    );
    expect(fixture!.stores.get("north-store")!.has(item)).toBe(false);
    expect(
      fixture!.runtimes
        .get("north-agent")!
        .admittedStatements()
        .some((s) => s.id === item),
    ).toBe(false);
    expect(records(fixture!, "north-agent")).toContainEqual(
      expect.objectContaining({
        type: "reference-read-refused",
        reason: "terms-not-acceptable",
      }),
    );
  } finally {
    Object.defineProperty(prototype, "eraseReferenceCopy", descriptor);
  }
});

solidTest(
  "refuses a signed statement outside the operation schema before retaining it",
  async () => {
    let fixture: Fixture | undefined;
    const path = await run(
      (input) => {
        if (input.step.id === "balance-read") fixture = input;
      },
      {
        stopAfter: "balance-read",
        change(scenario) {
          scenario.statements.find((s) => s.id === "deposit")!.value.balance = "90000";
        },
      },
    );
    const { checks, decision } = readDecision(path.trace!, "evidence-invalid");
    expect(checks.map((e) => [e.check, e.verdict])).toEqual([
      ["integrity", "pass"],
      ["source", "pass"],
      ["authority", "pass"],
      ["terms", "pass"],
      ["fitness", "fail"],
    ]);
    expect(decision.outcome).toBe("refuse");
    expect(
      fixture!.runtimes
        .get("north-agent")!
        .admittedStatements()
        .some((s) => s.id === item),
    ).toBe(false);
    expect(fixture!.stores.get("north-store")!.has(item)).toBe(false);
    expect(path.trace!.events).not.toContainEqual(
      expect.objectContaining({
        agent: "lender",
        kind: "store",
        fact: expect.objectContaining({ id: item }),
      }),
    );
  },
);

solidTest(
  "repeats a separately approved delivery by reference when the request arrives again",
  async () => {
    let request: OutboundMessage | undefined;
    let runtime: AgentRuntime | undefined;
    await run(
      ({ step, queued, runtimes }) => {
        separateApprovals(runtimes);
        if (step.id === "terms-arrive") request = queued.find((out) => out.kind === "propose");
        if (step.id !== "consent") return;
        runtime = runtimes.get("sam-agent")!;
        for (const gate of [runtime["options"].gates, runtime["outbound"]["deps"].gate])
          Object.assign(gate!, { personDecisions: [{ action: "distribute" }] });
      },
      { stopAfter: "consent" },
    );
    const agent = runtime!;
    const { actionDigest, conversation } = agent.pendingApprovals()[0]!;
    const at = agent["now"]();
    const released = await agent.submitApproval(
      await signApproval(await testKey("engine/sam-agent/owner"), {
        type: "OwnerApproval",
        id: "urn:approval:repeated-delivery",
        issuer: agent.identity.party!,
        actor: agent.identity.actor,
        conversation,
        actionDigest,
        decision: "approve",
        issuedAt: at,
        validUntil: new Date(Date.parse(at) + 3_600_000).toISOString(),
      }),
    );
    const first = released.outbound.find((out) => out.kind === "deliver")!;
    pointerOf(first);
    const result = await agent.receive(request!.wire);
    expect(result).toMatchObject({ disposition: "duplicate" });
    expect(result.reason).toBeUndefined();
    expect(result.outbound.filter((out) => out.kind === "deliver")).toEqual([first]);
  },
);
