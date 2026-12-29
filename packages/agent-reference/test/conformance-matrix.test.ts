// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-36)
// AUTHORED-BY Claude Fable 5.2 (Brief 60-45)
import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";
import { expect, it } from "vitest";
import { CORE_REASON_CODES } from "../src/core/types.js";
import { contextReasonOf, recordWait, type TraceFile } from "../src/trace/types.js";

const packageRoot = join(import.meta.dirname, "..");
const specRoot = join(packageRoot, "../../docs/specs/agent");
const documents = [
  "01-core",
  "02-reference-architecture",
  "04-unstructured-content",
  "06-decision-semantics",
  "10-transport",
  "11-data-access",
  "12-identity",
  "13-shared-meaning",
  "14-delegated-authority",
  "15-authenticity",
  "16-trust-framework",
  "16b-reliance",
  "17-usage-control",
  "18-commitments",
  "19-accountability",
  "20-baseline",
  "40-conformance",
];
const proseReplyClauses = new Set(["UNS-1", "UNS-13a"]);
const statuses = ["met", "partly", "not-met", "document-only", "blocked"] as const;
type Status = (typeof statuses)[number];

interface Row {
  id: string;
  status: Status;
  code: string[];
  tests: string[];
  traces: string[];
  reasons: string[];
  note: string;
  bead?: string;
  blockedOn?: string;
}

interface Matrix {
  "x-authored-by": string;
  schema: string;
  document: string;
  requirements: Row[];
}

// Work packages 2 and later remove entries as the engine gains producers.
const unproduced = new Set([
  "form-not-available",
  "insufficient-scope",
  "partial-result",
  "rule-unbounded",
  "unsupported-kind",
]);
const registry = new Set<string>(CORE_REASON_CODES);
const matrices = new Map<string, Matrix>();
for (const document of documents) {
  const path = join(packageRoot, "conformance", `${document}.json`);
  if (existsSync(path)) matrices.set(document, JSON.parse(readFileSync(path, "utf8")));
}

function checkPaths(paths: string[], directory: string, label: string) {
  expect(Array.isArray(paths), label).toBe(true);
  for (const path of paths) {
    expect(path, label).toMatch(/^[\w.-]+(?:\/[\w.-]+)*$/);
    expect(path.split("/"), label).not.toContain("..");
    expect(path.split("/"), label).not.toContain(".");
    expect(path.startsWith(`${directory}/`), `${label}: ${path}`).toBe(true);
    expect(
      statSync(join(packageRoot, path), { throwIfNoEntry: false })?.isFile(),
      `${label}: ${path}`,
    ).toBe(true);
  }
}

const outlineReasons = new Map<string, Set<string>>();
type OutlineEntry = { reason?: string };

function reasonsIn(trace: string) {
  const cached = outlineReasons.get(trace);
  if (cached) return cached;
  const path = join(packageRoot, "outlines", trace);
  const outline: OutlineEntry[] | { entries: OutlineEntry[] } = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : [];
  const entries = Array.isArray(outline) ? outline : outline.entries;
  const reasons = new Set(entries.flatMap(({ reason }) => (reason ? [reason] : [])));
  outlineReasons.set(trace, reasons);
  return reasons;
}

type Events = TraceFile["events"];

/** The action's own result: recorded after the same agent released the effect of that action. */
const showsResult = (reason: string) => (events: Events) =>
  events.some(
    (result) =>
      result.part === "record" &&
      result.kind === "record" &&
      result.reason === reason &&
      result.actionDigest !== undefined &&
      events.some(
        (release) =>
          release.seq < result.seq &&
          release.part === "outbound-gate" &&
          release.kind === "decision" &&
          release.outcome === "go" &&
          release.effectRelease === true &&
          release.agent === result.agent &&
          release.actionDigest === result.actionDigest,
      ),
  );

/** A gate run that waited for the record without a decision, then a new run that ends in go. */
const showsWait = (events: Events) =>
  events.some((wait) => {
    if (!recordWait(wait) || wait.gateRun === undefined) return false;
    const decisions = events.filter(
      ({ agent, part, kind }) =>
        agent === wait.agent && part === "outbound-gate" && kind === "decision",
    );
    const next = decisions.find(({ seq }) => seq > wait.seq);
    return (
      !decisions.some(({ gateRun }) => gateRun === wait.gateRun) &&
      next?.gateRun !== undefined &&
      next.gateRun > wait.gateRun &&
      next.outcome === "go"
    );
  });

/** An admitted description, then the refusal that names it, then nothing sent. */
const showsSelectionMismatch = (events: Events) =>
  events.some(
    (refusal) =>
      refusal.part === "record" &&
      refusal.kind === "record" &&
      refusal.reason === "unsupported-configuration" &&
      refusal.messageId !== undefined &&
      events.some(
        (arrival) =>
          arrival.kind === "message-in" &&
          arrival.agent === refusal.agent &&
          arrival.messageId === refusal.messageId &&
          arrival.packet?.kind === "description" &&
          events.some(
            (admission) =>
              admission.seq > arrival.seq &&
              admission.seq < refusal.seq &&
              admission.part === "inbound-gate" &&
              admission.outcome === "admit" &&
              admission.agent === refusal.agent &&
              admission.messageId === arrival.messageId,
          ) &&
          !events.some(
            (sent) =>
              sent.kind === "message-out" && sent.agent === refusal.agent && sent.seq > arrival.seq,
          ),
      ),
  );

// Outlines hold only what gates decide. These clauses are about something else, so the whole
// recording must show it, and a gate decision with the same code does not count.
const outsideGates: Record<string, Record<string, (events: Events) => boolean>> = {
  "CORE-OUT-9": {
    "execution-failed": showsResult("execution-failed"),
    "result-uncertain": showsResult("result-uncertain"),
    "record-unavailable": showsWait,
  },
  "CORE-OUT-9a": { "record-unavailable": showsWait },
  "BL-8": { "unsupported-configuration": showsSelectionMismatch },
};

const eventsOf = (trace: string) =>
  (JSON.parse(readFileSync(join(packageRoot, "traces", trace), "utf8")) as TraceFile).events;

function showsReason(id: string, trace: string, reason: string) {
  const shows = outsideGates[id]?.[reason];
  if (shows) return shows(eventsOf(trace));
  const contextReason = contextReasonOf(reason);
  if (contextReason === reason) return reasonsIn(trace).has(reason);
  return (
    contextReason !== undefined &&
    reasonsIn(trace).has(contextReason) &&
    eventsOf(trace).some(
      (event) => event.reason === reason && event.contextReason === contextReason,
    )
  );
}

// The title and indented continuation lines belong to the same numbered clause.
const numberedClause = /^- \*\*([A-Z][\w-]*-\d+[a-z]?)\.(.*(?:\n[ \t]+[^\n]*)*)/gm;
const gateClause = /^(?:CORE-(?:C|IN|OUT)-|CM-1[0-5]$)/;
const aboutGateBehavior =
  /\b(?:checks?|verdicts?|outcomes?|decisions?|reason[ -]codes?|verif\w*|refus\w*|admit\w*|indeterminate|signatures?|traces?)\b/i;

it.each(documents)("%s covers the spec with valid evidence", (document) => {
  const matrix = matrices.get(document);
  if (!matrix) throw new Error(`Missing conformance/${document}.json`);
  expect(matrix.schema).toBe("agent-conformance/0.1");
  expect(matrix.document).toBe(`${document}.md`);
  expect(matrix["x-authored-by"]).toMatch(/AUTHORED-BY\s+\S/);

  const spec = readFileSync(join(specRoot, matrix.document), "utf8");
  const requirements = new Map(
    Array.from(spec.matchAll(numberedClause), ([, id, body]) => [id, body] as const).filter(
      ([id]) =>
        document !== "04-unstructured-content" || (id !== undefined && proseReplyClauses.has(id)),
    ),
  );
  expect(matrix.requirements.map(({ id }) => id).sort()).toEqual([...requirements.keys()].sort());

  const counts: Record<Status, number> = {
    met: 0,
    partly: 0,
    "not-met": 0,
    "document-only": 0,
    blocked: 0,
  };
  for (const row of matrix.requirements) {
    const label = `${document}/${row.id}`;
    expect(statuses, label).toContain(row.status);
    counts[row.status]++;
    expect(row.note, label).toMatch(/\S/);
    if (row.status === "blocked") expect(row.blockedOn, label).toMatch(/\S/);
    checkPaths(row.code, "src", label);
    checkPaths(row.tests, "test", label);
    for (const trace of row.traces) expect(trace, label).toMatch(/^[\w.-]+\.json$/);
    checkPaths(
      row.traces.map((trace) => `traces/${trace}`),
      "traces",
      label,
    );
    expect(Array.isArray(row.reasons), label).toBe(true);
    for (const reason of row.reasons)
      expect(registry.has(reason), `${label}: ${reason}`).toBe(true);

    if (row.status === "met" || row.status === "partly") {
      expect(row.code, `${label}: implementation evidence`).not.toHaveLength(0);
    }
    if (row.status === "met") {
      expect(row.tests, `${label}: test evidence`).not.toHaveLength(0);
      const clause = requirements.get(row.id) ?? "";
      if (row.reasons.length || gateClause.test(row.id) || aboutGateBehavior.test(clause)) {
        expect(row.traces, `${label}: trace evidence`).not.toHaveLength(0);
      }
      for (const reason of row.reasons) {
        expect(
          row.traces.some((trace) => showsReason(row.id, trace, reason)),
          `${label}: trace for ${reason}`,
        ).toBe(true);
      }
    }
  }
  console.info(document, counts);
});

it("accepts a result only after the release of that action by the same agent", () => {
  const release = {
    seq: 1,
    step: 1,
    agent: "agent",
    part: "outbound-gate",
    kind: "decision",
    outcome: "go",
    effectRelease: true,
    actionDigest: "sha-256:action",
    caption: "",
  } as const;
  const result = {
    ...release,
    effectRelease: undefined,
    seq: 2,
    part: "record",
    kind: "record",
    outcome: undefined,
    reason: "execution-failed",
  } as const;
  const shows = showsResult("execution-failed");
  expect(shows([release, result])).toBe(true);
  expect(shows([result])).toBe(false);
  expect(shows([{ ...release, seq: 3 }, result])).toBe(false);
  expect(shows([{ ...release, agent: "another" }, result])).toBe(false);
  expect(shows([{ ...release, actionDigest: "sha-256:other" }, result])).toBe(false);
  expect(shows([{ ...release, outcome: "stop" }, result])).toBe(false);
  // A decision that lets a message go releases no effect.
  expect(shows([{ ...release, effectRelease: undefined }, result])).toBe(false);
  // A gate decision about a missing acknowledgement is not the result of an action.
  const incident = eventsOf("incident-notice--branch-1--baseline.json");
  expect(incident.some(({ reason }) => reason === "result-uncertain")).toBe(true);
  expect(showsResult("result-uncertain")(incident)).toBe(false);
});

it("accepts a selection mismatch only after the description it refuses, and with nothing sent", () => {
  const events = eventsOf("mortgage-discovery-mismatch--baseline.json");
  expect(showsSelectionMismatch(events)).toBe(true);
  expect(showsSelectionMismatch(events.slice(-1))).toBe(false);
  expect(showsSelectionMismatch(events.filter(({ outcome }) => outcome !== "admit"))).toBe(false);
  // The refusal must name the admitted description, not another one.
  const refusal = events.find(({ reason }) => reason === "unsupported-configuration")!;
  expect(refusal.messageId).toMatch(/\S/);
  for (const messageId of ["urn:awp:message:another", undefined])
    expect(
      showsSelectionMismatch(
        events.map((event) => (event === refusal ? { ...refusal, messageId } : event)),
      ),
    ).toBe(false);
  const sent = { ...events[events.length - 1]!, seq: 1000, kind: "message-out" } as const;
  expect(showsSelectionMismatch([...events, sent])).toBe(false);
});

it("accounts for every core reason code", () => {
  const produced = new Set(
    [...matrices.values()].flatMap(({ requirements }) =>
      requirements.flatMap(({ reasons }) => reasons),
    ),
  );
  expect([...registry].filter((reason) => !produced.has(reason)).sort()).toEqual(
    [...unproduced].sort(),
  );
});

// Refusal reasons published in Briefs 60-36 and 60-36d.
const published = [
  "wrong-audience",
  "expired",
  "not-yet-valid",
  "lifetime-too-long",
  "malformed",
  "bounds-exceeded",
  "representation-expired",
  "mandate-invalid",
  "evidence-invalid",
  "conversation-closed",
  "protocol-violation",
  "unsupported-operation",
  "terms-digest-mismatch",
  "unknown-key",
  "budget-exceeded",
];

it("shows each published refusal code in at least one committed outline", () => {
  const seen = new Set(
    readdirSync(join(packageRoot, "outlines"))
      .filter((file) => file.endsWith(".json"))
      .flatMap((file) => [...reasonsIn(file)]),
  );
  expect(published.filter((reason) => !seen.has(reason))).toEqual([]);
});
