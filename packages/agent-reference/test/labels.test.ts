// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29o)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-36)
// AUTHORED-BY Codex GPT-6 (Brief 60-38f)
// AUTHORED-BY Claude Opus 5.6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { existsSync, readFileSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { availableAdapters } from "../src/derive/adapters/index.js";
import { SPARQ_ZK_RESULT } from "../src/derive/adapters/sparq-zk-result.js";
import { LabelIndex } from "../src/model/labels.js";
import type { TraceFile } from "../src/trace/types.js";
import { missingResultProof, resultProofPaths } from "./helpers/sparq-paths.js";

it("uses ontology and profile RDF labels and retains each replaced identifier as a reference", () => {
  const labels = new LabelIndex();
  labels.add("urn:test:operation", "Read the balance");
  labels.add("urn:test:party", "The fictional bank");
  const event = labels.annotations(
    {
      part: "outbound-gate",
      kind: "check",
      caption: "Use urn:test:operation: with urn:test:party.",
      rule: { id: "urn:test:rule", text: "https://w3id.org/jeswr/awp#Message" },
    },
    "fixed-vocabulary",
  );
  expect(event.caption).toBe("Use Read the balance: with The fictional bank.");
  expect(event.rule).toEqual({ id: "urn:test:rule", text: "Message" });
  expect(event.refs?.map((ref) => ref.id)).toEqual([
    "urn:test:operation",
    "urn:test:party",
    "https://w3id.org/jeswr/awp#Message",
  ]);
});

it("keeps generated captions and rule explanations free of identifiers in every produced scenario trace", async () => {
  const root = join(import.meta.dirname, "..");
  const manifest = JSON.parse(readFileSync(join(root, "scenario-runs.json"), "utf8")) as {
    paths: {
      scenario: string;
      path: string;
      trace?: string;
      status: string;
      reason?: string;
      configuration?: string;
    }[];
  };
  let traces = 0;
  for (const path of manifest.paths) {
    if (!path.trace) continue;
    traces++;
    const trace = JSON.parse(readFileSync(join(root, "traces", path.trace), "utf8")) as TraceFile;
    for (const event of trace.events) {
      expect(event.caption, `${path.trace} event ${event.seq}`).not.toMatch(
        /https?:\/\/|urn:|\b[A-Za-z][\w-]*\.[A-Za-z][\w.-]*\b|[a-z][A-Z]/,
      );
      expect(event.rule?.text ?? "", `${path.trace} event ${event.seq}`).not.toMatch(
        /https?:\/\/|urn:/,
      );
    }
  }
  const baseline = manifest.paths.filter((path) => !path.configuration);
  const alternatives = manifest.paths.filter((path) => path.configuration);
  const registry = await availableAdapters();
  // A checkout includes the proof recordings even when the local adapter is absent.
  // A fresh adapter-free build removes those files and reports the five paths blocked.
  const proofRecordings = resultProofPaths.filter((entry) => {
    const [scenario, path] = entry.split("/");
    const stem = path === "main" ? scenario : `${scenario}--${path}`;
    return existsSync(join(root, "traces", `${stem}--baseline.json`));
  });
  const hasProofRuns =
    registry.proofSystems.has(SPARQ_ZK_RESULT.method) ||
    proofRecordings.length === resultProofPaths.length;
  if (!hasProofRuns) expect(proofRecordings).toEqual([]);
  const missingPaths = hasProofRuns ? [] : resultProofPaths;
  const blocked = manifest.paths.filter((path) => path.status === "blocked");
  expect(
    blocked
      .filter((path) => path.reason === missingResultProof)
      .map((path) => `${path.scenario}/${path.path}`)
      .sort(),
  ).toEqual(missingPaths);
  expect(blocked.map((path) => `${path.scenario}/${path.path}`).sort()).toEqual(
    [
      "degree-recognition/main",
      "insurance-quote/main",
      "recycled-content/main",
      "recycled-content/supplier-below-threshold",
      "trial-eligibility/main",
      ...missingPaths,
    ].sort(),
  );
  // Brief 60-03 adds five runnable scenarios in baseline and data integrity, ten runs in all;
  // brief 60-09 adds the mortgage-core transport-direct-http-live run; brief 60-11 adds the
  // mortgage-main step-down-refused run. Brief 60-14 adds five named mortgage baseline paths.
  // Brief 60-28 adds two mortgage deposit branches; brief 60-36 adds three refusal scenarios
  // (7 envelope, 4 fee and 3 approval baseline paths), then 11 more refusal paths. Brief 60-38
  // and its follow-ups add seven baseline and four email paths. Brief 60-29 adds one payroll
  // query branch. Brief 60-43 adds two named-approver baseline paths. The nine scenarios of
  // test/example-runs.test.ts add thirteen baseline and seven configured paths. The record policy
  // of `local-ledger` 0.2 adds one baseline path, and the
  // signed mandate status answer adds seven.
  expect(manifest.paths).toHaveLength(369);
  expect(traces).toBe(364 - missingPaths.length);
  expect(baseline.filter((path) => path.status === "runs")).toHaveLength(236 - missingPaths.length);
  expect(baseline.filter((path) => path.status === "disagrees")).toEqual([]);
  expect(baseline.filter((path) => path.status === "blocked")).toHaveLength(
    5 + missingPaths.length,
  );
  expect(alternatives).toHaveLength(128);
  expect(alternatives.filter((path) => path.status === "runs")).toHaveLength(128);
  expect(alternatives.filter((path) => path.status === "disagrees")).toEqual([]);
  expect(
    alternatives.find(
      (path) =>
        path.scenario === "mortgage-main" &&
        path.path === "a2a-task-state-lies" &&
        path.configuration === "transport-a2a",
    ),
  ).toMatchObject({
    notReached: [expect.objectContaining({ seq: 131 }), expect.objectContaining({ seq: 153 })],
  });
  expect(blocked.every((path) => !path.trace)).toBe(true);
  expect(alternatives.filter((path) => path.configuration?.startsWith("transport-"))).toHaveLength(
    20,
  );
  expect(
    alternatives.filter((path) => path.configuration === "authenticity-data-integrity"),
  ).toHaveLength(11);
});

it("preserves exact original content in principal review even when it contains a URI", () => {
  const labels = new LabelIndex();
  const text = '<svg xmlns="http://www.w3.org/2000/svg">Original drawing</svg>';
  const event = labels.annotations(
    {
      part: "principal",
      kind: "ask-principal",
      caption: "Review the original.",
      chat: { who: "agent", text },
    },
    "fixed-vocabulary",
  );
  expect(event.chat?.text).toBe(text);
});

it("builds captions from words without dotted identifiers or camel case", () => {
  const labels = new LabelIndex();
  const caption = labels.annotations(
    {
      part: "inbound-gate",
      kind: "check",
      caption: "The lender's mortgage.product statement uses originalDigest from urn:test:source.",
    },
    "fixed-vocabulary",
  ).caption;
  expect(caption).toContain("mortgage product");
  expect(caption).toContain("original Digest");
  expect(caption).not.toMatch(/urn:|\b[a-zA-Z]+\.[a-zA-Z]+\b|[a-z][A-Z]/);
});
it("renders generated trust questions and lookup paths as words while retaining exact references", () => {
  const labels = new LabelIndex();
  labels.add("urn:source", "The fictional source");
  const result = labels.annotations(
    {
      part: "inbound-gate",
      kind: "check",
      caption: "The lookup is recorded.",
      resolution: {
        question: "Does urn:source cover mortgage.product?",
        answer: "Accepted for mortgage.product only.",
        path: [
          {
            at: "The principal’s list",
            kind: "own-list",
            says: "urn:source is accepted for mortgage.product.",
          },
        ],
      },
    },
    "fixed-vocabulary",
  );
  expect(result.resolution?.question).toBe("Does The fictional source cover mortgage product?");
  expect(result.resolution?.answer).toBe("Accepted for mortgage product only.");
  expect(result.resolution?.path[0]?.says).not.toMatch(/urn:|mortgage\.product/);
  expect(result.refs?.some((ref) => ref.id === "urn:source")).toBe(true);
});
