// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  // biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
} from "fs";
import { DataFactory, Store } from "n3";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import ShaclValidator from "rdf-validate-shacl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { RecordedAgreements } from "../src/mechanisms/agreement-state.js";
import {
  agreementsInEffect,
  buildRecordPolicy,
  type EntryPeriod,
  expiredSegments,
  publishedRecordPolicy,
  recordPeriods,
} from "../src/mechanisms/record-policy.js";
import { RecordPolicyNode } from "../src/model/store/record-policy.js";
import {
  type EvidenceLedger,
  FileLedger,
  keptPoint,
  type LedgerEntry,
  type LedgerHead,
  type LedgerRecord,
  MemoryLedger,
  readLedgerSegment,
  verifyLedger,
  verifyLedgerAtHead,
  verifyLedgerRange,
} from "../src/store/ledger.js";
import { required } from "./helpers/runtime-controls.js";

const DAY = 86_400_000;
const START = Date.parse("2026-11-13T09:00:00.000Z");
/** The time `days` after the first entry. */
const day = (days: number) => new Date(START + days * DAY).toISOString();
const policy = buildRecordPolicy({ period: "P30D" });
const conversation = (name: string) => `urn:test:conversation:${name}`;

const directories: string[] = [];
afterEach(() => {
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});
function ledgerPath() {
  const directory = mkdtempSync(join(tmpdir(), "record-policy-"));
  directories.push(directory);
  return join(directory, "evidence.ledger");
}

/** An unsigned statement: these tests are about the chain, which checks form only. */
function activation(recordPolicy?: unknown, version = "1") {
  const body = {
    id: `urn:test:implementation:${version}`,
    description: { type: "ImplementationDescription", ...(recordPolicy ? { recordPolicy } : {}) },
  };
  const digest = digestOf(body);
  const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
  return {
    digest,
    record: { type: "implementation-statement", digest, jws: `e30.${payload}.c2ln` },
  };
}

type Row = readonly [record: LedgerRecord & Record<string, unknown>, days: number];
const talk = (name: string, extra: Record<string, unknown> = {}) => ({
  type: "message-in",
  conversation: conversation(name),
  ...extra,
});
const closing = (name: string) => ({ type: "closed-by-peer", conversation: conversation(name) });

function fill<L extends EvidenceLedger>(ledger: L, rows: readonly Row[], stated: unknown = policy) {
  const { record, digest } = activation(stated);
  ledger.append(record, day(0), digest);
  for (const [row, days] of rows) ledger.append(row, day(days), digest);
  return { ledger, digest };
}

function periodsOf(rows: readonly Row[], given = policy) {
  const { ledger } = fill(new MemoryLedger(), rows, given);
  return recordPeriods(ledger.entries(), given);
}
const endsOn = (period: EntryPeriod | undefined) => (required(period).ends - START) / DAY;

describe("the published policy", () => {
  it("states the readers, the period, what stays after deletion and the end of the period", () => {
    expect(policy).toEqual({
      readers: [
        { reader: "principal", entries: "every-entry" },
        { reader: "operator", entries: "every-entry", purpose: "run-and-repair" },
        { reader: "other-party", entries: "witnessed-range" },
        { reader: "forum", entries: "filed-claim" },
      ],
      period: "P30D",
      timeForClaims: { given: false },
      afterDeletion: "entry-unchanged",
      endOfPeriod: "oldest-segments-removed",
    });
    expect(publishedRecordPolicy({ recordPolicy: policy })).toEqual(policy);
    expect(buildRecordPolicy({ period: "P400D", timeForClaims: "P180D" }).timeForClaims).toEqual({
      given: true,
      duration: "P180D",
    });
  });

  it.each([
    "P29D",
    "P1D",
    "P0D",
    "PT720H",
    "P1M",
    "P1Y",
    "P30DT1H",
    "-P30D",
    "P030D",
    "30",
    "",
  ])("refuses the period %j", (period) => {
    expect(() => buildRecordPolicy({ period })).toThrow("Invalid record policy");
    expect(publishedRecordPolicy({ recordPolicy: { ...policy, period } })).toBeUndefined();
  });

  it("refuses a policy that widens a reader, leaves a part out or adds one", () => {
    const [principal, operator, party, forum] = policy.readers;
    for (const altered of [
      { ...policy, readers: [principal, operator, party] },
      {
        ...policy,
        readers: [principal, { reader: "operator", entries: "every-entry" }, party, forum],
      },
      { ...policy, readers: [principal, operator, { ...party, entries: "every-entry" }, forum] },
      { ...policy, readers: [...policy.readers, { reader: "anyone", entries: "every-entry" }] },
      { ...policy, afterDeletion: "entry-removed" },
      { ...policy, timeForClaims: { given: true } },
      { ...policy, timeForClaims: undefined },
      { ...policy, note: "kept for less" },
    ])
      expect(publishedRecordPolicy({ recordPolicy: altered })).toBeUndefined();
    expect(publishedRecordPolicy({})).toBeUndefined();
    expect(publishedRecordPolicy(undefined)).toBeUndefined();
  });

  it("has an RDF form that its shape accepts, and refuses a period under 30 days", async () => {
    const shapes = await parseRdf(
      readFileSync(new URL("../vocab/answerable-stores.shacl.ttl", import.meta.url), "utf8"),
      "text/turtle",
    );
    const validator = new ShaclValidator(shapes as never);
    const id = "urn:test:record-policy";
    for (const given of [policy, buildRecordPolicy({ period: "P90D", timeForClaims: "P180D" })]) {
      const store = new Store();
      RecordPolicyNode.write(id, given, store);
      expect((await validator.validate(store as never)).conforms).toBe(true);
      expect(new RecordPolicyNode(id, store).toPolicy()).toEqual(given);
    }
    const store = new Store();
    RecordPolicyNode.write(id, { ...policy, period: "P29D" }, store);
    expect((await validator.validate(store as never)).conforms).toBe(false);
    expect(() => new RecordPolicyNode(id, store).toPolicy()).toThrow();
    const partial = new Store();
    RecordPolicyNode.write(id, policy, partial);
    for (const quad of partial.getQuads(
      null,
      DataFactory.namedNode("https://answerableagents.org/ns#readOnlyFor"),
      null,
      null,
    ))
      partial.delete(quad);
    expect(() => new RecordPolicyNode(id, partial).toPolicy()).toThrow();
    expect((await validator.validate(partial as never)).conforms).toBe(false);
  });

  it("has a shape as strict as the published form", async () => {
    const shapes = await parseRdf(
      readFileSync(new URL("../vocab/answerable-stores.shacl.ttl", import.meta.url), "utf8"),
      "text/turtle",
    );
    const validator = new ShaclValidator(shapes as never);
    const id = "urn:test:record-policy";
    const claims = buildRecordPolicy({ period: "P90D", timeForClaims: "P180D" });
    const [principal, operator, party, forum] = policy.readers;
    for (const altered of [
      { ...claims, timeForClaims: { given: true } },
      {
        ...policy,
        readers: [{ ...principal, entries: "witnessed-range" }, operator, party, forum],
      },
      { ...policy, readers: [{ ...principal, purpose: "run-and-repair" }, operator, party, forum] },
      { ...policy, readers: [principal, operator, { ...party, entries: "every-entry" }, forum] },
      { ...policy, readers: [principal, operator, party, { ...forum, entries: "every-entry" }] },
    ]) {
      const store = new Store();
      if (altered.timeForClaims.given) RecordPolicyNode.write(id, claims, store);
      else RecordPolicyNode.write(id, altered as never, store);
      if (altered.timeForClaims.given)
        store.removeQuads(
          store.getQuads(null, "https://answerableagents.org/ns#timeForClaims", null, null),
        );
      expect((await validator.validate(store as never)).conforms).toBe(false);
      expect(() => new RecordPolicyNode(id, store).toPolicy()).toThrow();
    }
    // A duration without the statement that a time was given.
    const store = new Store();
    RecordPolicyNode.write(id, claims, store);
    const given = DataFactory.namedNode("https://answerableagents.org/ns#timeForClaimsGiven");
    const boolean = DataFactory.namedNode("http://www.w3.org/2001/XMLSchema#boolean");
    store.removeQuads(store.getQuads(null, given, null, null));
    store.addQuad(DataFactory.namedNode(id), given, DataFactory.literal("false", boolean));
    expect((await validator.validate(store as never)).conforms).toBe(false);
  });
});

describe("the period of an entry", () => {
  it("runs from the time its conversation closed", () => {
    const periods = periodsOf([
      [talk("a"), 1],
      [closing("a"), 5],
    ]);
    expect(periods.slice(1).map(endsOn)).toEqual([35, 35]);
  });

  it("runs from the last entry of a conversation that never closes", () => {
    const periods = periodsOf([
      [talk("a"), 1],
      [talk("b"), 2],
      [talk("a"), 20],
    ]);
    expect(periods.slice(1).map(endsOn)).toEqual([50, 32, 50]);
  });

  it("runs from the entry's own time when it belongs to no conversation", () => {
    const periods = periodsOf([
      [talk("a"), 1],
      [{ type: "principal-instruction", action: "stop" }, 3],
      [{ type: "mandate-revoked", id: "urn:test:mandate" }, 4],
      [talk("a"), 20],
    ]);
    expect(periods.map(endsOn)).toEqual([30, 50, 33, 34, 50]);
  });

  it("follows a message or action digest to the conversation of an entry that names none", () => {
    const messageDigest = digestOf("message");
    const actionDigest = digestOf("action");
    const periods = periodsOf([
      [{ type: "gate-check", messageDigest }, 1],
      [talk("a", { digest: messageDigest }), 1],
      [{ type: "approval-consumed", id: "urn:test:approval", actionDigest }, 2],
      [{ type: "approval", id: "urn:test:approval", actionDigest }, 2],
      [
        {
          type: "authorisation-decision",
          action: { conversation: conversation("a") },
          actionDigest,
        },
        2,
      ],
      [closing("a"), 9],
      [talk("b"), 40],
    ]);
    expect(periods.slice(1, 7).map(endsOn)).toEqual([39, 39, 39, 39, 39, 39]);
  });

  it("does not take an id, a nested digest or a string that isn't a digest for a link", () => {
    const digest = digestOf("shared");
    for (const [inA, unplaced] of [
      [{ id: "urn:test:shared" }, { id: "urn:test:shared" }],
      [{ id: "urn:test:shared" }, { messageId: "urn:test:shared" }],
      [{ id: digest }, { messageDigest: digest }],
      [{ digest }, { statement: { digest } }],
      [{ operation: { digest } }, { digest }],
      [{ digest: "urn:test:shared" }, { digest: "urn:test:shared" }],
      [{}, { statement: { conversation: conversation("a") } }],
      [{}, { note: conversation("a") }],
    ]) {
      const periods = periodsOf([
        [{ type: "unknown-kind", ...unplaced }, 1],
        // The peer closed this one at once. The entry above can still belong to b.
        [talk("b"), 1],
        [talk("a", inA), 1],
        [closing("a"), 1],
        [closing("b"), 20],
      ]);
      expect(endsOn(periods[1])).toBe(50);
    }
  });

  it("counts a conversation as closed at its latest closing entry", () => {
    const periods = periodsOf([
      [talk("a"), 1],
      [closing("a"), 5],
      [{ type: "closed-locally", conversation: conversation("a") }, 12],
      [closing("a"), 9],
    ]);
    expect(endsOn(periods[1])).toBe(42);
  });

  it("gives an entry it can't place the latest end of any conversation it could belong to", () => {
    const periods = periodsOf([
      [talk("a"), 1],
      [talk("b"), 1],
      [{ type: "unknown-kind" }, 2],
      [closing("b"), 8],
      [talk("c"), 9],
      [closing("a"), 25],
      [closing("c"), 60],
    ]);
    // Conversations a and b were running, and c was the next to begin.
    expect(endsOn(periods[3])).toBe(90);
  });

  it("lets an entry it can't place carry on the conversations still open", () => {
    const outcome = { type: "outcome", activity: "urn:test:activity", conclusion: "completed" };
    const rows: Row[] = [
      [talk("a"), 1],
      [talk("closed"), 1],
      [closing("closed"), 1],
      [outcome, 29],
      [talk("b"), 31],
    ];
    expect(periodsOf(rows).slice(1).map(endsOn)).toEqual([59, 31, 31, 61, 61]);
    // Each one is a further entry, for as long as the stated period doesn't pass without one.
    expect(endsOn(periodsOf([...rows, [outcome, 55], [outcome, 80]])[1])).toBe(110);
    expect(
      endsOn(
        periodsOf([
          [talk("a"), 1],
          [outcome, 32],
        ])[1],
      ),
    ).toBe(31);
    expect(
      endsOn(
        periodsOf([
          [talk("a"), 1],
          [outcome, 20],
          [outcome, 51],
        ])[1],
      ),
    ).toBe(50);
  });

  it("does not let what was never let in carry a conversation on", () => {
    for (const type of ["rejection", "gate-check", "gate-decision", "verification", "duplicate"])
      expect(
        endsOn(
          periodsOf([
            [talk("a"), 1],
            [{ type }, 20],
          ])[1],
        ),
        type,
      ).toBe(31);
  });

  it("lets only an entry that should name its conversation carry others on", () => {
    const ends = (record: Record<string, unknown>, before: unknown = undefined) => {
      const ledger = new MemoryLedger();
      const first = activation(before);
      ledger.append(first.record, day(0), first.digest);
      ledger.append(talk("a"), day(1), first.digest);
      ledger.append(record as LedgerRecord, day(20), first.digest);
      const next = activation(policy, "2");
      ledger.append(next.record, day(21), next.digest);
      return recordPeriods(ledger.entries(), policy).slice(1, 3).map(endsOn);
    };
    // About the agent itself: a pinned key, a closed claim, a deletion that a period called for.
    for (const type of ["trust-pinned", "forum-claim-closed", "items-deleted", "reading"])
      expect(ends({ type }, policy), type).toEqual([31, 50]);
    // An agent without a policy named no conversation on kinds that can belong to one.
    for (const type of ["items-deleted", "reading"]) expect(ends({ type }), type).toEqual([50, 50]);
    expect(ends({ type: "trust-pinned" })).toEqual([31, 50]);
    // These always belong to one. So may a kind this version doesn't know.
    for (const type of ["outcome", "of-a-later-version"])
      expect(ends({ type }, policy), type).toEqual([50, 50]);
  });

  it("places a reading by the digest of the content it read", () => {
    const digest = digestOf("letter");
    const periods = periodsOf([
      [{ type: "unstructured-content", digest, conversation: conversation("a") }, 1],
      [{ type: "reading", statement: { originalDigest: digest }, digest: digestOf("r") }, 2],
      [{ type: "structured-form-request", originalDigest: digest }, 3],
      [talk("a"), 20],
      // A statement that someone else wrote names nothing.
      [{ type: "income-corroboration", statement: { originalDigest: digest } }, 5],
    ]);
    expect(periods.slice(1).map(endsOn)).toEqual([50, 50, 50, 50, 35]);
  });

  it("opens a closed conversation again only when the gate admits a message after the closing", () => {
    const rows: Row[] = [
      [talk("a"), 1],
      [closing("a"), 2],
    ];
    const endsWith = (record: Record<string, unknown>) =>
      periodsOf([
        ...rows,
        [record as LedgerRecord, 20],
        [{ ...decided, outcome: "admit", producer: "core" }, 20],
      ])
        .slice(1, 4)
        .map(endsOn);
    const digest = digestOf("asked");
    const decided = { type: "gate-decision", gate: "inbound-gate", messageDigest: digest };
    const asked = (outcome: string) =>
      periodsOf([...rows, [talk("a", { digest }), 20], [{ ...decided, outcome }, 20]])
        .slice(1, 4)
        .map(endsOn);
    expect(asked("admit")).toEqual([50, 50, 50]);
    // Refused, still undecided, or only the core's word that it was let in.
    expect(asked("refuse")).toEqual([32, 32, 50]);
    expect(asked("ask-principal")).toEqual([32, 32, 50]);
    expect(endsWith(talk("a", { digest }))).toEqual([32, 32, 50]);
    expect(endsWith({ type: "outcome", conversation: conversation("a") })).toEqual([32, 32, 50]);
    expect(endsWith({ ...talk("a"), producer: "core" })).toEqual([32, 32, 50]);
  });

  it("leaves alone what no conversation near it could own", () => {
    const rows = (begins: number): Row[] => [
      [{ type: "rejection" }, 1],
      [talk("much-later"), begins],
      [{ type: "agreement", id: "urn:test:a", conversation: conversation("much-later") }, begins],
    ];
    expect(periodsOf(rows(31))[1]?.heldBy).toBe("agreement");
    expect(periodsOf(rows(32))[1]).toEqual({ seq: 2, ends: START + 31 * DAY });
  });

  it("removes nothing under a stated policy it can't read", () => {
    for (const stated of [
      { ...policy, period: "P3650D", note: "a member of a later version" },
      { ...policy, period: "P10Y" },
      "P30D",
    ]) {
      const { ledger } = fill(
        new MemoryLedger({ segmentMaxEntries: 1 }),
        [
          [talk("a"), 0],
          [talk("b"), 400],
        ],
        stated,
      );
      expect(recordPeriods(ledger.entries(), policy)[0]?.ends).toBe(Number.POSITIVE_INFINITY);
      ledger.keepByPolicy(policy);
      expect(ledger.prepareRemoval(day(9999))).toBeUndefined();
    }
  });

  it("extends to the end of the time for claims", () => {
    const rows: Row[] = [
      [talk("a"), 1],
      [closing("a"), 5],
    ];
    const longer = buildRecordPolicy({ period: "P30D", timeForClaims: "P180D" });
    expect(endsOn(periodsOf(rows, longer)[1])).toBe(185);
    const shorter = buildRecordPolicy({ period: "P30D", timeForClaims: "P10D" });
    expect(endsOn(periodsOf(rows, shorter)[1])).toBe(35);
  });

  it("keeps the longest period any statement in the record stated", () => {
    const { ledger } = fill(
      new MemoryLedger(),
      [[talk("a"), 1]],
      buildRecordPolicy({ period: "P90D" }),
    );
    expect(endsOn(recordPeriods(ledger.entries(), policy)[1])).toBe(91);
  });

  it("applies the longer period to what was written before a change, and the new one after", () => {
    const stating = (steps: readonly [string | undefined, number][]) => {
      const ledger = new MemoryLedger();
      for (const [index, [period, at]] of steps.entries()) {
        const next = activation(period && buildRecordPolicy({ period }), `${index}`);
        ledger.append(next.record, day(at), next.digest);
        ledger.append(talk(`${index}`), day(at), next.digest);
      }
      return recordPeriods(ledger.entries(), undefined)
        .filter((_, index) => index % 2 === 1)
        .map((period, index) => endsOn(period) - required(steps[index])[1]);
    };
    expect(
      stating([
        ["P30D", 0],
        ["P90D", 10],
        ["P40D", 20],
      ]),
    ).toEqual([90, 90, 40]);
    // One without a policy changes nothing, and what came before any policy has the first.
    expect(
      stating([
        [undefined, 0],
        ["P60D", 10],
        [undefined, 20],
        ["P30D", 30],
      ]),
    ).toEqual([60, 60, 60, 30]);
  });

  it("lets nothing the core asked for end, close, let go of or hold an entry", () => {
    const agreement = "urn:test:agreement";
    const at = conversation("a");
    const forum = { case: "urn:test:case", forum: "urn:test:forum" };
    const held: Row[] = [
      [talk("a"), 1],
      [{ type: "agreement", id: agreement, conversation: at }, 1],
      [talk("b"), 1],
      [{ type: "record-range-filed", ...forum, activity: "urn:test:one", from: 3, through: 4 }, 1],
      [talk("c"), 1],
      [talk("c"), 25],
    ];
    const before = periodsOf(held);
    expect(before.map(({ heldBy }) => heldBy)).toEqual([
      "activation",
      "agreement",
      "agreement",
      "open-claim",
      undefined,
      undefined,
      undefined,
    ]);
    for (const record of [
      { type: "agreement-ended", agreement, conversation: at },
      { type: "agreement-voided", agreement, conversation: at },
      { type: "agreement-transition", agreement, status: "ended" },
      { type: "forum-claim-closed", ...forum },
      { type: "record-range-released", ...forum, activity: "urn:test:one" },
      { type: "closed-locally", conversation: conversation("c") },
      { type: "agreement", id: "urn:test:new", conversation: conversation("c") },
      { type: "record-range-filed", ...forum, case: "urn:test:two", from: 0, through: 9 },
      { type: "ledger-checkpoint", endedAgreements: { [agreement]: day(1) } },
      { type: "message-out", id: "urn:test:sent", conversation: conversation("c") },
      { type: "note", agreement: "urn:test:x", source: agreement },
    ]) {
      const [first, ...rest] = held;
      const asked = { ...record, producer: "core" };
      for (const rows of [
        [...held, [asked, 1]],
        [required(first), [asked, 1], ...rest],
      ] as Row[][]) {
        const after = periodsOf(rows);
        const index = rows.findIndex(([row]) => row === asked) + 1;
        after.splice(index, 1);
        // The filed range is by number, so it covers whatever now has those numbers.
        if (index > 5)
          expect(
            after.map(({ ends, heldBy }) => [ends, heldBy]),
            record.type,
          ).toEqual(before.map(({ ends, heldBy }) => [ends, heldBy]));
      }
    }
    // A policy or a receipt it claims is none, and it can't undo a policy either.
    const forged = activation(buildRecordPolicy({ period: "P900D" }), "core").record;
    expect(periodsOf([[{ ...forged, producer: "core" }, 1], ...held])[7]).toMatchObject({
      ends: START + 55 * DAY,
    });
  });

  it("does not carry a conversation on for the core's word before a policy, and does after", () => {
    const asked = (name?: string) => ({
      type: "note",
      producer: "core",
      ...(name ? { conversation: conversation(name) } : {}),
    });
    const ends = (stated: unknown, record: ReturnType<typeof asked>) => {
      const { ledger } = fill(
        new MemoryLedger(),
        [
          [talk("a"), 1],
          [talk("b"), 1],
          [record, 20],
          [talk("b"), 28],
        ],
        stated,
      );
      return recordPeriods(ledger.entries(), policy).slice(1, 4).map(endsOn);
    };
    // Under a policy the runtime writes the conversation over whatever the core gave.
    expect(ends(policy, asked("a"))).toEqual([50, 58, 50]);
    // Without one the name is the core's, so the entry is kept with all that were running.
    expect(ends(null, asked("a"))).toEqual([31, 58, 58]);
    expect(ends(null, asked())).toEqual([31, 58, 58]);
  });

  it("holds the entries of an agreement until its end, and counts from that end", () => {
    const agreement = "urn:test:agreement";
    const rows: Row[] = [
      [talk("a"), 1],
      [{ type: "agreement", id: agreement, conversation: conversation("a") }, 2],
      [closing("a"), 3],
      [talk("b", { agreement }), 4],
      [talk("c"), 5],
    ];
    const held = periodsOf(rows);
    expect(held.map(({ heldBy }) => heldBy)).toEqual([
      "activation",
      "agreement",
      "agreement",
      "agreement",
      "agreement",
      undefined,
    ]);
    for (const type of ["agreement-voided", "agreement-ended"]) {
      const ended = periodsOf([
        ...rows,
        [{ type, agreement, conversation: conversation("a") }, 50],
      ]);
      expect(ended.some(({ heldBy }) => heldBy)).toBe(false);
      expect(ended.slice(1, 5).map(endsOn)).toEqual([80, 80, 80, 80]);
      expect(endsOn(ended[5])).toBe(35);
    }
  });

  it("finds an agreement by the digest of its terms", () => {
    const termsDigest = digestOf("terms");
    const formed = (name: string): Row => [
      { type: "agreement", id: `urn:test:${name}`, conversation: conversation(name), termsDigest },
      2,
    ];
    const ended = (name: string, days: number): Row => [
      { type: "agreement-ended", agreement: `urn:test:${name}`, conversation: conversation(name) },
      days,
    ];
    const paid: Row = [{ type: "payment-receipt-recorded", agreement: termsDigest }, 3];
    const rows = [formed("a"), paid];
    expect(periodsOf(rows).map(({ heldBy }) => heldBy)).toEqual([
      "activation",
      "agreement",
      "agreement",
    ]);
    const over = periodsOf([...rows, ended("a", 10)]);
    expect(over.some(({ heldBy }) => heldBy)).toBe(false);
    expect(over.slice(1, 3).map(endsOn)).toEqual([40, 40]);
    // Two agreements can have the same terms. The name holds until both have ended.
    const both = [...rows, formed("b"), ended("a", 10)];
    expect(periodsOf(both)[2]?.heldBy).toBe("agreement");
    expect(endsOn(periodsOf([...both, ended("b", 20)])[2])).toBe(50);
  });

  it("takes an agreement's name only from the member the gate writes", () => {
    // A peer's action, a peer's message and the core's own content can each hold any name.
    const agreement = "urn:test:made-up";
    for (const record of [
      { type: "authorisation-decision", action: { parameters: { agreement } } },
      { type: "message-in", body: { basis: { kind: "agreement", agreement } } },
      { type: "peer-outcome-report", observed: [{ agreement }] },
      { type: "content-appraisal", agreement, producer: "core" },
      { type: "note", agreement, producer: "core" },
    ]) {
      const { ledger } = fill(new MemoryLedger({ segmentMaxEntries: 1 }), [
        [{ ...record, conversation: conversation("a") }, 1],
        [talk("b"), 1],
      ]);
      expect(periodsOf([[{ ...record, conversation: conversation("a") }, 1]])[1]).toEqual({
        seq: 2,
        ends: START + 31 * DAY,
      });
      expect(agreementsInEffect(ledger.entries())).toEqual([]);
      expect(required(ledger.prepareRemoval(day(31))).entries).toBe(2);
    }
  });

  it("does not let the end of an agreement end another that a peer gave the same id", () => {
    const agreement = "urn:test:agreement";
    const formed = (name: string): Row => [
      { type: "agreement", id: agreement, conversation: conversation(name) },
      1,
    ];
    const voided = (name: string): Row => [
      { type: "agreement-voided", agreement, conversation: conversation(name) },
      2,
    ];
    const held = (rows: Row[]) =>
      periodsOf(rows)
        .slice(1)
        .map(({ heldBy }) => heldBy);
    const yes = "agreement";
    // The offeror chose the proposal's id and its terms, and the agreement's id comes from those.
    expect(held([formed("a"), formed("b"), voided("b")])).toEqual([yes, undefined, yes]);
    expect(held([formed("b"), formed("a"), voided("b")])).toEqual([undefined, yes, yes]);
    expect(held([formed("a"), voided("b")])[0]).toBe(yes);
    const both = [formed("a"), formed("b"), voided("b"), voided("a")];
    expect(held(both).some(Boolean)).toBe(false);
  });

  it("changes only live members of a shared digest and keeps their separate histories", () => {
    const id = "urn:test:shared";
    const termsDigest = digestOf("same");
    const formed = (name: string, expiresAt?: string): Row => [
      { type: "agreement", id, conversation: conversation(name), termsDigest, expiresAt },
      1,
    ];
    const next = "urn:test:next";
    const change = {
      agreement: next,
      conversation: conversation("next"),
      replaces: [termsDigest],
      acceptDigest: "accept",
    };
    const { ledger } = fill(new MemoryLedger(), [
      formed("live"),
      formed("void"),
      formed("ended"),
      formed("expired", day(2)),
      [{ type: "agreement-voided", agreement: id, conversation: conversation("void") }, 2],
      [
        {
          type: "agreement-ended",
          agreement: id,
          conversation: conversation("ended"),
          condition: "done",
        },
        2,
      ],
      [
        {
          type: "agreement",
          id: next,
          conversation: change.conversation,
          termsDigest: digestOf("next"),
        },
        3,
      ],
      [{ type: "agreement-pending", ...change }, 3],
    ]);
    const fold = new RecordedAgreements([]).read(ledger, day(4));
    const state = (name: string) => fold.state(termsDigest, conversation(name));
    expect(fold.state(id)).toBeUndefined();
    expect(state("live")).toEqual({ status: "pending", acceptDigest: "accept" });
    ledger.append(
      { type: "agreement", id, conversation: conversation("later"), termsDigest },
      day(4),
    );
    ledger.append({ type: "agreement-settled", ...change, effectiveAt: day(4) }, day(5));
    fold.read(ledger, day(5));
    expect(state("live")).toEqual({ status: "replaced", by: digestOf("next"), at: day(4) });
    expect(state("later")).toEqual({ status: "in-effect" });
    expect(state("void")).toEqual({ status: "void", at: day(2) });
    expect(state("ended")).toEqual({ status: "ended", how: "done", at: day(2) });
    expect(state("expired")).toEqual({ status: "expired", at: day(2) });
  });

  it.each([
    { first: "a recorded end", ended: 4, effective: 5, state: { status: "ended", how: "done" } },
    { first: "its own end date", expires: 4, effective: 5, state: { status: "expired" } },
    { first: "the replacement", ended: 5, effective: 4, state: undefined },
    { first: "the replacement", ended: 5, expires: 5, effective: 4, state: undefined },
  ])("ends a replaced agreement when $first comes first (%$)", ({
    ended,
    expires,
    effective,
    state,
  }) => {
    const change = (from: string, to: string) => ({
      agreement: `urn:test:${to}`,
      conversation: conversation(to),
      replaces: [digestOf(from)],
      acceptDigest: `accept ${to}`,
    });
    const formed = (name: string, expiresAt?: string) => ({
      type: "agreement",
      id: `urn:test:${name}`,
      conversation: conversation(name),
      termsDigest: digestOf(name),
      ...(expiresAt && { expiresAt }),
    });
    const { ledger } = fill(new MemoryLedger(), [
      [formed("first", expires === undefined ? undefined : day(expires)), 1],
      [formed("second"), 3],
      [{ type: "agreement-pending", ...change("first", "second") }, 3],
      ...(ended === undefined
        ? []
        : [
            [
              {
                type: "agreement-ended",
                agreement: "urn:test:first",
                conversation: conversation("first"),
                condition: "done",
              },
              ended,
            ] as Row,
          ]),
      [
        {
          type: "agreement-settled",
          ...change("first", "second"),
          effectiveAt: day(effective),
        },
        6,
      ],
    ]);
    const fold = new RecordedAgreements([]).read(ledger, day(7));
    expect(fold.state(digestOf("first"), conversation("first"))).toEqual({
      ...(state ?? { status: "replaced", by: digestOf("second") }),
      at: day(4),
    });
    // What names the agreement is kept from that first end on.
    expect(fold.keep(digestOf("first"))).toEqual({ start: Date.parse(day(4)), held: false });
    expect(fold.state(digestOf("second"), conversation("second"))).toEqual({
      status: "in-effect",
    });
    // A later settlement that names both still points to the agreement that took over.
    const again = {
      ...change("first", "third"),
      replaces: [digestOf("first"), digestOf("second")],
    };
    ledger.append(formed("third"), day(8));
    ledger.append({ type: "agreement-pending", ...again }, day(8));
    ledger.append({ type: "agreement-settled", ...again, effectiveAt: day(8) }, day(9));
    fold.read(ledger, day(9));
    expect(fold.state(digestOf("first"), conversation("first"))).toEqual(
      state ? { ...state, at: day(4) } : { status: "replaced", by: digestOf("third"), at: day(4) },
    );
  });

  it.each(["memory", "file"])("refreshes the %s fold after a fork and prefix removal", (kind) => {
    const ledger =
      kind === "file"
        ? new FileLedger(ledgerPath(), { segmentMaxEntries: 2 })
        : new MemoryLedger({ segmentMaxEntries: 2 });
    const id = "urn:test:kept";
    const old = {
      type: "agreement",
      id: "urn:test:old",
      conversation: conversation("old"),
      termsDigest: "old",
    };
    const next = { type: "agreement", id, conversation: conversation("new"), termsDigest: "new" };
    ledger.keepByPolicy(policy);
    ledger.append({ type: "recovery" }, day(0));
    ledger.append({ type: "recovery" }, day(0));
    ledger.append(old, day(1));
    ledger.append(next, day(1));
    const point = ledger.head();
    const change = {
      type: "agreement-pending",
      conversation: next.conversation,
      agreement: id,
      replaces: ["old"],
      acceptDigest: "accept",
    };
    let fold = new RecordedAgreements([]).read(ledger, day(60));
    const state = (name: string) => {
      fold = fold.read(ledger, day(60));
      return fold.state(name);
    };
    ledger.append(change, day(2));
    expect(state("old")?.status).toBe("pending");
    ledger.takeBack(point);
    ledger.append({ type: "recovery" }, day(3));
    expect(state("old")?.status).toBe("in-effect");
    ledger.append(change, day(4));
    expect(state(id)?.status).toBe("pending");
    const removal = required(ledger.prepareRemoval(day(60)));
    expect(removal.through.seq).toBe(2);
    removal.remove();
    expect(state(id)).toEqual({ status: "pending", acceptDigest: "accept" });
    expect(state("old")?.status).toBe("pending");
    expect(ledger.entries().map((e) => e.record.type)).toContain("agreement-pending");
  });

  it("holds an agreement it can't resolve until its end is recorded under that name", () => {
    const agreement = digestOf("terms agreed elsewhere");
    const paid: Row = [{ type: "payment-receipt-recorded", agreement }, 3];
    expect(periodsOf([paid])[1]?.heldBy).toBe("agreement");
    const over = periodsOf([paid, [{ type: "agreement-ended", agreement }, 10]]);
    expect(over[1]).toEqual({ seq: 2, ends: START + 40 * DAY });
  });

  it("does not let an agreement service's state end an agreement of this record", () => {
    const agreement = "urn:test:agreement";
    const periods = periodsOf([
      [{ type: "agreement", id: agreement, conversation: conversation("a") }, 1],
      [{ type: "agreement-transition", agreement, status: "ended" }, 2],
    ]);
    expect(periods[1]?.heldBy).toBe("agreement");
  });

  it("holds what a duty or a check says came from an agreement of this record", () => {
    const agreement = "urn:test:agreement";
    const rows = (id: string): Row[] => [
      [talk("other", { note: agreement }), 1],
      [talk("other", { source: agreement }), 1],
      [talk("other", { appliedRule: agreement }), 1],
      [closing("other"), 1],
      [{ type: "agreement", id, conversation: conversation("a") }, 1],
      [{ type: "duty-created", source: agreement }, 1],
    ];
    const held = (id: string) => periodsOf(rows(id)).map(({ heldBy }) => heldBy);
    const yes = "agreement";
    expect(held(agreement).slice(1)).toEqual([undefined, yes, yes, undefined, yes, yes]);
    // A name in these members that no agreement in the record has holds nothing.
    expect(held("urn:test:another").slice(1, 5)).toEqual(Array(4).fill(undefined));
  });

  it("shows no end for an entry whose conversation has a time that can't be read", () => {
    const rows: Row[] = [
      [talk("a"), 1],
      [closing("a"), 1],
      [talk("b"), 1],
    ];
    const entries = fill(new MemoryLedger(), rows).ledger.entries();
    const periods = recordPeriods(
      entries.map((entry, index) => (index === 2 ? { ...entry, at: "not a time" } : entry)),
      policy,
    );
    expect(periods.map(({ ends }) => ends).slice(1, 3)).toEqual([Infinity, Infinity]);
    expect(endsOn(periods[3])).toBe(31);
  });

  it("finds the conversation of what was sent and received by the message it names", () => {
    const id = "urn:test:message";
    const sent = (name: string) => ({
      type: "message-out",
      id,
      conversation: conversation(name),
    });
    const long: Row[] = [
      [talk("long"), 20],
      [closing("long"), 60],
    ];
    const naming = {
      released: { type: "item-released", message: id },
      checked: { type: "gate-check", gate: "outbound-gate", messageId: id },
      received: { type: "item-received", message: id },
      again: { type: "duplicate", message: id },
      checkedIn: { type: "gate-check", gate: "inbound-gate", messageId: id },
      refused: { type: "rejection", message: id },
    };
    const lasts = (before: Row[], record: Record<string, unknown>, after: Row[]) =>
      endsOn(
        periodsOf([...before, [{ ...record } as Row[0], 1], ...after, ...long])[before.length + 1],
      );
    // An id of the agent's own is found before and after, one of the peer's only before.
    const out: Row[] = [
      [sent("a"), 1],
      [closing("a"), 9],
    ];
    const into: Row[] = [
      [talk("a", { id }), 1],
      [closing("a"), 9],
    ];
    expect(lasts([], naming.checked, out)).toBe(39);
    expect(lasts([], naming.released, out)).toBe(39);
    expect(lasts(into, naming.received, [])).toBe(39);
    expect(lasts(into, naming.again, [])).toBe(39);
    // What a peer named can't stand for what the agent sent, or the other way round.
    expect(lasts([], naming.checked, into)).toBe(39);
    expect(lasts(into, naming.checked, [])).toBe(90);
    expect(lasts(out, naming.received, [])).toBe(90);
    // A sender that uses the id again later moves nothing, and an id nobody used names nothing.
    expect(lasts(into, naming.received, [[talk("b", { id }), 50]])).toBe(39);
    expect(lasts([], naming.received, into)).toBe(39);
    // Once it has, the id names the message it came with last.
    const later: Row[] = [
      [talk("b", { id }), 1],
      [closing("b"), 20],
    ];
    expect(lasts([...into, ...later], naming.again, [])).toBe(50);
    for (const record of [naming.checkedIn, naming.refused])
      expect(lasts(into, record, [])).toBe(90);
    expect(
      lasts(
        [
          [talk("a"), 1],
          [closing("a"), 9],
        ],
        { type: "duplicate" },
        [],
      ),
    ).toBe(90);
  });

  it("holds a pending agreement, and one it can't show the end of", () => {
    const agreement = "urn:test:agreement";
    const transition = (status: string): Row => [
      { type: "agreement-transition", agreement, status },
      2,
    ];
    expect(periodsOf([transition("pending")])[1]?.heldBy).toBe("agreement");
    expect(periodsOf([transition("complete")])[1]?.heldBy).toBe("agreement");
    expect(periodsOf([transition("ended"), transition("pending")])[1]?.heldBy).toBe("agreement");
    expect(periodsOf([transition("replaced")])[1]?.heldBy).toBeUndefined();
    expect(periodsOf([[talk("a", { agreement }), 1]])[1]?.heldBy).toBe("agreement");
  });

  it("holds exactly the filed range until the forum closes that claim", () => {
    const filed = (name: string, from: number, through: number): Row => [
      { type: "record-range-filed", case: name, forum: "urn:test:forum", from, through },
      3,
    ];
    const closed = (name: string, forum = "urn:test:forum"): Row => [
      { type: "forum-claim-closed", case: name, forum },
      9,
    ];
    const rows: Row[] = [[talk("a"), 1], [talk("b"), 1], [talk("c"), 1], filed("one", 2, 3)];
    const held = (extra: Row[]) =>
      periodsOf([...rows, ...extra]).flatMap(({ seq, heldBy }) =>
        heldBy === "open-claim" ? [seq] : [],
      );
    expect(held([])).toEqual([3]);
    expect(held([closed("two")])).toEqual([3]);
    expect(held([closed("one", "urn:test:another-forum")])).toEqual([3]);
    expect(held([closed("one")])).toEqual([]);
    expect(held([closed("one"), filed("one", 1, 2)])).toEqual([2]);
    // Ranges can overlap, and closing one claim leaves the other.
    expect(held([filed("two", 1, 4), filed("three", 5, 6)])).toEqual([2, 3, 4, 6]);
    expect(held([filed("two", 1, 4), closed("one")])).toEqual([2, 3, 4]);
    // Bounds that can't be read hold everything up to the filing.
    expect(held([[{ type: "record-range-filed", case: "x", forum: "f" }, 3]])).toEqual([
      1, 2, 3, 4, 5, 6,
    ]);
  });

  it("lets go of a filing that was not made, and of no other", () => {
    const filed = (activity: string | undefined): Row => [
      {
        type: "record-range-filed",
        case: "urn:test:case",
        forum: "urn:test:forum",
        ...(activity ? { activity } : {}),
        from: 1,
        through: 2,
      },
      3,
    ];
    const released = (change: Record<string, unknown> = {}): Row => [
      {
        type: "record-range-released",
        case: "urn:test:case",
        forum: "urn:test:forum",
        activity: "urn:test:one",
        ...change,
      },
      4,
    ];
    const held = (rows: Row[]) => periodsOf([[talk("a"), 1], ...rows])[1]?.heldBy;
    expect(held([filed("urn:test:one"), released()])).toBeUndefined();
    expect(held([filed("urn:test:one"), filed("urn:test:one"), released()])).toBeUndefined();
    for (const rows of [
      [filed("urn:test:one"), filed("urn:test:two"), released()],
      [filed("urn:test:one"), released({ case: "urn:test:another" })],
      [filed("urn:test:one"), released({ forum: "urn:test:another" })],
      [filed("urn:test:one"), released({ activity: "urn:test:two" })],
      [filed(undefined), released({ activity: undefined })],
      [released(), filed("urn:test:one")],
      [filed("urn:test:one"), [{ type: "outcome", activity: "urn:test:one" }, 4]] as Row[],
    ])
      expect(held(rows)).toBe("open-claim");
  });

  it("takes time close to linear in the size of the record", () => {
    // The earlier rules took minutes and gigabytes here: a loop over agreements for each entry,
    // and a set of the running conversations for each entry that names none.
    const many = 20_000;
    const digest = (name: string, i: number) => digestOf([name, i]);
    const rows: Record<string, unknown>[] = [];
    const each = (record: (i: number) => Record<string, unknown>) => {
      for (let i = 0; i < many; i++) rows.push(record(i));
    };
    each((i) => talk(`${i}`, { digest: digest("message", i) }));
    each((i) => ({
      type: "agreement",
      id: `urn:test:agreement:${i}`,
      conversation: conversation(`${i}`),
      termsDigest: digest("terms", i % 5),
    }));
    each(() => ({ type: "rejection", reason: "bad-signature" }));
    each((i) => ({ type: "outcome", activity: `urn:test:activity:${i}` }));
    each((i) => ({ type: "payment-receipt-recorded", agreement: digest("terms", i % 5) }));
    each((i) => ({
      type: "record-range-filed",
      case: `urn:test:case:${i}`,
      forum: "urn:test:forum",
      from: i,
      through: i + many,
    }));
    each((i) => ({
      type: "forum-claim-closed",
      case: `urn:test:case:${i}`,
      forum: "urn:test:forum",
    }));
    each((i) => ({
      type: "agreement-ended",
      agreement: `urn:test:agreement:${i}`,
      conversation: conversation(`${i}`),
    }));
    const entries = rows.map((record, index): LedgerEntry => {
      const seq = index + 1;
      return { seq, at: day(1), prev: "", hash: "", record: record as LedgerRecord };
    });
    const start = performance.now();
    const periods = recordPeriods(entries, policy);
    expect(performance.now() - start).toBeLessThan(20_000);
    expect(periods).toHaveLength(8 * many);
    expect(periods.every(({ ends, heldBy }) => !heldBy && ends === START + 31 * DAY)).toBe(true);
  }, 60_000);
});

const makers = {
  memory: () => new MemoryLedger({ segmentMaxEntries: 3 }),
  file: () => new FileLedger(ledgerPath(), { segmentMaxEntries: 3 }),
};
describe.each(Object.entries(makers))("removal from a %s ledger", (_name, make) => {
  /** One conversation for each three entries; the activation is the first entry. */
  const rows: Row[] = [
    [talk("a"), 1],
    [closing("a"), 1],
    [talk("b"), 2],
    [talk("b"), 2],
    [closing("b"), 2],
    [talk("c"), 10],
    [talk("c"), 10],
    [closing("c"), 10],
    [talk("d"), 40],
  ];
  const kept = (extra: readonly Row[] = rows, stated: unknown = policy) => {
    const made = fill(make(), extra, stated);
    made.ledger.enableRangeCommitments();
    made.ledger.keepByPolicy(policy);
    return made;
  };
  const seqs = (ledger: EvidenceLedger) => ledger.entries().map(({ seq }) => seq);

  it("does nothing before a period has ended", () => {
    const { ledger } = kept();
    const before = structuredClone(ledger.entries());
    expect(ledger.prepareRemoval(day(30.9))).toBeUndefined();
    // The clock is behind the last entry, so no period can be shown to have ended.
    expect(ledger.prepareRemoval(day(39))).toBeUndefined();
    expect(ledger.entries()).toEqual(before);
  });

  it("removes whole segments from the oldest end, and the rest verifies from the kept point", () => {
    const { ledger, digest } = kept();
    const before = structuredClone(ledger.entries());
    const removal = required(ledger.prepareRemoval(day(40)));
    // Nothing goes until the caller has saved the new head.
    expect(ledger.entries().slice(0, before.length)).toEqual(before);
    expect(verifyLedger(ledger.entries()).ok).toBe(true);
    removal.remove();
    expect(removal).toMatchObject({
      segments: 3,
      entries: 9,
      through: { seq: 9, hash: before[8]?.hash },
    });
    const entries = ledger.entries();
    expect(entries[0]).toEqual(before[9]);
    expect(seqs(ledger)).toEqual([10, 11, 12, 13]);
    expect(verifyLedgerAtHead(entries, ledger.head()).ok).toBe(true);
    const point = required(keptPoint(entries));
    expect(point).toEqual({
      point: removal.through,
      statement: digest,
      activation: before[0],
      witnessReceipts: [],
    });
    expect(
      verifyLedgerRange(entries, point.point, ledger.head(), undefined, point.statement).ok,
    ).toBe(true);
    expect(
      verifyLedgerRange(entries, point.point, ledger.head(), undefined, digestOf("another")),
    ).toMatchObject({ ok: false, problem: "implementation statement is not in force" });
    expect(
      verifyLedgerRange(
        entries,
        { ...point.point, hash: digestOf("x") },
        ledger.head(),
        undefined,
        digest,
      ),
    ).toMatchObject({ ok: false, problem: "anchor link" });
    // The record goes on, and a second removal keeps a later point.
    ledger.append(talk("e"), day(80), digest);
    required(ledger.prepareRemoval(day(80))).remove();
    expect(keptPoint(ledger.entries())?.activation).toEqual(before[0]);
    expect(verifyLedgerAtHead(ledger.entries(), ledger.head()).ok).toBe(true);
  });

  it("stops at the first segment it can't remove and never takes one from the middle", () => {
    // Conversation a is still running on day 20, so its segment stays and so does b's.
    const { ledger } = kept([
      [talk("a"), 1],
      [talk("a"), 1],
      ...rows.slice(2, 5),
      [talk("a"), 20],
      ...rows.slice(5),
    ]);
    expect(ledger.prepareRemoval(day(40))).toBeUndefined();
    expect(seqs(ledger)).toHaveLength(11);
    // Day 50 ends conversation a. Conversation d, on day 40, stays.
    required(ledger.prepareRemoval(day(50))).remove();
    expect(seqs(ledger)[0]).toBe(10);
  });

  it("keeps the segment that is still being written", () => {
    const { ledger } = kept(rows.slice(0, 5));
    // Six entries fill two segments, and the second is the current one.
    expect(required(ledger.prepareRemoval(day(100))).through.seq).toBe(3);
  });

  it.each([
    [
      "an agreement in effect",
      { type: "agreement", id: "urn:test:agreement", conversation: conversation("b") },
    ],
    [
      "an open claim",
      { type: "record-range-filed", case: "one", forum: "urn:test:forum", from: 3, through: 4 },
    ],
  ] as const)("keeps an entry held by %s long after its period", (_what, record) => {
    const { ledger } = kept([...rows.slice(0, 5), [record, 2], ...rows.slice(5)]);
    const before = structuredClone(ledger.entries());
    // The hold also keeps the activation of its statement, which is in the first segment.
    expect(ledger.prepareRemoval(day(4000))).toBeUndefined();
    expect(ledger.entries()).toEqual(before);
  });

  it("removes the segments before a held one when another statement was in force there", () => {
    const { ledger } = kept(rows.slice(0, 5));
    const next = activation(policy, "2");
    ledger.append(next.record, day(3), next.digest);
    ledger.append(
      {
        type: "agreement",
        id: "urn:test:agreement",
        conversation: conversation("z"),
      } as LedgerRecord,
      day(3),
      next.digest,
    );
    for (let i = 0; i < 4; i++) ledger.append(talk("z"), day(3), next.digest);
    const removal = required(ledger.prepareRemoval(day(400), next.digest));
    removal.remove();
    expect(removal.through.seq).toBe(6);
    expect(keptPoint(ledger.entries())?.activation?.record.digest).not.toBe(next.digest);
    expect(verifyLedger(ledger.entries()).ok).toBe(true);
  });

  it("keeps the longer period an earlier statement published", () => {
    const { ledger } = kept(rows, buildRecordPolicy({ period: "P90D" }));
    expect(ledger.prepareRemoval(day(60))).toBeUndefined();
    expect(required(ledger.prepareRemoval(day(91))).through.seq).toBe(3);
  });

  it("carries the witness receipts a remaining range relies on into the kept point", () => {
    const receipt = (seq: number, hash: string, from?: number) => {
      const body = { seq, hash, ...(from ? { interval: { from: { seq: from } } } : {}) };
      return `e30.${Buffer.from(JSON.stringify(body)).toString("base64url")}.c2ln`;
    };
    const { ledger } = kept(rows);
    const hash = (seq: number) => required(ledger.entries()[seq - 1]).hash;
    const receipts = {
      boundary: receipt(9, hash(9)),
      forged: receipt(9, hash(8)),
      removed: receipt(4, hash(4)),
      spanning: receipt(10, hash(10), 6),
      insideRemoved: receipt(7, hash(7), 3),
      later: receipt(10, hash(10)),
    };
    for (const [name, value] of Object.entries(receipts))
      ledger.append(
        { type: "witness-receipt-held", receipt: value, name } as LedgerRecord,
        day(41),
      );
    required(ledger.prepareRemoval(day(41))).remove();
    expect(keptPoint(ledger.entries())?.witnessReceipts).toEqual([
      receipts.boundary,
      receipts.spanning,
    ]);
  });

  it("keeps the receipts of an earlier kept point that a remaining range still relies on", () => {
    // It names a range from entry 2 through entry 9.
    const receipt = `e30.${Buffer.from(
      JSON.stringify({ seq: 9, hash: digestOf("ninth"), interval: { from: { seq: 2 } } }),
    ).toString("base64url")}.c2ln`;
    const { ledger } = kept([
      [{ type: "witness-receipt-held", receipt }, 1],
      [closing("a"), 1],
      ...rows.slice(2, 8),
    ]);
    const receiptsAfter = (days: number, through: number) => {
      const removal = required(ledger.prepareRemoval(day(days)));
      expect(removal.through.seq).toBe(through);
      removal.remove();
      return keptPoint(ledger.entries())?.witnessReceipts;
    };
    expect(receiptsAfter(31, 3)).toEqual([receipt]);
    // The entry that held it is gone, and the kept point is what still has it.
    expect(receiptsAfter(32, 6)).toEqual([receipt]);
  });

  it("removes once, however often it is asked to", () => {
    const { ledger } = kept();
    const removal = required(ledger.prepareRemoval(day(41)));
    removal.remove();
    const rest = structuredClone(ledger.entries());
    removal.remove();
    expect(ledger.entries()).toEqual(rest);
    expect(verifyLedger(rest).ok).toBe(true);
  });

  it("removes under the policy its record states when opened without one", () => {
    const { ledger } = fill(make(), rows);
    expect(ledger.statesRecordPolicy()).toBe(true);
    expect(ledger.prepareRemoval(day(30))).toBeUndefined();
    required(ledger.prepareRemoval(day(41))).remove();
    expect(keptPoint(ledger.entries())?.point.seq).toBe(9);
    expect(verifyLedger(ledger.entries()).ok).toBe(true);
  });

  it("keeps the period of a policy that only the kept point still shows", () => {
    // The statement with the long period is removed, and entries it was in force for remain.
    const long = activation(buildRecordPolicy({ period: "P90D" }), "long");
    const ledger = make();
    ledger.append(long.record, day(0), long.digest);
    for (const [record, days] of [
      [talk("a"), 0],
      [talk("a"), 0],
      [talk("b"), 50],
      [talk("b"), 50],
      [talk("b"), 50],
      [talk("c"), 60],
    ] as Row[])
      ledger.append(record, day(days), long.digest);
    ledger.keepByPolicy(policy);
    const first = required(ledger.prepareRemoval(day(90)));
    expect(first.through.seq).toBe(3);
    first.remove();
    expect(ledger.entries().some(({ record }) => record.type === "implementation-statement")).toBe(
      false,
    );
    expect(ledger.prepareRemoval(day(139))).toBeUndefined();
    expect(required(ledger.prepareRemoval(day(140))).through.seq).toBe(6);
  });

  it("keeps the policy in the kept point when a later statement leaves it out", () => {
    const ledger = make();
    const first = activation(policy, "1");
    const second = activation(undefined, "2");
    const third = activation(undefined, "3");
    ledger.append(first.record, day(0), first.digest);
    for (const name of ["a", "a"]) ledger.append(talk(name), day(0), first.digest);
    ledger.append(second.record, day(1), second.digest);
    for (const name of ["b", "b", "c", "c", "c"]) ledger.append(talk(name), day(1), second.digest);
    ledger.append(third.record, day(1), third.digest);
    ledger.append(
      { type: "agreement", id: "urn:test:a", conversation: conversation("d") } as LedgerRecord,
      day(1),
      third.digest,
    );
    ledger.append(talk("d"), day(1), third.digest);
    const removal = required(ledger.prepareRemoval(day(31)));
    // The second statement is among the entries removed, and states no policy.
    expect(removal.through.seq).toBe(9);
    removal.remove();
    expect(keptPoint(ledger.entries())?.activation?.record.digest).toBe(second.digest);
    expect(ledger.statesRecordPolicy()).toBe(true);
    expect(ledger.statedRecordPolicy()).toEqual(policy);
    const [checkpoint] = ledger
      .entries()
      .filter(({ record }) => record.type === "ledger-checkpoint");
    expect(checkpoint?.record.recordPolicy).toEqual(policy);
    // A further removal carries it on, and the agreement is still held.
    ledger.append(talk("e"), day(32), third.digest);
    expect(ledger.prepareRemoval(day(4000))).toBeUndefined();
    ledger.append(
      {
        type: "agreement-ended",
        agreement: "urn:test:a",
        conversation: conversation("d"),
      } as LedgerRecord,
      day(40),
      third.digest,
    );
    for (let i = 0; i < 4; i++) ledger.append(talk("f"), day(80), third.digest);
    required(ledger.prepareRemoval(day(80))).remove();
    expect(ledger.statedRecordPolicy()).toEqual(policy);
  });

  it("states the ends of agreements once for each removal, and only while they are needed", () => {
    const agreement = (i: number) => `urn:test:agreement:${i}`;
    const about = (type: string, i: number, days: number): Row => [
      type === "agreement"
        ? { type, id: agreement(i), conversation: conversation(`${i}`) }
        : { type, agreement: agreement(i), conversation: conversation(`${i}`) },
      days,
    ];
    const many = Array.from({ length: 9 }, (_, i) => i);
    const { ledger } = kept([
      ...many.map((i) => about("agreement", i, 1)),
      ...many.map((i) => about("agreement-ended", i, 2)),
      ...many.map((i): Row => [closing(`${i}`), 2]),
      ...many.map((i): Row => [{ type: "item-received", agreement: agreement(i) }, 31]),
      [talk("z"), 31],
      [talk("z"), 32],
    ]);
    const first = required(ledger.prepareRemoval(day(40)));
    expect(first.segments).toBeGreaterThan(4);
    const lists = () =>
      ledger
        .entries()
        .filter(({ record }) => record.type === "ledger-checkpoint")
        .map(({ record }) => Object.keys(record.endedAgreements ?? {}).length);
    expect(lists()).toEqual([...Array(first.segments - 1).fill(0), 9]);
    // Stopped before anything was deleted, nothing is lost, and a later one finds them.
    expect(recordPeriods(ledger.entries(), policy).some(({ heldBy }) => heldBy)).toBe(false);
    first.remove();
    expect(recordPeriods(ledger.entries(), policy).some(({ heldBy }) => heldBy)).toBe(false);
    ledger.append(talk("y"), day(41));
    // Two of these go. The kept point still in the record has the ends, so none is repeated.
    const second = required(ledger.prepareRemoval(day(63)));
    second.remove();
    expect(lists().filter(Boolean)).toEqual([9]);
    expect(recordPeriods(ledger.entries(), policy).some(({ heldBy }) => heldBy)).toBe(false);
    expect(verifyLedger(ledger.entries()).ok).toBe(true);
  });

  it("lets a later entry name an agreement whose own entries were removed", () => {
    const termsDigest = digestOf("terms");
    const agreement = "urn:test:agreement";
    const a = conversation("a");
    const { ledger } = kept([
      [{ type: "agreement", id: agreement, conversation: a, termsDigest }, 1],
      [{ type: "agreement-ended", agreement, conversation: a }, 5],
      [closing("a"), 5],
      [{ type: "payment-receipt-recorded", agreement: termsDigest }, 34],
      [{ type: "item-received", agreement }, 34],
      [talk("b"), 34],
    ]);
    const first = required(ledger.prepareRemoval(day(40)));
    expect(first.through.seq).toBe(3);
    first.remove();
    const [checkpoint] = ledger
      .entries()
      .filter(({ record }) => record.type === "ledger-checkpoint");
    expect(checkpoint?.record.endedAgreements).toEqual({
      [termsDigest]: day(5),
      [agreement]: day(5),
    });
    expect(ledger.prepareRemoval(day(63))).toBeUndefined();
    const second = required(ledger.prepareRemoval(day(64)));
    expect(second.through.seq).toBe(6);
    second.remove();
    // Nothing left names it, so the next kept point doesn't either.
    expect(
      ledger.entries().findLast(({ record }) => record.type === "ledger-checkpoint")?.record,
    ).not.toHaveProperty("endedAgreements");
    // An altered end is noticed, since the checkpoint is an entry like any other.
    const forged = structuredClone(ledger.entries()) as LedgerEntry[];
    const target = required(forged.find(({ record }) => record.type === "ledger-checkpoint"));
    (target.record as Record<string, unknown>).endedAgreements = { [agreement]: day(1) };
    expect(verifyLedger(forged).ok).toBe(false);
  });

  it("finds the terms of an agreement whose formation was removed before its end", () => {
    const termsDigest = digestOf("terms");
    const agreement = "urn:test:agreement";
    const a = conversation("a");
    const { ledger } = kept([
      [{ type: "agreement", id: agreement, conversation: a, termsDigest }, 1],
      [talk("a"), 1],
      [{ type: "agreement-ended", agreement, conversation: a }, 5],
      [closing("a"), 5],
      [{ type: "payment-receipt-recorded", agreement: termsDigest }, 6],
    ]);
    required(ledger.prepareRemoval(day(35))).remove();
    expect(ledger.entries()[0]?.record.type).toBe("agreement-ended");
    expect(recordPeriods(ledger.entries(), policy)[2]).toMatchObject({
      seq: 6,
      ends: START + 36 * DAY,
    });
    expect(recordPeriods(ledger.entries(), policy)[2]?.heldBy).toBeUndefined();
    expect(
      recordPeriods(
        ledger.entries().filter(({ record }) => record.type !== "ledger-checkpoint"),
        policy,
      )[2]?.heldBy,
    ).toBe("agreement");
  });

  it("removes nothing when a time in the record can't be read, or is later than now", () => {
    for (const at of ["not a time", day(500)]) {
      const { ledger, digest } = kept();
      // A file ledger refuses to write a time that can't be read.
      if (at === "not a time" && ledger instanceof FileLedger) continue;
      ledger.append({ type: "recovery" }, at, digest);
      expect(ledger.prepareRemoval(day(400))).toBeUndefined();
      expect(ledger.entries()[0]?.seq).toBe(1);
    }
  });

  it("needs a policy, and the statement in force", () => {
    const { ledger } = fill(make(), rows, null);
    expect(ledger.statesRecordPolicy()).toBe(false);
    expect(() => ledger.prepareRemoval(day(400))).toThrow("not kept under a record policy");
    expect(() => ledger.keepByPolicy({ ...policy, period: "P1D" })).toThrow("at least 30 days");
    expect(() => ledger.prepareRemoval(day(400))).toThrow("not kept under a record policy");
    ledger.keepByPolicy(policy);
    expect(() => ledger.prepareRemoval(day(400), digestOf("another"))).toThrow(
      "activation interval",
    );
  });
});

describe("an altered kept point", () => {
  function removed() {
    const { ledger, digest } = fill(new MemoryLedger({ segmentMaxEntries: 3 }), [
      [talk("a"), 1],
      [closing("a"), 1],
      [talk("b"), 40],
    ]);
    ledger.keepByPolicy(policy);
    required(ledger.prepareRemoval(day(40), digest)).remove();
    return { entries: structuredClone(ledger.entries()) as LedgerEntry[], digest };
  }

  it("fails when a member of the checkpoint is changed", () => {
    const { entries } = removed();
    const index = entries.findIndex(({ record }) => record.type === "ledger-checkpoint");
    expect(verifyLedger(entries).ok).toBe(true);
    for (const change of [
      { lastPrunedSeq: 2 },
      { lastPrunedHash: digestOf("x") },
      { statement: digestOf("x") },
      { implementation: undefined },
      { witnessReceipts: ["x"] },
    ]) {
      const altered = structuredClone(entries);
      const target = required(altered[index]);
      altered[index] = { ...target, record: { ...target.record, ...change } };
      expect(verifyLedger(altered).ok).toBe(false);
    }
  });

  it("fails when the checkpoint is sealed with a kept statement its activation doesn't show", () => {
    const { entries } = removed();
    const [first] = entries;
    const checkpoint = required(entries.find(({ record }) => record.type === "ledger-checkpoint"));
    for (const [change, problem] of [
      [{ statement: digestOf("x") }, "kept statement digest differs from the kept activation"],
      [{ implementation: undefined }, "kept statement digest differs from the kept activation"],
      [{ implementation: { seq: 1 } }, "invalid checkpointed implementation activation"],
      [{ lastPrunedHash: digestOf("x") }, "missing prefix without a checkpoint"],
    ] as const) {
      // The writer seals each of these itself. The chain check catches a kept point whose own
      // parts disagree, and nothing more: the next test shows what it can't catch.
      const forged = new MemoryLedger();
      const entry = forged.append({ ...checkpoint.record, ...change }, day(41), first?.statement);
      expect(verifyLedger([required(first), entry])).toMatchObject({ ok: false, problem });
    }
  });

  it("does not show that the period was kept, or who signed the kept activation", () => {
    // A writer can delete at once and seal a kept point to match, with an activation that
    // nobody signed. That needs the signature check of AC-14 and an earlier witness receipt.
    const { ledger, digest } = fill(new MemoryLedger(), [
      [talk("a"), 0],
      [talk("a"), 0],
    ]);
    const [first, , last] = ledger.entries();
    ledger.append(
      {
        type: "ledger-checkpoint",
        prunedSegments: ["segment-1"],
        lastPrunedSeq: 2,
        lastPrunedHash: required(last).prev,
        note: "entries removed at the end of their period under the record policy",
        implementation: first,
        statement: digest,
        witnessReceipts: [],
      } as unknown as LedgerRecord,
      day(0),
    );
    expect(verifyLedger(ledger.entries().slice(2))).toMatchObject({ ok: true });
  });

  it("is the last one written when two name the same point", () => {
    const { ledger, digest } = fill(new MemoryLedger({ segmentMaxEntries: 3 }), [
      [talk("a"), 1],
      [closing("a"), 1],
      [talk("b"), 40],
    ]);
    ledger.keepByPolicy(policy);
    // Interrupted before anything was deleted.
    required(ledger.prepareRemoval(day(40), digest));
    const boundary = required(ledger.entries()[2]);
    const receipt = `e30.${Buffer.from(
      JSON.stringify({ seq: boundary.seq, hash: boundary.hash }),
    ).toString("base64url")}.c2ln`;
    const held = { type: "witness-receipt-held", receipt } as LedgerRecord;
    // The kept point takes a receipt only from the gate's own entry.
    const asked = { ...held, receipt: `${receipt}x`, producer: "core" } as LedgerRecord;
    ledger.append(asked, day(40), digest);
    ledger.append(held, day(40), digest);
    required(ledger.prepareRemoval(day(40), digest)).remove();
    expect(keptPoint(ledger.entries())?.witnessReceipts).toEqual([receipt]);
  });

  it("fails when an entry is missing from the middle", () => {
    const { ledger } = fill(new MemoryLedger(), [
      [talk("a"), 1],
      [talk("a"), 1],
      [talk("a"), 1],
    ]);
    const entries = [...ledger.entries()];
    entries.splice(1, 1);
    expect(verifyLedger(entries)).toMatchObject({ ok: false, problem: "sequence gap" });
  });

  it("does not reload in place of the entries that were removed", () => {
    const { entries } = removed();
    const last = required(entries.at(-1));
    const head = { seq: last.seq, hash: last.hash };
    const reloaded = MemoryLedger.from(entries, { expectedHead: head, segmentMaxEntries: 3 });
    expect(reloaded.entries()).toEqual(entries);
    expect(reloaded.entriesSince({ seq: 3, hash: required(entries[0]).prev })).toEqual(entries);
    expect(() => reloaded.entriesSince({ seq: 2, hash: digestOf("x") })).toThrow(
      "not on this ledger",
    );
    expect(() => MemoryLedger.from(entries.slice(0, 1), { expectedHead: head })).toThrow(
      "missing prefix without a checkpoint",
    );
  });
});

describe("the segments that may be removed", () => {
  const { ledger } = fill(new MemoryLedger(), [
    [talk("a"), 1],
    [talk("b"), 1],
    [talk("c"), 1],
  ]);
  const entries = ledger.entries();
  const point = (index: number) => {
    const { seq, hash } = required(entries[index]);
    return { seq, hash };
  };

  it("end at points that are on the chain", () => {
    const expired = (boundaries: LedgerHead[]) =>
      expiredSegments(entries, boundaries, policy, day(400));
    expect(expired([point(0), point(2)])).toEqual([point(0), point(2)]);
    expect(expired([{ ...point(0), hash: point(1).hash }, point(2)])).toEqual([]);
    expect(expired([point(0), { ...point(2), hash: point(1).hash }])).toEqual([point(0)]);
    expect(expired([{ ...point(3), seq: 99 }])).toEqual([]);
    // A segment holds at least one entry.
    expect(expired([point(0), point(0), point(2)])).toEqual([point(0)]);
  });
});

describe("a file ledger whose agent published a policy", () => {
  const many: Row[] = Array.from({ length: 12 }, (_, i) => [talk(`c${i}`), i * 100]);
  const bounds = { segmentMaxEntries: 2, maxSegments: 1 };

  it("is never pruned by count, even by a writer opened without the policy", () => {
    const withPolicy = fill(new FileLedger(ledgerPath(), bounds), many);
    expect(withPolicy.ledger.entries()).toHaveLength(13);
    expect(withPolicy.ledger.segments()).toHaveLength(6);
    const configured = new FileLedger(ledgerPath(), bounds);
    configured.keepByPolicy(policy);
    fill(configured, many, null);
    expect(configured.entries()).toHaveLength(13);
    expect(configured.preparePruning(day(5000))).toBeUndefined();
  });

  it("is not read again for each entry when opened without the policy", () => {
    const path = ledgerPath();
    fill(new FileLedger(path, bounds), many);
    const reopened = new FileLedger(path, bounds);
    const reads = vi.spyOn(reopened, "entries");
    for (let i = 0; i < 20; i++) reopened.append(talk("late"), day(5000));
    for (let i = 0; i < 20; i++) expect(reopened.preparePruning(day(5000))).toBeUndefined();
    expect(reads.mock.calls.length).toBeLessThanOrEqual(1);
    expect(reopened.entries()[0]?.seq).toBe(1);
  });

  it("is not pruned by count when only the kept point still shows the policy", () => {
    const path = ledgerPath();
    const { ledger } = fill(new FileLedger(path, bounds), many.slice(0, 2));
    required(ledger.prepareRemoval(day(130))).remove();
    expect(ledger.entries().some(({ record }) => record.type === "implementation-statement")).toBe(
      false,
    );
    const reopened = new FileLedger(path, bounds);
    const [first] = reopened.entries();
    for (let i = 0; i < 10; i++) reopened.append(talk("late"), day(130));
    expect(reopened.segments().length).toBeGreaterThan(bounds.maxSegments);
    expect(reopened.entries()[0]).toEqual(first);
  });

  it("notices a policy published after it was opened", () => {
    const path = ledgerPath();
    fill(new FileLedger(path, { segmentMaxEntries: 2, maxSegments: 50 }), many, null);
    const ledger = new FileLedger(path, { segmentMaxEntries: 2, maxSegments: 7 });
    const { record, digest } = activation(policy, "2");
    ledger.append(record, day(1200), digest);
    for (let i = 0; i < 10; i++) ledger.append(talk("late"), day(1201), digest);
    expect(ledger.entries()[0]?.seq).toBe(1);
  });

  it("still prunes by count, with the same checkpoint, when no policy was published", () => {
    const { record, digest } = activation();
    const ledger = new FileLedger(ledgerPath(), bounds);
    ledger.append(record, day(0), digest);
    for (const [row, days] of many) ledger.append(row, day(days), digest);
    expect(ledger.segments()).toHaveLength(1);
    const checkpoint = ledger.entries().find((entry) => entry.record.type === "ledger-checkpoint");
    expect(Object.keys(required(checkpoint).record)).toEqual([
      "type",
      "prunedSegments",
      "lastPrunedSeq",
      "lastPrunedHash",
      "note",
      "implementation",
    ]);
  });

  it("leaves a verifiable record when removal is interrupted, and finishes it later", () => {
    const path = ledgerPath();
    const { ledger, digest } = fill(new FileLedger(path, bounds), many.slice(0, 4));
    ledger.keepByPolicy(policy);
    const [first] = ledger.segments();
    ledger.prepareRemoval(day(2000), digest);
    // Stopped after the first deletion of two.
    rmSync(required(first));
    const reopened = new FileLedger(path, bounds);
    reopened.keepByPolicy(policy);
    expect(verifyLedgerAtHead(reopened.entries(), reopened.head()).ok).toBe(true);
    expect(keptPoint(reopened.entries())?.point.seq).toBe(2);
    required(reopened.prepareRemoval(day(2000), digest)).remove();
    expect(keptPoint(reopened.entries())?.point.seq).toBeGreaterThanOrEqual(4);
    expect(verifyLedgerAtHead(reopened.entries(), reopened.head()).ok).toBe(true);
    expect(existsSync(required(first))).toBe(false);
  });

  it("sets aside the entries recovery takes off the chain, and only under a policy", () => {
    for (const stated of [policy, undefined]) {
      const path = ledgerPath();
      const { record, digest } = activation(stated);
      const ledger = new FileLedger(path);
      ledger.append(record, day(0), digest);
      const head = ledger.append(talk("a"), day(1), digest);
      const lost = [
        ledger.append(talk("a"), day(2), digest),
        ledger.append(talk("b"), day(3), digest),
      ];
      const reopened = new FileLedger(path);
      reopened.recoverUncommittedSuffix({ seq: head.seq, hash: head.hash });
      expect(reopened.entries()).toHaveLength(2);
      const aside = readdirSync(join(path, "..")).filter((name) => name.includes(".uncommitted-"));
      expect(aside).toHaveLength(stated ? 1 : 0);
      for (const name of aside) expect(readLedgerSegment(join(path, "..", name))).toEqual(lost);
    }
  });
});
