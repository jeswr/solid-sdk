// AUTHORED-BY Claude Opus 5.5 (Brief 60-80g)
/**
 * CORE-K-3 / TF-2 / TF-7: a block in the principal's own list prevails over every other answer.
 * The block is read before the trust store's source rules, the root, any register (local or
 * admitted from signed answers), a retained registration and a presented federation chain, in
 * own-list-only and register mode, for sources and for recipients. The recorded path holds only
 * the own-list step, so no register is consulted for a blocked party.
 */
import { describe, expect, it } from "vitest";
import type { AnyMessage } from "../src/core/types.js";
import { scenarioAcceptsRecipient } from "../src/engine/compare.js";
import type { Scenario } from "../src/engine/schema.js";
import { GateMemory } from "../src/gates/common.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_PUBLIC } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import { mandateOf } from "../src/scenarios/common.js";
import { presentFederation } from "../src/standins/federation.js";
import { PresentedFederationResolver } from "../src/suites/trust-federation.js";
import { ReputationResolver } from "../src/suites/trust-reputation.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import type { TraceEvent } from "../src/trace/types.js";
import {
  type OwnListEntry,
  type RegisterEntry,
  type Resolution,
  TrustResolver,
  type TrustResolverOptions,
  type TrustRoot,
} from "../src/trust/resolver.js";

const at = "2026-11-13T09:00:00.000Z";
const lender = "urn:fictional:lender";
const op = "urn:fictional:op:mortgage";
const claimType = "mortgage.product";

const registerEntry: RegisterEntry = {
  party: lender,
  authorizedFor: [op],
  claimTypes: [claimType],
  status: "authorized",
  id: "urn:fictional:register:entry",
};

const root: TrustRoot = {
  id: "urn:fictional:root",
  name: "Fictional root",
  delegates: [
    {
      id: "urn:fictional:register",
      name: "Fictional lender register",
      answersFor: "lenders",
      answerTtlMs: 60_000,
      entries: [registerEntry],
    },
  ],
};

const block: OwnListEntry = { party: lender, tasks: [op], block: true, note: "Blocked by Sam." };

/** A trust store whose own source rule accepts the lender for the claim type. */
const accepting = () =>
  TrustStore.load({
    version: 1,
    owner: "urn:fictional:sam",
    keys: [],
    sourceAuthority: [
      {
        id: "urn:fictional:rule:lender",
        version: "1",
        source: lender,
        claimTypes: [claimType],
        subjects: "any",
      },
    ],
  });

const sourceInput = { evaluator: "urn:fictional:sam-agent", source: lender, claimType, at };
const recipientInput = { party: lender, task: op, taskLabel: "this mortgage", at };

function options(over: Partial<TrustResolverOptions> = {}): TrustResolverOptions {
  return {
    principal: "Sam",
    trust: TrustStore.empty("urn:fictional:sam"),
    name: () => "A fictional lender",
    root,
    traceLinked: true,
    ...over,
  };
}

function expectBlocked(resolution: Resolution) {
  expect(resolution.outcome).toBe("blocked");
  expect(resolution.path).toEqual([
    { at: "Sam's own list", kind: "own-list", says: "A fictional lender is blocked." },
  ]);
  expect(resolution.path.some((step) => step.kind !== "own-list")).toBe(false);
  expect(resolution.rule).toBeUndefined();
  expect(resolution.expires).toBeUndefined();
  expect(resolution.checkedAt).toBe(at);
}

describe("an own-list block of a source", () => {
  it("is accepted through the register without the block (control)", async () => {
    const resolver = new TrustResolver(options({ ownList: [] }));
    expect(resolver.resolveSource(sourceInput)).toMatchObject({
      outcome: "accepted",
      path: [{ kind: "own-list" }, { kind: "root" }, { kind: "register" }],
    });
    const own = new TrustResolver(options({ trust: await accepting(), ownList: [] }));
    expect(own.resolveSource(sourceInput).outcome).toBe("accepted");
  });

  it("is refused in own-list-only mode", async () => {
    for (const trust of [TrustStore.empty("urn:fictional:sam"), await accepting()]) {
      const resolver = new TrustResolver(options({ trust, ownList: [block], ownListOnly: true }));
      expectBlocked(resolver.resolveSource(sourceInput));
    }
  });

  it("is refused in register mode when a register lists the source as authorized", () => {
    const resolver = new TrustResolver(options({ ownList: [block] }));
    const resolution = resolver.resolveSource(sourceInput);
    expectBlocked(resolution);
    expect(resolver.traceBasis(resolution)).toEqual({ entry: block, owner: "urn:fictional:sam" });
  });

  it("is refused in register mode when the trust store's own source rule accepts it", async () => {
    const resolver = new TrustResolver(options({ trust: await accepting(), ownList: [block] }));
    expectBlocked(resolver.resolveSource(sourceInput));
  });

  it("is refused without a root and with any claim type or subject", async () => {
    const resolver = new TrustResolver(
      options({ trust: await accepting(), ownList: [block], root: undefined }),
    );
    expectBlocked(resolver.resolveSource(sourceInput));
    expectBlocked(
      resolver.resolveSource({ ...sourceInput, claimType: "x.other", subject: "urn:fictional:s" }),
    );
  });

  it("is refused even when the block is scoped to another task or listed after an acceptance", () => {
    for (const ownList of [
      [{ ...block, tasks: ["urn:fictional:op:other"] }],
      [{ party: lender, tasks: [op] }, block],
    ]) {
      expectBlocked(new TrustResolver(options({ ownList })).resolveSource(sourceInput));
    }
  });

  it("is refused when the register answer comes from an admitted signed answer", () => {
    const resolver = new TrustResolver(
      options({ ownList: [block], answeredRegisters: ["urn:fictional:register"] }),
    );
    resolver.bindAnswers(() => [
      { register: "urn:fictional:register", entry: registerEntry, signedAt: at },
    ]);
    expectBlocked(resolver.resolveSource(sourceInput));
    const control = new TrustResolver(
      options({ ownList: [], answeredRegisters: ["urn:fictional:register"] }),
    );
    control.bindAnswers(() => [
      { register: "urn:fictional:register", entry: registerEntry, signedAt: at },
    ]);
    expect(control.resolveSource(sourceInput).outcome).toBe("accepted");
  });

  it("does not block another party", () => {
    const resolver = new TrustResolver(
      options({ ownList: [{ ...block, party: "urn:fictional:other" }] }),
    );
    expect(resolver.resolveSource(sourceInput).outcome).toBe("accepted");
  });
});

describe("an own-list block of a recipient", () => {
  it("is refused in own-list-only and register mode, with a register that lists the party", () => {
    for (const ownListOnly of [true, false]) {
      const resolver = new TrustResolver(options({ ownList: [block], ownListOnly }));
      expectBlocked(resolver.resolveRecipient(recipientInput));
      expectBlocked(resolver.resolveRecipient({ ...recipientInput, incoming: true }));
    }
    expect(
      new TrustResolver(options({ ownList: [] })).resolveRecipient(recipientInput).outcome,
    ).toBe("accepted");
  });

  it("is refused for a registered role, also against a retained registration", () => {
    const resolver = new TrustResolver(
      options({
        ownList: [block],
        ownListOnly: true,
        pinnedRegistrations: [
          {
            ...registerEntry,
            expiresAt: "2026-11-14T09:00:00.000Z",
          },
        ],
      }),
    );
    expectBlocked(resolver.resolveRecipient({ ...recipientInput, registeredRole: true }));
    expectBlocked(
      new TrustResolver(options({ ownList: [block] })).resolveRecipient({
        ...recipientInput,
        registeredRole: true,
      }),
    );
  });

  it("is refused when the block is listed after an entry that accepts the party", () => {
    for (const ownListOnly of [true, false]) {
      const resolver = new TrustResolver(
        options({ ownList: [{ party: lender, tasks: [op] }, block], ownListOnly }),
      );
      const resolution = resolver.resolveRecipient(recipientInput);
      expectBlocked(resolution);
      expect(resolver.traceBasis(resolution)?.entry).toBe(block);
    }
  });
});

describe("an own-list block against a presented federation chain", () => {
  it("prevails over a verified chain for the source and the recipient", async () => {
    const anchorKey = await testKey("federation/block/root");
    const superiorKey = await testKey("federation/block/superior");
    const lenderKey = await testKey("federation/block/lender");
    const actorKey = await testKey("federation/block/actor");
    const subject = "https://lender.example/";
    const input = {
      anchor: { id: "https://federation.example/authority", key: anchorKey },
      superior: { id: "https://federation.example/superior", key: superiorKey },
      subject: { id: subject, key: lenderKey, actorKey: actorKey },
      purpose: "urn:purpose:residential",
      claimTypes: [claimType],
      at,
    };
    const policy = {
      anchor: input.anchor.id,
      keys: [anchorKey],
      subject,
      purpose: input.purpose,
      claimTypes: input.claimTypes,
      expectedSubjectKey: lenderKey.kid,
    };
    const evidence = await presentFederation(input);
    const make = (ownList: readonly OwnListEntry[]) =>
      new PresentedFederationResolver(options({ ownList, root: undefined }), policy);

    const control = make([]);
    expect((await control.present(evidence, at)).ok).toBe(true);
    const federated = { ...sourceInput, source: subject, purpose: input.purpose };
    expect(control.resolveSource(federated).outcome).toBe("accepted");
    expect(control.resolveRecipient({ ...recipientInput, party: subject }).outcome).toBe(
      "accepted",
    );

    const blockedEntry = { ...block, party: subject };
    const resolver = make([blockedEntry]);
    expect((await resolver.present(evidence, at)).ok).toBe(true);
    const source = resolver.resolveSource({ ...sourceInput, source: subject });
    expectBlocked(source);
    expect(source.path.some((step) => step.kind === "federation")).toBe(false);
    expect(resolver.traceBasis(source)?.entry).toBe(blockedEntry);
    expectBlocked(resolver.resolveRecipient({ ...recipientInput, party: subject }));
    expectBlocked(resolver.resolveRecipient({ ...recipientInput, party: subject, incoming: true }));
  });
});

describe("an own-list block with the reputation suite", () => {
  it("stays blocked and unchanged: a score cannot lift a block or add a step", () => {
    const resolver = new ReputationResolver(
      options({ ownList: [block] }),
      {
        service: "urn:fictional:rating",
        minimum: 0.5,
        targets: [{ party: lender, actor: "urn:fictional:lender-agent", kid: "kid" }],
      },
      TrustStore.empty("urn:fictional:sam"),
      "urn:fictional:sam-agent",
    );
    for (const resolution of [
      resolver.resolveSource(sourceInput),
      resolver.resolveRecipient(recipientInput),
    ]) {
      expectBlocked(resolution);
      expect(resolver.traceBasis(resolution)).toEqual({
        entry: block,
        owner: "urn:fictional:sam",
      });
    }
  });
});

describe("a block with an expiry (TF-2)", () => {
  const expiresAt = "2026-11-13T09:00:00.000Z";
  const before = "2026-11-13T08:59:59.999Z";
  const after = "2026-11-13T09:00:00.001Z";
  const expiring: OwnListEntry = { ...block, expiresAt };
  const source = (ownList: readonly OwnListEntry[], at: string) =>
    new TrustResolver(options({ ownList })).resolveSource({ ...sourceInput, at });
  const recipient = (ownList: readonly OwnListEntry[], at: string) =>
    new TrustResolver(options({ ownList })).resolveRecipient({ ...recipientInput, at });

  it("blocks until just before its expiry and lapses at and after it", () => {
    for (const ask of [source, recipient]) {
      expect(ask([expiring], before).outcome).toBe("blocked");
      expect(ask([expiring], expiresAt).outcome).toBe("accepted");
      expect(ask([expiring], after).outcome).toBe("accepted");
    }
  });

  it("still blocks when an expired block is followed by a live one", () => {
    for (const ask of [source, recipient])
      for (const at of [expiresAt, after]) {
        const resolution = ask([expiring, block], at);
        expect(resolution.outcome).toBe("blocked");
      }
    const resolver = new TrustResolver(options({ ownList: [expiring, block] }));
    const resolution = resolver.resolveRecipient({ ...recipientInput, at: after });
    expect(resolver.traceBasis(resolution)?.entry).toBe(block);
  });

  it("keeps the block when the time or the expiry does not parse (fail closed)", () => {
    expect(recipient([expiring], "not-a-time").outcome).toBe("blocked");
    expect(recipient([{ ...block, expiresAt: "never" }], after).outcome).toBe("blocked");
  });

  it("never turns a lapsed block entry into an own-list acceptance", () => {
    const resolver = new TrustResolver(
      options({ ownList: [{ ...expiring, tasks: [op] }], ownListOnly: true }),
    );
    expect(resolver.resolveRecipient({ ...recipientInput, at: after }).outcome).not.toBe(
      "accepted",
    );
    expect(
      scenarioAcceptsRecipient(
        { trust: { ownLists: { a: [{ ...expiring, tasks: [op] }] } } } as unknown as Scenario,
        "a",
        lender,
        op,
        after,
        {} as unknown as TraceEvent,
        after,
      ),
    ).toBe(false);
  });

  it("is read the same way by the comparison oracle", () => {
    const check = { rule: { id: registerEntry.id } } as unknown as TraceEvent;
    // The oracle reads the block at the gate's decision time (here the same instant).
    const oracle = (ownList: readonly OwnListEntry[], at: unknown) =>
      scenarioAcceptsRecipient(
        { trust: { ownLists: { a: ownList }, root } } as unknown as Scenario,
        "a",
        lender,
        op,
        at,
        check,
        at,
      );
    expect(oracle([expiring], before)).toBe(false);
    expect(oracle([expiring], expiresAt)).toBe(true);
    expect(oracle([expiring], after)).toBe(true);
    expect(oracle([expiring, block], after)).toBe(false);
    expect(oracle([expiring], undefined)).toBe(false);
    expect(oracle([{ ...block, expiresAt: "never" }], after)).toBe(false);
  });
});

describe("an own-list block in the outbound gate when no task is known", () => {
  const conversation = "urn:fictional:conversation";
  function release(ownList: readonly OwnListEntry[]) {
    const recorder = new TraceRecorder();
    const gate = new OutboundGate({
      identity: { actor: "urn:fictional:sam-agent", party: "urn:fictional:sam" },
      now: () => at,
      mandate: () =>
        mandateOf(
          "public",
          [],
        )({
          owner: "urn:fictional:sam",
          actor: "urn:fictional:sam-agent",
          validFrom: at,
          validUntil: "2027-01-01T00:00:00Z",
        }),
      gate: {
        sink: recorder.sink("sam"),
        vocabulary: { "input.query": { type: "code" as const, values: ["catalogue"] } },
        identifiers: [op, conversation, "urn:fictional:message"],
        resolver: new TrustResolver(options({ ownList, root: undefined })),
      },
      memory: new GateMemory(),
      isReplyTo: () => false,
      offerTerms: () => undefined,
    });
    const message = {
      profile: PILOT_PROFILE,
      configuration: CONFIG_PUBLIC,
      id: "urn:fictional:message",
      conversation,
      kind: "invoke",
      from: {},
      to: { actor: "urn:fictional:lender-agent", party: lender },
      createdAt: at,
      expiresAt: "2026-11-13T10:00:00Z",
      body: {
        operation: { id: op, version: "0.1" },
        basis: { kind: "public" },
        input: { query: "catalogue" },
      },
    } as AnyMessage;
    // No `operation`: the recipient check has no task to ask the resolver about.
    const result = gate.checkMessage(message, {});
    return { result, checks: recorder.events().filter((e) => e.check === "recipient") };
  }

  it("passes an unblocked recipient on its introduced key (control)", () => {
    const { result, checks } = release([]);
    expect(result.outcome).toBe("go");
    expect(checks.map((e) => e.verdict)).toEqual(["pass"]);
  });

  it("stops a blocked recipient and records the block with its own-list path", () => {
    for (const ownList of [[block], [{ party: lender, tasks: [op] }, block]]) {
      const { result, checks } = release(ownList);
      expect(result).toMatchObject({ outcome: "stop", reason: "not-authorised" });
      expect(checks).toHaveLength(1);
      expect(checks[0]).toMatchObject({
        verdict: "fail",
        reason: "not-authorised",
        caption: expect.stringMatching(/: Blocked\.$/),
        resolution: {
          answer: "Blocked.",
          path: [
            { at: "Sam's own list", kind: "own-list", says: "A fictional lender is blocked." },
          ],
        },
      });
    }
  });
});

describe("the comparison oracle honours an own-list block", () => {
  const agent = "sams-agent";
  const scenarioWith = (ownList: readonly OwnListEntry[]) =>
    ({ trust: { ownLists: { [agent]: ownList }, root } }) as unknown as Scenario;
  const registerCheck = { rule: { id: registerEntry.id } } as unknown as TraceEvent;
  const noRule = {} as unknown as TraceEvent;
  const accepts = (ownList: readonly OwnListEntry[], check: TraceEvent) =>
    scenarioAcceptsRecipient(scenarioWith(ownList), agent, lender, op, at, check);

  it("accepts through the own list or the register without a block (control)", () => {
    expect(accepts([{ party: lender, tasks: [op] }], noRule)).toBe(true);
    expect(accepts([], registerCheck)).toBe(true);
    expect(accepts([{ party: lender, tasks: ["urn:fictional:op:other"] }], registerCheck)).toBe(
      true,
    );
  });

  it("refuses a blocked recipient whatever entry comes first", () => {
    expect(accepts([block], noRule)).toBe(false);
    expect(accepts([block], registerCheck)).toBe(false);
    expect(accepts([{ party: lender, tasks: [op] }, block], noRule)).toBe(false);
    expect(accepts([{ party: lender, tasks: [op] }, block], registerCheck)).toBe(false);
    expect(
      accepts(
        [
          { party: lender, tasks: ["urn:fictional:op:other"] },
          { ...block, tasks: [] },
        ],
        registerCheck,
      ),
    ).toBe(false);
  });
});
