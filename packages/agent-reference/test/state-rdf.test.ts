// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-b)
// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers

import { parseRdfSync } from "@jeswr/fetch-rdf";
import { readFileSync } from "fs";
import { DataFactory, Store } from "n3";
import ShaclValidator from "rdf-validate-shacl";
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { GENERIC_SECTIONS, stateDataset, stateFromRdf } from "../src/model/store/state.js";
import { CONFIG_ED25519, CONFIGURATION_STEP_DOWN } from "../src/profile/configurations.js";
import { emptyState, normaliseState } from "../src/store/state.js";
import { readNQuads, writeNQuads } from "../src/wire/store-quads.js";

async function conforms(quads: ReturnType<typeof readNQuads>): Promise<boolean> {
  const shapes = parseRdfSync(
    readFileSync(new URL("../vocab/answerable-stores.shacl.ttl", import.meta.url), "utf8"),
  );
  const projection = new Store(
    [...quads].map(({ subject, predicate, object }) =>
      DataFactory.quad(subject, predicate, object),
    ),
  );
  const report = await new ShaclValidator(shapes as never).validate(projection as never);
  return report.conforms;
}

it("round-trips a populated real state across every section, including native order", async () => {
  const fixture = JSON.parse(
    readFileSync(new URL("fixtures/state-complete.json", import.meta.url), "utf8"),
  );
  const state = normaliseState(fixture.state);
  state.principalControl = { stopped: true, sequence: 1, stoppedAt: "2026-11-13T09:00:00.000Z" };
  state.senderWindows = { unattributed: [1794560400000] };
  state.taskBudgets = { "task:urn:task:fictional": { steps: 3, actions: [1794560400000] } };
  state.mandateVersions = { "urn:mandate:fictional": { version: 3, digest: digestOf("mandate") } };
  const expiresAt = "2026-11-13T10:00:00.000Z";
  state.strongestConfigurations = {
    "urn:party:fictional": { configuration: CONFIG_ED25519, lastSeenAt: expiresAt },
    "urn:party:legacy": { configuration: CONFIG_ED25519 },
  };
  state.configurationEvictions = [
    { party: "urn:party:oldest", lastSeenAt: "2026-11-10T10:00:00.000Z", at: expiresAt },
    {
      party: "urn:party:latest",
      configuration: CONFIG_ED25519,
      lastSeenAt: "2026-11-11T10:00:00.000Z",
      at: expiresAt,
    },
  ];
  state.configurationEvictionTimes = [Date.parse(expiresAt), Date.parse(expiresAt)];
  state.configurationHolds = {
    [digestOf("hold")]: {
      intent: {
        action: "use",
        target: CONFIGURATION_STEP_DOWN,
        operation: CONFIGURATION_STEP_DOWN,
        conversation: "urn:conversation:fictional",
        parameters: { party: "urn:party:fictional" },
      },
      wire: { format: "awp-jws-compact/0.1", jws: "held.fixture.bytes" },
      binding: "direct-local/0.1",
      admissionReceipt: "urn:receipt:fictional",
      settlement: true,
      settlementReplay: {
        key: '["urn:actor:fictional","urn:message:fictional"]',
        entry: {
          digest: digestOf("message"),
          documentDigest: digestOf("document"),
          senderKid: "urn:key:fictional",
          conversation: "urn:conversation:fictional",
          expiresAt,
          disposition: "rejected",
          responses: [],
        },
      },
      messageId: "urn:message:fictional",
      expiresAt,
      createdAt: "2026-11-13T09:00:00.000Z",
      prompt: "Accept this fictional configuration?",
    },
  };
  const [question] = Object.keys(state.trustHolds);
  if (!question) throw new Error("Missing held message");
  state.trustHolds[question] = {
    ...state.trustHolds[question]!,
    createdAt: "2026-11-13T11:00:00+02:00",
  };
  state.trustHolds["urn:question:no-purpose"] = { ...state.trustHolds[question]!, purpose: "" };
  state.configurationRefusals = { [digestOf("refusal")]: expiresAt };
  state.refusedApprovals = {
    "urn:approval:late": expiresAt,
    "urn:approval:other-offset": "2026-11-13T12:00:00+02:00",
  };
  for (const [section, value] of Object.entries(state))
    if (section !== "version") expect(Object.keys(value), section).not.toHaveLength(0);
  expect(Object.keys(state.ledgerAuditHead!)).not.toHaveLength(0);
  expect(state.descriptionAddresses).not.toHaveLength(0);
  const [held] = Object.values(state.precedenceHolds);
  if (!held) throw new Error("Missing held statement");
  const admittedAt = "2026-11-13T09:00:00.000Z";
  state.precedenceHolds[held.id] = { ...held, admittedAt };
  const dataset = stateDataset(state);
  expect(dataset.getObjects(null, "https://w3id.org/jeswr/awp#admittedAt", null)[0]?.value).toBe(
    admittedAt,
  );
  const quads = readNQuads(writeNQuads(dataset));
  const decoded = stateFromRdf(quads);
  expect(digestOf(decoded)).toBe(digestOf(state));
  for (const section of Object.keys(state) as (keyof typeof state)[]) {
    const expected = state[section];
    if (expected && typeof expected === "object")
      expect(Object.keys(decoded[section]!)).toEqual(Object.keys(expected));
  }
  expect(await conforms(quads)).toBe(true);
  expect(
    [...quads].every(({ subject, object, graph }) =>
      [subject, object, graph].every((term) => term.termType !== "BlankNode"),
    ),
  ).toBe(true);
});

it.each<[string, readonly string[]]>([
  ["neither", []],
  ["mandateVersions", ["mandateVersions"]],
  ["refusedApprovals", ["refusedApprovals"]],
  ["both", ["mandateVersions", "refusedApprovals"]],
])("opens a snapshot that declares only the later sections it holds (%s)", (_, held) => {
  const later = {
    mandateVersions: { "urn:mandate:fictional": { version: 3, digest: digestOf("mandate") } },
    refusedApprovals: { "urn:approval:late": "2026-11-13T10:00:00.000Z" },
  };
  const state = normaliseState({
    ...emptyState(),
    ...Object.fromEntries(Object.entries(later).filter(([section]) => held.includes(section))),
  });
  const bytes = writeNQuads(stateDataset(state));
  // A reader from before a section existed accepts only the sections it knows.
  for (const section of Object.keys(later))
    expect(bytes.includes(section), section).toBe(held.includes(section));
  expect(digestOf(stateFromRdf(readNQuads(bytes)))).toBe(digestOf(state));
});

it("keeps the generic sections at the ratchet and rejects an unclassified section", () => {
  const { sections } = JSON.parse(
    readFileSync(new URL("fixtures/state-generic-sections.json", import.meta.url), "utf8"),
  );
  expect([...GENERIC_SECTIONS].sort()).toEqual([...sections].sort());
  expect(() => stateDataset(emptyState())).not.toThrow();
  const unclassified = { ...emptyState(), addedSection: {} };
  expect(() => stateDataset(unclassified)).toThrow(/unsupported native snapshot section/i);
});

it.each([
  ["an opening time without seconds", { createdAt: "2026-11-13T09:00Z" }],
  ["an end without seconds", { expiresAt: "2026-11-13T10:00Z" }],
  ["a question with half of a character", { prompt: "\ud800" }],
])("keeps a held configuration with %s, as its shapes allow", async (_, change) => {
  const state = normaliseState({
    ...emptyState(),
    configurationHolds: {
      "urn:question:fictional": {
        wire: { format: "awp-jsonld/0.1", jsonld: "{}" },
        intent: {
          action: "use",
          operation: "urn:op:fictional",
          target: "urn:op:fictional",
          parameters: {},
          conversation: "urn:conversation:fictional",
        },
        messageId: "urn:message:fictional",
        expiresAt: "2026-11-13T10:00:00.000Z",
        ...change,
      },
    },
  });
  const quads = readNQuads(writeNQuads(stateDataset(state)));
  expect(digestOf(stateFromRdf(quads))).toBe(digestOf(state));
  expect(await conforms(quads)).toBe(true);
});
