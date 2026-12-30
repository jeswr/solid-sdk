// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol
/**
 * The four assertions of "The record policy of this profile" (AC-4a), read from the ledgers of
 * the recorded `record-policy` scenario: two agents publish the policy, one deletes an item
 * under a duty, an agreement and then a claim hold the record past its stated period, and the
 * oldest segments go once neither does.
 */

import { parseRdf } from "@jeswr/fetch-rdf";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
import { DataFactory, Store } from "n3";
import ShaclValidator from "rdf-validate-shacl";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import {
  entryConversations,
  openFiledRanges,
  publishedRecordPolicy,
  recordPeriods,
} from "../src/mechanisms/record-policy.js";
import {
  REQUIRED_TYPED_RECORDS,
  recordEntryDataset,
  recordEntryFrom,
  recordGraphIri,
} from "../src/model/store/record.js";
import { AWP } from "../src/profile/vocabulary.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime/agent.js";
import type { EffectAdapter } from "../src/runtime/operations.js";
import {
  type EvidenceLedger,
  keptPoint,
  type LedgerEntry,
  type LedgerHead,
  MemoryLedger,
  verifyLedger,
  verifyLedgerRange,
} from "../src/store/ledger.js";
import type { StateStore } from "../src/store/state.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { required } from "./helpers/runtime-controls.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const DAY = 86_400_000;

interface Removal {
  readonly at: string;
  readonly before: readonly LedgerEntry[];
  readonly removed?: LedgerHead;
}
interface Kept {
  readonly ledger: MemoryLedger;
  /** Each entry as it was written, by its hash. */
  readonly written: Map<string, string>;
  readonly requests: Removal[];
}

type Scenario = ReturnType<typeof loadCase>["scenario"];
interface Agent {
  readonly runtime: AgentRuntime;
  readonly ledger: EvidenceLedger;
  readonly store: StateStore;
  /** Open the agent again over the same record and state. */
  reopen(options: Partial<AgentRuntimeOptions>): Promise<AgentRuntime>;
  /** Move this agent's own clock on from the scenario's. */
  advance(days: number): void;
}
interface Observing {
  readonly id?: string;
  /** Change how the host's adapter for the forum behaves. */
  readonly forum?: (adapter: EffectAdapter, agent: () => Agent) => Partial<EffectAdapter>;
}

/** Run a case and keep what each ledger under a policy was given and asked. */
async function observe(
  change: (scenario: Scenario) => void,
  { id = "record-policy", forum }: Observing = {},
) {
  const { append, prepareRemoval } = MemoryLedger.prototype;
  const seen = new Map<MemoryLedger, Kept>();
  const keptFor = (ledger: MemoryLedger) => {
    const known: Kept = seen.get(ledger) ?? { ledger, written: new Map(), requests: [] };
    seen.set(ledger, known);
    return known;
  };
  MemoryLedger.prototype.append = function (this: MemoryLedger, ...entry) {
    const written = append.apply(this, entry);
    keptFor(this).written.set(written.hash, JSON.stringify(written));
    return written;
  };
  MemoryLedger.prototype.prepareRemoval = function (this: MemoryLedger, ...request) {
    const before = structuredClone(this.entries());
    const removal = prepareRemoval.apply(this, request);
    keptFor(this).requests.push({
      at: request[0],
      before,
      ...(removal ? { removed: removal.through } : {}),
    });
    return removal;
  };
  const runtimes: Agent[] = [];
  const create = AgentRuntime.create.bind(AgentRuntime);
  const created = vi.spyOn(AgentRuntime, "create").mockImplementation(async (options, ...rest) => {
    let days = 0;
    let agent: Agent | undefined;
    const now = options.now ?? (() => new Date());
    const effects = options.effects?.map((adapter) =>
      forum && adapter.id === "urn:scenario:forum"
        ? { ...adapter, ...forum(adapter, () => required(agent)) }
        : adapter,
    );
    const given = {
      ...options,
      ...(effects ? { effects } : {}),
      now: () => new Date(now().getTime() + days * DAY),
    };
    const runtime = await create(given, ...rest);
    agent = {
      runtime,
      ledger: options.ledger,
      store: options.store,
      reopen: (more) => create({ ...given, ...more }, ...rest),
      advance: (more) => {
        days += more;
      },
    };
    runtimes.push(agent);
    return runtime;
  });
  try {
    const loaded = loadCase(root, id);
    change(loaded.scenario);
    await runScenario(loaded.profile, loaded.scenario, { compare: false });
    const ledgers = [...seen.values()];
    return { ledgers, agents: ledgers.filter(({ requests }) => requests.length), runtimes };
  } finally {
    created.mockRestore();
    Object.assign(MemoryLedger.prototype, { append, prepareRemoval });
  }
}

const recordsOf = (entries: readonly LedgerEntry[], type: string) =>
  entries.filter(({ record }) => record.type === type);
const original = ({ written }: Kept) =>
  [...written.values()].map((text): LedgerEntry => JSON.parse(text));

function checkPayloads(ledgers: Kept[]) {
  const { types } = JSON.parse(
    readFileSync(new URL("fixtures/record-untyped-baseline.json", import.meta.url), "utf8"),
  );
  const failures = new Set<string>();
  const seen = new Set<string>();
  for (const entry of ledgers.flatMap(original)) {
    const { type } = entry.record;
    const dataset = recordEntryDataset(entry);
    const graph = recordGraphIri(entry.hash);
    const payload = required(dataset.getObjects(graph, `${AWP}record`, graph)[0]);
    const actual = dataset.getObjects(
      payload,
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      graph,
    )[0]?.value;
    const expected =
      REQUIRED_TYPED_RECORDS.get(type) ??
      (types.includes(type) ? `${AWP}UntypedRecord` : undefined);
    if (!actual || actual !== expected)
      failures.add(`${type}: ${Object.keys(entry.record).join(" ")}`);
    expect(JSON.stringify(recordEntryFrom(dataset, graph).record)).toBe(
      JSON.stringify(entry.record),
    );
    seen.add(type);
  }
  expect([...failures]).toEqual([]);
  return seen;
}

it("keeps the signed status answers and their gate records typed", async () => {
  const { ledgers } = await observe(() => {}, { id: "mortgage-status-answer" });
  expect(checkPayloads(ledgers).has("mandate-status-answer")).toBe(true);
});

describe("the record policy, in the recorded scenario", () => {
  let ledgers: Kept[];
  let agents: Kept[];
  let bank: Kept;
  beforeAll(async () => {
    ({ agents, ledgers } = await observe(() => {}));
    bank = required(
      agents.find((agent) => recordsOf(original(agent), "items-deleted").length === 1),
    );
  }, 60_000);
  afterAll(() => {
    ledgers = [];
    agents = [];
  });

  it("keeps policy records typed even when the ledger has since removed them", () => {
    const seen = checkPayloads(ledgers);
    for (const type of ["gate-check", "gate-decision", "items-deleted"])
      expect(seen.has(type)).toBe(true);
  });

  it("states a period no shorter than the least one in each signed description", () => {
    const periods = agents.map((agent) => {
      const [activation] = original(agent);
      const { description } = decodeCompactPayload(String(activation?.record.jws));
      const policy = required(publishedRecordPolicy(description));
      return [policy.period, policy.timeForClaims];
    });
    expect(periods).toEqual([
      ["P30D", { given: false }],
      ["P30D", { given: true, duration: "P30D" }],
    ]);
  });

  it("leaves the entries for a deleted item byte for byte as they were", () => {
    const deletion = required(recordsOf(original(bank), "items-deleted")[0]);
    const item = "urn:scenario:record-policy:contact";
    expect(deletion.record.items).toContain(item);
    // The first request to remove comes a month after the deletion.
    const { before } = required(bank.requests[0]);
    const earlier = before.filter(({ seq }) => seq < deletion.seq);
    const [received] = recordsOf(earlier, "item-received").map(({ record }) => record);
    expect(received).toMatchObject({ item });
    // The decision that admitted the message carrying the item.
    const decisions = recordsOf(earlier, "gate-decision").filter(
      ({ record }) => record.messageId === received?.message,
    );
    expect(decisions.map(({ record }) => record.outcome)).toEqual(["admit"]);
    for (const entry of earlier) expect(JSON.stringify(entry)).toBe(bank.written.get(entry.hash));
    expect(earlier[0]?.seq).toBe(1);
    expect(deletion.seq).toBeGreaterThan(earlier.length);
    expect(verifyLedger(before)).toMatchObject({ ok: true });
    // The value itself is in no entry, before or after.
    expect(JSON.stringify(before)).not.toContain("contact-address");
  });

  it("keeps an entry held by the agreement or the claim after the stated period", () => {
    for (const { requests, written } of agents) {
      const [agreement, claim, last] = requests;
      for (const { at, before, removed } of [required(agreement), required(claim)]) {
        const [first] = before;
        expect(Date.parse(at) - Date.parse(String(first?.at))).toBeGreaterThan(30 * DAY);
        expect(removed).toBeUndefined();
      }
      const inEffect = required(agreement).before;
      expect(recordsOf(inEffect, "agreement")).toHaveLength(1);
      expect(recordsOf(inEffect, "agreement-ended")).toHaveLength(0);
      const claimed = required(claim).before;
      const [ended] = recordsOf(claimed, "agreement-ended");
      expect(Date.parse(required(claim).at) - Date.parse(String(ended?.at))).toBeGreaterThan(
        30 * DAY,
      );
      expect(recordsOf(claimed, "record-range-filed")).toHaveLength(1);
      expect(recordsOf(claimed, "forum-claim-closed")).toHaveLength(0);
      expect(recordsOf(required(last).before, "forum-claim-closed")).toHaveLength(1);
      for (const entry of required(last).before)
        expect(JSON.stringify(entry)).toBe(written.get(entry.hash));
    }
  });

  it("verifies the rest from the kept point with the kept statement", () => {
    for (const agent of agents) {
      const entries = agent.ledger.entries();
      const all = original(agent);
      const removed = required(agent.requests.at(-1)?.removed);
      const kept = required(keptPoint(entries));
      expect(kept.point).toEqual(removed);
      expect(entries).toEqual(all.slice(removed.seq));
      expect(kept.activation).toEqual(all[0]);
      expect(kept.statement).toBe(all[removed.seq - 1]?.statement);

      expect(verifyLedger(entries)).toMatchObject({ ok: true });
      const { seq, hash } = required(entries.at(-1));
      const terminal = { seq, hash };
      const range = (point: LedgerHead, statement?: string) =>
        verifyLedgerRange(entries, point, terminal, undefined, statement).ok;
      expect(range(kept.point, kept.statement)).toBe(true);
      expect(range(kept.point, `sha-256:${"0".repeat(64)}`)).toBe(false);
      expect(range({ ...kept.point, hash: String(all[0]?.hash) }, kept.statement)).toBe(false);
    }
  });

  it("has an RDF form of each new record that its shape accepts and that reads back", async () => {
    const shapes = await parseRdf(
      readFileSync(`${root}/vocab/answerable-stores.shacl.ttl`, "utf8"),
      "text/turtle",
    );
    const validator = new ShaclValidator(shapes);
    const kinds = new Set([
      "record-range-filed",
      "forum-claim-closed",
      "agreement-ended",
      "ledger-checkpoint",
    ]);
    const entries = agents.flatMap(original).filter(({ record }) => kinds.delete(record.type));
    expect(kinds.size).toBe(0);
    for (const entry of entries) {
      const dataset = recordEntryDataset(entry);
      expect(recordEntryFrom(dataset, recordGraphIri(entry.hash))).toEqual(entry);
      const plain = new Store(
        [...dataset].map(({ subject, predicate, object }) =>
          DataFactory.quad(subject, predicate, object),
        ),
      );
      const report = await validator.validate(plain);
      expect(
        report.results.map(({ path, message }) => [path?.value, message.map(String)]),
        entry.record.type,
      ).toEqual([]);
      if (entry.record.type !== "record-range-filed") continue;
      const through = DataFactory.namedNode("https://answerableagents.org/ns#rangeThrough");
      plain.removeQuads(plain.getQuads(null, through, null, null));
      expect((await validator.validate(plain)).conforms).toBe(false);
    }
  });

  it("is what the committed trace shows", () => {
    const read = (path: string) => JSON.parse(readFileSync(`${root}/traces/${path}`, "utf8"));
    const trace: { events: { agent: string; caption: string; linked?: string[] }[] } = read(
      "record-policy--baseline.json",
    );
    const captions = (agent: string) =>
      trace.events.filter((event) => event.agent === agent).map(({ caption }) => caption);
    for (const agent of ["sam-agent", "bank-agent"]) {
      const shown = captions(agent);
      expect(shown.filter((text) => text.includes("publishes the record policy"))).toHaveLength(1);
      expect(shown.filter((text) => text.startsWith("No segment of the record"))).toHaveLength(2);
      expect(shown.filter((text) => text.includes("reached the end of their period"))).toHaveLength(
        1,
      );
    }
    const table = JSON.stringify(read("linked/record-policy--baseline.json"));
    const statements = new Set(table.match(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g));
    const policies = [...statements].flatMap(
      (jws) => publishedRecordPolicy(decodeCompactPayload(jws).description) ?? [],
    );
    expect(policies).toHaveLength(2);
  });
});

describe("a claim whose decision leaves fault unsettled", () => {
  it("is closed by that decision, because a forum decides a claim once", async () => {
    const { agents, ledgers } = await observe((scenario) => {
      // The two records agree, so this allegation can't be settled from them.
      const claim = required(scenario.script.find(({ id }) => id === "file-claim"));
      Object.assign(claim, { allegation: "records-differ" });
    });
    const decided = ledgers.flatMap((ledger) => recordsOf(original(ledger), "forum-decision"));
    expect(decided.map(({ record }) => record.settled)).toEqual([false]);
    const sam = required(agents[0]);
    const written = original(sam);
    const filed = required(recordsOf(written, "record-range-filed")[0]).record;
    expect(recordsOf(written, "forum-claim-closed").map(({ record }) => record)).toEqual([
      expect.objectContaining({ case: filed.case, forum: filed.forum }),
    ]);
    expect(openFiledRanges(written)).toEqual([]);
    // The hold ends as it does after a decision that settles it, and the oldest segments go.
    expect(sam.requests.filter(({ removed }) => removed)).toHaveLength(1);
  }, 60_000);
});

describe("a claim filed before the agent stated a policy", () => {
  const filedUnder01 = async () => {
    const { runtimes } = await observe((scenario) => {
      for (const party of scenario.parties)
        Reflect.deleteProperty(party as unknown as Record<string, unknown>, "recordPolicy");
      scenario.stopAfter = "approve-claim";
    });
    return required(runtimes[0]);
  };
  const recordPolicy = { period: "P30D" };

  it("holds its range from the first statement of the policy, and is entered once", async () => {
    const sam = await filedUnder01();
    const { ledger, advance } = sam;
    expect(recordsOf(ledger.entries(), "record-range-filed")).toEqual([]);
    const { forum, request } = required(
      recordsOf(ledger.entries(), "authorisation-decision").flatMap(({ record }) => {
        const { recipient, parameters } = record.action as {
          recipient: string;
          parameters: { request?: string };
        };
        return parameters.request ? [{ forum: recipient, request: parameters.request }] : [];
      })[0],
    );
    const earlierClaims = [{ forum, request }];
    await expect(sam.reopen({ recordPolicy })).rejects.toThrow("earlierClaims");
    await sam.reopen({ recordPolicy, earlierClaims });
    const [range, ...others] = openFiledRanges(ledger.entries());
    expect(others).toEqual([]);
    const filed = required(recordsOf(ledger.entries(), "record-range-filed")[0]).record;
    expect(filed).toMatchObject({ forum, case: decodeCompactPayload(request).id });
    const entry = required(recordsOf(ledger.entries(), "record-range-filed")[0]);
    expect(recordEntryFrom(recordEntryDataset(entry), recordGraphIri(entry.hash))).toEqual(entry);
    const segment = ledger
      .entries()
      .filter(({ seq }) => seq > required(range).from && seq <= required(range).through)
      .filter(({ record }) => record.conversation === filed.conversation);
    expect(segment.length).toBeGreaterThan(0);
    advance(400);
    const later = await sam.reopen({ recordPolicy: { period: "P31D" }, earlierClaims });
    await later.removeExpiredRecord();
    expect(recordsOf(ledger.entries(), "record-range-filed")).toHaveLength(1);
    for (const entry of segment) expect(ledger.entries()).toContainEqual(entry);
    // The forum's word, or the operator's, ends it as it ends any other.
    await later.recordClaimClosed(required(range).forum, required(range).case, "It was refused.");
    await later.removeExpiredRecord();
    expect(openFiledRanges(ledger.entries())).toEqual([]);
  }, 60_000);
});

describe("an entry about a conversation", () => {
  // Some name it by the digest of a message, an action or content that another entry places.
  const Placed = new Set([
    "approval",
    "approval-refused",
    "duty-created",
    "item-received",
    "reading",
  ]);
  it.each([
    "pay-an-invoice",
    "fee-dispute",
    "erasure-request",
    "mortgage-main",
    "record-policy",
    "contract-wording",
    "mortgage-stopped",
  ])("names it, in every record of %s", async (id) => {
    const { runtimes } = await observe(
      (scenario) => {
        for (const party of scenario.parties)
          if (party.runs === "agent")
            Object.assign(party, { recordPolicy: { period: "P30D", segmentEntries: 6 } });
        scenario.branches = [];
      },
      { id },
    );
    expect(runtimes.length).toBeGreaterThan(0);
    for (const { ledger } of runtimes) {
      const entries = ledger.entries();
      const unnamed = recordPeriods(entries, undefined).flatMap((period, at) =>
        period.unnamed ? [entries[at]?.record] : [],
      );
      expect(unnamed).toEqual([]);
      const conversations = entryConversations(entries);
      const unplaced = entries.flatMap(({ record }, at) =>
        !conversations[at]?.length &&
        (Placed.has(record.type) || record.gate === "outbound-gate" || record.outcome === "refuse")
          ? [record]
          : [],
      );
      expect(unplaced).toEqual([]);
    }
  }, 120_000);
});

describe("a filing that no claim stands behind", () => {
  const until = (last: string) => (scenario: Scenario) => {
    scenario.stopAfter = last;
  };
  const filings = (entries: readonly LedgerEntry[]) => ({
    filed: recordsOf(entries, "record-range-filed").length,
    released: recordsOf(entries, "record-range-released").length,
  });
  const sams = (agents: readonly Agent[]) => required(agents[0]);

  it("is let go when the host's adapter shows that nothing was filed", async () => {
    const { runtimes } = await observe(until("approve-claim"), {
      forum: () => ({
        execute: async () => ({ conclusion: "not-executed", reason: "the forum was not reached" }),
      }),
    });
    const { ledger, runtime } = sams(runtimes);
    expect(filings(ledger.entries())).toEqual({ filed: 1, released: 1 });
    const [filed, released] = ["record-range-filed", "record-range-released"].map((type) =>
      required(recordsOf(ledger.entries(), type)[0]),
    );
    expect(released?.record).toMatchObject({
      case: filed?.record.case,
      forum: filed?.record.forum,
      activity: filed?.record.activity,
    });
    // The agent's own outcome entry comes first, and is what the release rests on.
    const outcome = required(ledger.entries().find(({ seq }) => seq === (released?.seq ?? 0) - 1));
    expect(outcome.record).toMatchObject({
      type: "outcome",
      activity: filed?.record.activity,
      conclusion: "not-executed",
    });
    const periods = recordPeriods(ledger.entries(), undefined);
    expect(periods.some(({ heldBy }) => heldBy === "open-claim")).toBe(false);
    await runtime.removeExpiredRecord();
    const dataset = await recordEntryDataset(required(released));
    expect(recordEntryFrom(dataset, recordGraphIri(required(released).hash))).toEqual(released);
  }, 60_000);

  it("is let go when the forum took no claim under that case, and the first claim is not", async () => {
    const { ledgers, runtimes } = await observe((scenario) => {
      const at = scenario.script.findIndex(({ id }) => id === "approve-claim");
      const again = ["file-claim", "approve-claim"].map((id) => ({
        ...structuredClone(required(scenario.script.find((step) => step.id === id))),
        id: `${id}-again`,
      }));
      // The same case id for another claim.
      Object.assign(required(again[0]), { allegation: "records-differ" });
      scenario.script.splice(at + 1, 0, ...(again as Scenario["script"]));
      scenario.stopAfter = "approve-claim-again";
    });
    expect(
      ledgers.flatMap((ledger) => recordsOf(original(ledger), "forum-record-requested")),
    ).toHaveLength(1);
    const { ledger } = sams(runtimes);
    expect(filings(ledger.entries())).toEqual({ filed: 2, released: 1 });
    const [first, second] = recordsOf(ledger.entries(), "record-range-filed");
    expect(first?.record.case).toBe(second?.record.case);
    expect(recordsOf(ledger.entries(), "record-range-released")[0]?.record.activity).toBe(
      second?.record.activity,
    );
    expect(openFiledRanges(ledger.entries()).map(({ activity }) => activity)).toEqual([
      first?.record.activity,
    ]);
  }, 60_000);

  it.each([
    ["the outcome is uncertain", { conclusion: "uncertain", reason: "no answer" }],
    ["the forum refused it on its merits", { conclusion: "completed", observed: { ok: false } }],
  ] as const)(
    "still holds the range when %s",
    async (_when, outcome) => {
      const { runtimes } = await observe(until("approve-claim"), {
        forum: () => ({ execute: async () => outcome }),
      });
      const { ledger, runtime, advance } = sams(runtimes);
      // The peer's own word that nothing was done changes nothing.
      const [filed] = recordsOf(ledger.entries(), "record-range-filed");
      ledger.append(
        {
          type: "peer-outcome-report",
          activity: filed?.record.activity,
          conclusion: "not-executed",
        } as never,
        required(ledger.entries().at(-1)).at,
      );
      advance(400);
      await runtime.removeExpiredRecord();
      expect(filings(ledger.entries())).toEqual({ filed: 1, released: 0 });
      expect(
        recordPeriods(ledger.entries(), undefined).some(({ heldBy }) => heldBy === "open-claim"),
      ).toBe(true);
      expect(ledger.entries()[0]?.seq).toBe(1);
    },
    60_000,
  );

  it("is on the saved record before the forum is asked, and again before it is asked again", async () => {
    const asked: number[] = [];
    // A retry needs no fresh approval when the mandate allows the claim without one.
    const autonomous = (scenario: Scenario) => {
      const { autonomous: alone, withApproval } = required(scenario.mandates[0]);
      (alone as unknown[]).push(...withApproval.splice(0));
      scenario.stopAfter = "file-claim";
    };
    const { runtimes } = await observe(autonomous, {
      forum: (_adapter, agent) => ({
        execute: async () => {
          const { ledger, store } = agent();
          const filed = recordsOf(ledger.entries(), "record-range-filed");
          const saved = store.load().ledgerAuditHead?.seq ?? 0;
          asked.push(filed.filter(({ seq }) => seq <= saved).length);
          return { conclusion: "uncertain", reason: "no answer" };
        },
        reconcile: async () => ({ conclusion: "not-executed", reason: "no such claim" }),
      }),
    });
    const { ledger, runtime } = sams(runtimes);
    expect(asked).toEqual([1]);
    await runtime.recover();
    expect(asked).toEqual([1, 2]);
    expect(openFiledRanges(ledger.entries())).toHaveLength(2);
    // Once the attempts run out, the last word is that nothing was filed.
    await runtime.recover();
    await runtime.recover();
    expect(asked).toEqual([1, 2, 3]);
    expect(filings(ledger.entries())).toEqual({ filed: 3, released: 1 });
    expect(openFiledRanges(ledger.entries())).toEqual([]);
  }, 60_000);
});

describe("an agent that pays or is paid", () => {
  const keep = (scenario: Scenario) => {
    for (const party of scenario.parties)
      if (party.runs === "agent")
        Object.assign(party, { recordPolicy: { period: "P30D", segmentEntries: 6 } });
  };

  it("can remove its record once the host has said the agreements ended", async () => {
    const { runtimes } = await observe(
      (scenario) => {
        keep(scenario);
        scenario.branches = [];
      },
      { id: "pay-an-invoice" },
    );
    const paying = runtimes.filter(({ ledger }) =>
      ledger.entries().some(({ record }) => String(record.type).startsWith("payment-")),
    );
    expect(paying.length).toBeGreaterThanOrEqual(3);
    const referred: string[] = [];
    for (const { ledger, runtime, advance } of paying) {
      const named = ledger
        .entries()
        .filter(({ record }) => /^payment-(receipt|agreement)/.test(record.type));
      advance(400);
      await runtime.removeExpiredRecord();
      const holding = runtime.agreementsHoldingRecord();
      expect(holding.length).toBeGreaterThan(0);
      // Nothing about the payment goes while the agreement it names is in effect.
      for (const entry of named) expect(ledger.entries()).toContainEqual(entry);
      for (const { agreement, formed } of holding) {
        if (!formed) referred.push(agreement);
        await runtime.recordAgreementEnded(agreement, "The invoice was paid.");
      }
      expect(runtime.agreementsHoldingRecord()).toEqual([]);
      const count = ledger.entries().length;
      advance(30);
      expect((await runtime.removeExpiredRecord()).entries).toBeGreaterThan(count - 7);
      expect(verifyLedger(ledger.entries()).ok).toBe(true);
      const left = new Set(ledger.entries().map(({ hash }) => hash));
      // A later exchange about the same agreement is not held for good either.
      expect(named.filter(({ hash }) => left.has(hash)).length).toBeLessThan(7);
    }
    // The payer and the payee hold the agreement itself. The provider only saw its digest.
    expect(new Set(referred).size).toBe(1);
    expect(referred[0]).toMatch(/^sha-256:/);
  }, 120_000);
});
