// AUTHORED-BY Claude Opus 5.6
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
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { publishedRecordPolicy } from "../src/mechanisms/record-policy.js";
import { recordEntryDataset, recordEntryFrom, recordGraphIri } from "../src/model/store/record.js";
import {
  keptPoint,
  type LedgerEntry,
  type LedgerHead,
  MemoryLedger,
  verifyLedger,
  verifyLedgerRange,
} from "../src/store/ledger.js";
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

/** Run a case and keep what each ledger under a policy was given and asked. */
async function observe(change: (scenario: ReturnType<typeof loadCase>["scenario"]) => void) {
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
  try {
    const loaded = loadCase(root, "record-policy");
    change(loaded.scenario);
    await runScenario(loaded.profile, loaded.scenario, { compare: false });
    const ledgers = [...seen.values()];
    return { ledgers, agents: ledgers.filter(({ requests }) => requests.length) };
  } finally {
    Object.assign(MemoryLedger.prototype, { append, prepareRemoval });
  }
}

const recordsOf = (entries: readonly LedgerEntry[], type: string) =>
  entries.filter(({ record }) => record.type === type);
const original = ({ written }: Kept) =>
  [...written.values()].map((text): LedgerEntry => JSON.parse(text));

describe("the record policy, in the recorded scenario", () => {
  let agents: Kept[];
  let bank: Kept;
  beforeAll(async () => {
    ({ agents } = await observe(() => {}));
    bank = required(
      agents.find((agent) => recordsOf(original(agent), "items-deleted").length === 1),
    );
  }, 60_000);
  afterAll(() => {
    agents = [];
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

describe("a claim the forum did not settle", () => {
  it("still holds the range, whatever the decision's date", async () => {
    const { agents, ledgers } = await observe((scenario) => {
      // The two records agree, so this allegation can't be settled from them.
      const claim = required(scenario.script.find(({ id }) => id === "file-claim"));
      Object.assign(claim, { allegation: "records-differ" });
    });
    const decided = ledgers.flatMap((ledger) => recordsOf(original(ledger), "forum-decision"));
    expect(decided.map(({ record }) => record.settled)).toEqual([false]);
    const sam = required(agents[0]);
    const entries = sam.ledger.entries();
    expect(recordsOf(entries, "record-range-filed")).toHaveLength(1);
    expect(recordsOf(entries, "forum-claim-closed")).toHaveLength(0);
    expect(entries[0]?.seq).toBe(1);
    expect(sam.requests.every(({ removed }) => !removed)).toBe(true);
  }, 60_000);
});
