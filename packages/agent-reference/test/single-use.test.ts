// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-36 / sst-ans.275d)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 3)
// AUTHORED-BY Codex GPT-6.2 Sol (PR #762 fix round 4)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { LocalSingleUseRegister } from "../src/mechanisms/single-use.js";
import * as statements from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime/agent.js";
import type { EffectAdapter } from "../src/runtime/operations.js";
import { FileLedger, MemoryLedger, verifyLedgerAtHead } from "../src/store/ledger.js";
import { FileStateStore, MemoryStateStore, type StateStore } from "../src/store/state.js";
import { recordWait } from "../src/trace/types.js";
import { type OwnListEntry, TrustResolver } from "../src/trust/resolver.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import * as jws from "../src/wire/jws-compact.js";
import { controlledWait } from "./helpers/controlled-wait.js";
import { deferred } from "./helpers/deferred.js";
import { serviceRuns } from "./helpers/service-runs.js";

const runs = serviceRuns();

async function fixture(store: StateStore = new MemoryStateStore()) {
  const keys = await Promise.all(["register", "a", "b"].map((x) => testKey(`once/${x}`)));
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:register",
    sourceAuthority: [],
    keys: keys.map((k, i) => ({
      kid: k.kid,
      alg: k.alg,
      publicJwk: k.publicJwk,
      role: i ? "actor" : "issuer",
      subject: i ? `urn:actor:${i}` : "urn:register",
      ...(i ? { party: `urn:party:${i}` } : {}),
    })),
  });
  let at = "2026-11-13T09:00:00.000Z";
  let requestId = 0;
  const options = {
    identity: "urn:register",
    key: required(keys[0]),
    trust,
    store,
    ledger: new MemoryLedger(),
    items: [
      {
        id: "urn:item",
        issuer: "urn:register",
        state: "active" as const,
        redeemers: ["urn:party:1", "urn:party:2"],
        purposes: ["urn:purpose"],
      },
    ],
    now: () => at,
    maxAgeSeconds: 60,
    resolver: { resolve: async () => undefined },
  };
  const service = new LocalSingleUseRegister({ ...options, sink: runs.sink() });
  async function request(actor = 1, operation = "redeem", until?: string) {
    return statements.signStatement(required(keys[actor]), "awp-single-use-request+jws", {
      type: "SingleUseRequest",
      id: `urn:request:${++requestId}`,
      actor: `urn:actor:${actor}`,
      party: `urn:party:${actor}`,
      item: "urn:item",
      operation,
      at,
      purpose: "urn:purpose",
      for: `urn:effect:${actor}`,
      ...(until ? { until } : {}),
    });
  }
  return {
    service,
    request,
    options,
    advance: (value: string) => {
      at = value;
    },
  };
}
it("keeps separate runs for two registers writing the same ledger", async () => {
  const f = await fixture();
  const sink = runs.sink();
  const a = new LocalSingleUseRegister({ ...f.options, sink });
  const b = new LocalSingleUseRegister({ ...f.options, sink });
  expect((await a.request(await f.request())).ok).toBe(true);
  expect((await b.request(await f.request())).ok).toBe(false);
});
it("makes exactly one concurrent redemption succeed, including through separate instances sharing a store", async () => {
  const f = await fixture();
  const other = new LocalSingleUseRegister({ ...f.options, sink: runs.sink() });
  const [a, b] = await Promise.all([f.request(1), f.request(2)]);
  const answers = await Promise.all([f.service.request(a), other.request(b)]);
  expect(answers.filter((r) => r.ok)).toHaveLength(1);
  expect(answers.find((r) => !r.ok)).toMatchObject({ reason: "status-withdrawn" });
  expect(f.options.store.load().domain["single-use:urn:item"]).toMatchObject({
    status: "redeemed",
    redeemedBy: `urn:party:${answers[0]?.ok ? 1 : 2}`,
  });
});
it("keeps reservation and redemption across file-store restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "single-use-"));
  try {
    const store = new FileStateStore(join(dir, "state.json"));
    const f = await fixture(store);
    expect(
      await f.service.request(await f.request(1, "reserve", "2026-11-13T09:01:00.000Z")),
    ).toMatchObject({ ok: true });
    store.close();
    const nextStore = new FileStateStore(join(dir, "state.json"));
    const next = await fixture(nextStore);
    expect(await next.service.request(await next.request(2))).toMatchObject({
      reason: "status-withdrawn",
    });
    expect(await next.service.request(await next.request(1))).toMatchObject({ ok: true });
    nextStore.close();
    const finalStore = new FileStateStore(join(dir, "state.json"));
    const last = await fixture(finalStore);
    expect(await last.service.request(await last.request(2))).toMatchObject({
      reason: "status-withdrawn",
    });
    finalStore.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("expires a reservation and supports gated release without consuming the item", async () => {
  const f = await fixture();
  await f.service.request(await f.request(1, "reserve", "2026-11-13T09:00:10.000Z"));
  f.advance("2026-11-13T09:00:11.000Z");
  expect(
    await f.service.request(await f.request(2, "reserve", "2026-11-13T09:01:00.000Z")),
  ).toMatchObject({ ok: true });
  expect(await f.service.request(await f.request(2, "release"))).toMatchObject({ ok: true });
  expect(await f.service.request(await f.request(1))).toMatchObject({ ok: true });
});
it("refuses withdrawn items, forged actors and expired reservations", async () => {
  const f = await fixture();
  f.options.store.save({
    ...f.options.store.load(),
    domain: { "single-use:urn:item": { status: "withdrawn" } },
  });
  expect(await f.service.request(await f.request(1))).toMatchObject({ reason: "status-withdrawn" });
  const next = await fixture();
  expect(
    await next.service.request(await next.request(1, "reserve", "2026-11-13T08:00:00.000Z")),
  ).toMatchObject({ reason: "expired" });
  expect(await next.service.request("bad.jws.signature")).toMatchObject({
    reason: "bad-signature",
  });
});
it("stops before querying or redeeming at a blocked escrow register", async () => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "sell-a-car");
  scenario.branches = [];
  scenario.expect = [];
  const register = required(scenario.parties.find(({ id }) => id === "escrow")).identity;
  const requests = vi.spyOn(LocalSingleUseRegister.prototype, "request");
  try {
    const [unblocked] = await runScenario(profile, scenario, { compare: false });
    expect(unblocked?.trace).toBeDefined();
    expect(requests).toHaveBeenCalledTimes(2);
    requests.mockClear();

    required(scenario.trust.ownLists["owner-agent"]).push({
      party: register,
      tasks: [],
      block: true,
    });
    const [blocked] = await runScenario(profile, scenario, { compare: false });
    expect(blocked?.trace?.events).toContainEqual(
      expect.objectContaining({
        check: "evidence",
        verdict: "fail",
        reason: "source-not-authoritative",
        refs: expect.arrayContaining([expect.objectContaining({ id: register })]),
        resolution: expect.objectContaining({
          question: expect.stringContaining("The escrow register"),
          path: [
            expect.objectContaining({
              kind: "own-list",
              says: expect.stringContaining("escrow register"),
            }),
          ],
        }),
      }),
    );
    expect(blocked?.actual).toMatchObject({ outcome: "stop", reason: "source-not-authoritative" });
    expect(requests).not.toHaveBeenCalled();
  } finally {
    requests.mockRestore();
  }
});

it.each([
  "no block policy",
  "a malformed register IRI",
])("stops before querying or redeeming with %s", async (condition) => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "sell-a-car");
  scenario.branches = [];
  scenario.expect = [];
  const actor = required(scenario.parties.find(({ id }) => id === "owner-agent")?.actor);
  const create = AgentRuntime.create.bind(AgentRuntime);
  const alteredPolicy = vi.spyOn(AgentRuntime, "create").mockImplementation((options) => {
    const gates = options.gates;
    if (options.identity.actor !== actor || !gates?.singleUse) return create(options);
    if (condition === "no block policy")
      return create({ ...options, gates: { ...gates, resolver: undefined } });
    return create({
      ...options,
      gates: {
        ...gates,
        singleUse: {
          ...gates.singleUse,
          actions: gates.singleUse.actions.map((rule) => ({
            ...rule,
            register: "urn:register:%GG",
          })),
        },
      },
    });
  });
  const requests = vi.spyOn(LocalSingleUseRegister.prototype, "request");
  try {
    const [result] = await runScenario(profile, scenario, { compare: false });
    expect(result?.trace?.events).toContainEqual(
      expect.objectContaining({
        check: "evidence",
        verdict: "fail",
        reason: "source-not-authoritative",
      }),
    );
    expect(result?.actual).toMatchObject({ outcome: "stop", reason: "source-not-authoritative" });
    expect(requests).not.toHaveBeenCalled();
  } finally {
    requests.mockRestore();
    alteredPolicy.mockRestore();
  }
});

it.each([
  "unblocked",
  "blocked",
  "legacy",
])("recovery uses the first attempt's authorities after pruning (%s)", async (mode) => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "sell-a-car");
  scenario.branches = [];
  scenario.expect = [];
  const register = required(scenario.parties.find(({ id }) => id === "escrow")).identity;
  const owner = required(scenario.parties.find(({ id }) => id === "owner-agent")).actor;
  const execute = vi
    .fn()
    .mockResolvedValueOnce({ conclusion: "uncertain", reason: "provider timed out" })
    .mockResolvedValue({ conclusion: "completed", observed: {} });
  const reconcile = vi.fn().mockResolvedValue({
    conclusion: "not-executed",
    reason: "provider confirmed absence",
  });
  const create = AgentRuntime.create.bind(AgentRuntime);
  const dir = mkdtempSync(join(tmpdir(), "awp-recovery-authorities-"));
  const ledger = new FileLedger(join(dir, "evidence"), { segmentMaxEntries: 24, maxSegments: 1 });
  let saved: AgentRuntimeOptions | undefined;
  const capture = vi.spyOn(AgentRuntime, "create").mockImplementation((options) => {
    if (options.identity.actor !== owner || !options.gates?.singleUse) return create(options);
    saved = {
      ...options,
      ledger,
      effects: options.effects?.map((effect) =>
        effect.id === "urn:scenario:effect" ? { ...effect, execute, reconcile } : effect,
      ),
    };
    return create(saved);
  });
  const requests = vi.spyOn(LocalSingleUseRegister.prototype, "request");
  try {
    await runScenario(profile, scenario, { compare: false });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(requests).toHaveBeenCalledTimes(2);
    expect(reconcile).not.toHaveBeenCalled();
    const options = required(saved);
    const state = options.store.load();
    const effect = required(
      Object.values(state.effects).find(({ status }) => status === "attempting"),
    );
    expect(effect.attempts).toBe(1);
    if (mode === "legacy") {
      const { authorities: _authorities, ...legacy } = effect;
      state.effects[effect.key] = legacy;
    }
    const at = options.now!().toISOString();
    for (let index = 0; index < 48; index++) ledger.append({ type: "retention-marker" }, at);
    const prune = required(ledger.preparePruning(at));
    state.ledgerAuditHead = ledger.head();
    options.store.save(state);
    prune();
    expect(verifyLedgerAtHead(ledger.entries(), state.ledgerAuditHead)).toMatchObject({
      ok: true,
      prunedThroughSeq: expect.any(Number),
    });
    expect(ledger.entries().some(({ record }) => record.type === "single-use-answer")).toBe(false);

    const events: unknown[] = [];
    const runtime = await create({
      ...options,
      gates: {
        ...options.gates,
        singleUse: undefined,
        resolver: new TrustResolver({
          principal: "Owner",
          name: String,
          trust: options.trust,
          ownList: [
            { party: options.identity.party!, tasks: ["urn:op:sell-a-car"] },
            ...(mode === "unblocked" ? [] : [{ party: register, tasks: [], block: true }]),
          ],
        }),
        sink: { agent: "owner", emit: (event) => events.push(event) },
      },
    });
    await runtime.recover();
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(requests).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledTimes(mode === "unblocked" ? 2 : 1);
    if (mode === "blocked")
      expect(events).toContainEqual(
        expect.objectContaining({
          check: "evidence",
          verdict: "fail",
          reason: "source-not-authoritative",
          resolution: expect.objectContaining({
            path: [{ at: "Owner's own list", kind: "own-list", says: `${register} is blocked.` }],
          }),
        }),
      );
    else if (mode === "unblocked") expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0]);
    else
      expect(ledger.entries()).toContainEqual(
        expect.objectContaining({
          record: expect.objectContaining({
            detail: "First-attempt authority provenance is missing.",
          }),
        }),
      );

    expect(Object.values(options.store.load().effects)).toContainEqual(
      expect.objectContaining({
        status: "concluded",
        conclusion: mode === "unblocked" ? "completed" : "not-executed",
        attempts: mode === "unblocked" ? 2 : 1,
      }),
    );
    if (mode !== "legacy") expect(effect.authorities).toContain(register);
  } finally {
    requests.mockRestore();
    capture.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

it.each([
  "signing",
  "positive reply",
  "negative reply",
  "invalid reply verification",
  "first flush",
  "second flush",
] as const)("stops the first escrow effect when its register is blocked during %s", async (pendingStep) => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "sell-a-car");
  scenario.branches = [];
  scenario.expect = [];
  const owner = required(scenario.parties.find(({ id }) => id === "owner-agent"));
  const rule = required(profile.singleUse[0]);
  const ownList: OwnListEntry[] = [...required(scenario.trust.ownLists["owner-agent"])];
  const started = deferred();
  const resume = deferred();
  const pause = () => {
    started.resolve();
    return resume.promise;
  };
  const execute = vi.fn<EffectAdapter["execute"]>().mockResolvedValue({
    conclusion: "completed",
    observed: {},
  });
  let redeemed = false;
  let flushesAfterRedemption = 0;
  const flush = async () => {
    if (redeemed) {
      flushesAfterRedemption++;
      if (
        (pendingStep === "first flush" && flushesAfterRedemption === 1) ||
        (pendingStep === "second flush" && flushesAfterRedemption === 2)
      )
        await pause();
    }
    return true;
  };
  const create = AgentRuntime.create.bind(AgentRuntime);
  const runtime = vi.spyOn(AgentRuntime, "create").mockImplementation((options) => {
    const gates = options.gates;
    if (options.identity.actor !== owner.actor || !gates?.singleUse) return create(options);
    return create({
      ...options,
      effects: options.effects?.map((effect) =>
        effect.id === "urn:scenario:effect" ? { ...effect, execute } : effect,
      ),
      gates: {
        ...gates,
        resolver: new TrustResolver({
          principal: owner.name,
          trust: options.trust,
          name: gates.name ?? String,
          ownList,
        }),
        recordMirror: { flush },
      },
    });
  });
  const sign = jws.signCompact;
  const signing = vi.spyOn(jws, "signCompact").mockImplementation(async (key, typ, payload) => {
    if (
      pendingStep === "signing" &&
      typ === "awp-single-use-request+jws" &&
      (payload as { operation?: string }).operation === rule.operation
    )
      await pause();
    return sign(key, typ, payload);
  });
  const request = LocalSingleUseRegister.prototype.request;
  const pendingReply = pendingStep === "positive reply" || pendingStep === "negative reply";
  const pendingVerification = pendingStep === "invalid reply verification";
  let statusJws: string | undefined;
  let invalidSignature = false;
  const verifyStatement = statements.verifyStatement;
  const verification = vi
    .spyOn(statements, "verifyStatement")
    .mockImplementation(async (token, options) => {
      if (!pendingVerification || token !== statusJws) return verifyStatement(token, options);
      await pause();
      const checked = await verifyStatement(token, options);
      invalidSignature =
        checked.verification.outcome === "invalid" && checked.error === "bad-signature";
      return checked;
    });
  const requests = vi
    .spyOn(LocalSingleUseRegister.prototype, "request")
    .mockImplementation(async function (this: LocalSingleUseRegister, token) {
      const { operation } = decodeCompactPayload(token);
      const answer = await request.call(this, token);
      if (answer.ok && operation === rule.operation) redeemed = true;
      if (pendingReply && operation === "status") {
        if (answer.ok) statusJws = answer.jws;
        await pause();
        if (pendingStep === "negative reply") return { ok: false, reason: "status-withdrawn" };
      }
      if (pendingVerification && answer.ok && operation === "status") {
        const [header, payload, signature] = answer.jws.split(".");
        const original = required(signature);
        const first = original.startsWith("A") ? "B" : "A";
        statusJws = `${header}.${payload}.${first}${original.slice(1)}`;
        return { ...answer, jws: statusJws };
      }
      return answer;
    });
  try {
    const running = runScenario(profile, scenario, { compare: false });
    await Promise.race([
      started.promise,
      running.then(() => {
        throw new Error(`Escrow run ended before ${pendingStep}`);
      }),
    ]);
    ownList.push({ party: rule.register, tasks: [], block: true });
    resume.resolve();
    const [result] = await running;
    expect(result?.actual).toMatchObject({ outcome: "stop", reason: "source-not-authoritative" });
    expect(result?.trace?.events).toContainEqual(
      expect.objectContaining({
        check: "evidence",
        verdict: "fail",
        reason: "source-not-authoritative",
        resolution: expect.objectContaining({
          path: [
            expect.objectContaining({
              at: `${owner.name}'s own list`,
              kind: "own-list",
              says: "The escrow register is blocked.",
            }),
          ],
        }),
      }),
    );
    const operations = requests.mock.calls.map(([token]) => decodeCompactPayload(token).operation);
    expect(operations).toEqual(
      pendingStep === "signing" || pendingReply || pendingVerification
        ? ["status"]
        : ["status", rule.operation],
    );
    if (pendingStep === "positive reply") {
      expect(statusJws).toBeDefined();
      expect(verification.mock.calls.some(([token]) => token === statusJws)).toBe(false);
    }
    if (pendingVerification) expect(invalidSignature).toBe(true);
    expect(execute).not.toHaveBeenCalled();
    if (pendingStep === "first flush") expect(flushesAfterRedemption).toBe(1);
  } finally {
    resume.resolve();
    verification.mockRestore();
    requests.mockRestore();
    signing.mockRestore();
    runtime.mockRestore();
  }
});

it.each([
  ["counts its own redemption after a wait for the record, once", true],
  ["ends the wait for the record with the age of its redemption", false],
])(
  "%s (CORE-OUT-9a)",
  async (_, recovers) => {
    const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "sell-a-car");
    scenario.branches = [];
    scenario.expect = [];
    const owner = required(scenario.parties.find(({ id }) => id === "owner-agent"));
    const rule = required(profile.singleUse[0]);
    if (!recovers) rule.maxAgeSeconds = 1;
    const execute = vi.fn<EffectAdapter["execute"]>().mockResolvedValue({
      conclusion: "completed",
      observed: {},
    });
    let state: "whole" | "redeemed" | "lost" = "whole";
    let runtime: AgentRuntime | undefined;
    // Just before the age of the redemption, and at that age.
    const wait = controlledWait(999, 1);
    const create = AgentRuntime.create.bind(AgentRuntime);
    const creating = vi.spyOn(AgentRuntime, "create").mockImplementation(async (options) => {
      const gates = options.gates;
      if (options.identity.actor !== owner.actor || !gates?.singleUse) return create(options);
      runtime = await create({
        ...options,
        effects: options.effects?.map((effect) =>
          effect.id === "urn:scenario:effect" ? { ...effect, execute } : effect,
        ),
        gates: {
          ...gates,
          recordMirror: {
            flush: async () => {
              if (state !== "redeemed") return true;
              state = "lost";
              if (!recovers) wait.begin();
              return false;
            },
            recover: recovers ? async () => {} : wait.recover,
            maxWaitMs: 60_000,
          },
        },
      });
      return runtime;
    });
    const request = LocalSingleUseRegister.prototype.request;
    const operations: unknown[] = [];
    let registerNow: string | undefined;
    const requests = vi
      .spyOn(LocalSingleUseRegister.prototype, "request")
      .mockImplementation(async function (this: LocalSingleUseRegister, token) {
        const { operation } = decodeCompactPayload(token);
        operations.push(operation);
        if (registerNow) Object.assign(this["options"], { now: () => registerNow });
        const answer = await request.call(this, token);
        if (answer.ok && operation === rule.operation && state === "whole") state = "redeemed";
        return answer;
      });
    try {
      const [result] = await runScenario(profile, scenario, { compare: false });
      expect(state).toBe("lost");
      if (!recovers) {
        expect(wait.waiting).toEqual([1, 0]);
        expect(operations).toEqual(["status", rule.operation]);
        expect(execute).not.toHaveBeenCalled();
        const events = required(result?.trace).events;
        expect(events.filter(recordWait)).toEqual([]);
        const written = events.filter(({ part, gateRun }) => part === "outbound-gate" && gateRun);
        expect(written.slice(-2)).toMatchObject([
          { check: "evidence", verdict: "indeterminate", reason: "record-unavailable" },
          { outcome: "stop", reason: "record-unavailable" },
        ]);
        return;
      }
      // The new evaluation reads the status again, and redeems nothing a second time.
      expect(operations).toEqual(["status", rule.operation, "status"]);
      expect(execute).toHaveBeenCalledOnce();
      expect(result?.trace?.events.filter(recordWait)).toHaveLength(1);
      // The redemption carried that effect, so the same action under another key gets none.
      const agent = required(runtime);
      const effect = required(
        Object.values(agent["state"].effects).find(
          ({ adapter }) => adapter === "urn:scenario:effect",
        ),
      );
      const plan = required(agent["planOf"](effect));
      const redeem = (key: string) =>
        agent["redeemForEffect"]({ ...plan, key }, [rule], () => true);
      expect(await redeem(plan.key)).toMatchObject({ ends: [expect.any(String)] });
      expect(await redeem("urn:effect:again")).toBe(false);
      expect(operations.slice(3)).toEqual(["status", "status"]);
      // The age itself is compared, as finely as the instants are stated.
      const now = agent["now"]();
      const aged = (maxAgeSeconds: number) =>
        agent["redeemForEffect"](plan, [{ ...rule, maxAgeSeconds }], () => true);
      const refusals = () =>
        agent["ledger"]
          .entries()
          .flatMap(({ record }) =>
            record.type === "single-use-effect-refusal" ? [record.reason] : [],
          );
      const before = refusals().length;
      const later = vi.spyOn(agent as unknown as { now: () => string }, "now");
      const second = new Date(Date.parse(now) + 1000).toISOString();
      later.mockReturnValue(second);
      expect(await aged(1)).toMatchObject({ ends: [second] });
      expect(await aged(0.99999999)).toBe(false);
      const later1025 = new Date(Date.parse(now) + 1025).toISOString();
      later.mockReturnValue(later1025);
      expect(await aged(1.025)).toMatchObject({ ends: [later1025] });
      expect(await aged(1.024)).toBe(false);
      expect(await aged(Number.MAX_VALUE)).toMatchObject({ ends: [expect.any(String)] });
      later.mockReturnValue(second);
      registerNow = now.replace("Z", "900Z");
      expect(await aged(0.99911)).toMatchObject({ ends: [second] });
      expect(await aged(0.999)).toBe(false);
      later.mockReturnValue(now);
      expect(await aged(1)).toBe(false);
      expect(refusals().slice(before)).toEqual(Array(4).fill("lookup-failed"));
      later.mockRestore();
    } finally {
      vi.useRealTimers();
      requests.mockRestore();
      creating.mockRestore();
    }
  },
  60_000,
);
it("checks all escrow conditions, both acceptances, exact effect parameters and current issuer standing", async () => {
  for (const attack of [
    "none",
    "missing-condition",
    "missing-acceptance",
    "different-terms",
    "financed",
    "stale",
    "amount",
    "no-register",
  ]) {
    const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "sell-a-car");
    scenario.branches = [];
    scenario.expect = [];
    if (attack === "missing-condition")
      scenario.statements = scenario.statements.filter((s) => s.id !== "complete");
    if (attack === "missing-acceptance") required(scenario.singleUseRegisters[0]).acceptances.pop();
    if (attack === "different-terms")
      required(required(scenario.singleUseRegisters[0]).acceptances[0]).termsDigest =
        "sha-256:other";
    if (attack === "financed")
      required(scenario.statements.find((s) => s.id === "search")).value.financed = true;
    if (attack === "stale")
      required(scenario.statements.find((s) => s.id === "search")).asOf =
        "2026-11-13T08:00:00.000Z";
    if (attack === "amount") {
      const step = scenario.script[1];
      if (step?.type !== "effect") throw Error("fixture");
      (step.intent.parameters as Record<string, number>).amount = 1;
      step.params.amount = 1;
    }
    if (attack === "no-register") scenario.singleUseRegisters = [];
    const [path] = await runScenario(profile, scenario, { compare: false });
    const events = path?.trace?.events ?? [];
    const stopped = events.findLast((e) => e.outcome === "stop" || e.outcome === "refuse");
    expect(stopped?.reason, attack).toBe(
      {
        none: undefined,
        "missing-condition": "evidence-missing",
        "missing-acceptance": "terms-not-acceptable",
        "different-terms": "terms-digest-mismatch",
        financed: "evidence-invalid",
        stale: "stale-data",
        amount: "terms-digest-mismatch",
        "no-register": "lookup-failed",
      }[attack],
    );
  }
  const { profile, scenario } = loadCase(
    join(import.meta.dirname, ".."),
    "prescription-dispensing",
  );
  const paths = await runScenario(profile, scenario);
  expect(paths.every((p) => !p.blocked && !p.disagrees)).toBe(true);
  expect(paths[2]?.actual).toMatchObject({ outcome: "refuse", reason: "status-withdrawn" });
});
it("an issuer can withdraw a reserved item through the register gate without erasing a redemption", async () => {
  const f = await fixture();
  await f.service.request(await f.request(1, "reserve", "2026-11-13T09:01:00.000Z"));
  const withdrawal = await statements.signStatement(
    f.options.key,
    "awp-single-use-withdrawal+jws",
    {
      type: "SingleUseWithdrawal",
      id: "urn:withdrawal",
      issuer: "urn:register",
      item: "urn:item",
      at: "2026-11-13T09:00:00.000Z",
    },
  );
  expect(await f.service.withdraw(withdrawal)).toMatchObject({ ok: true });
  expect(await f.service.request(await f.request(1))).toMatchObject({ reason: "status-withdrawn" });
  const redeemed = await fixture();
  await redeemed.service.request(await redeemed.request(1));
  expect(await redeemed.service.withdraw(withdrawal)).toMatchObject({ reason: "status-withdrawn" });
  expect(redeemed.options.store.load().domain["single-use:urn:item"]).toMatchObject({
    status: "redeemed",
    redeemedBy: "urn:party:1",
  });
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing test fixture");
  return value;
}
