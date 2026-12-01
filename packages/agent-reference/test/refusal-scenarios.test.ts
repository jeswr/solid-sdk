// AUTHORED-BY Claude Opus 5.5 (Brief 60-36)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { describe, expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import type { TraceEvent } from "../src/trace/types.js";

const root = join(import.meta.dirname, "..");

interface Expected {
  agent: string;
  part: "inbound-gate" | "outbound-gate";
  outcome: "refuse" | "stop";
  check?: string;
  reason: string;
}

const inbound = (agent: string, check: string | undefined, reason: string): Expected => ({
  agent,
  part: "inbound-gate",
  outcome: "refuse",
  ...(check ? { check } : {}),
  reason,
});
const outbound = (agent: string, check: string, reason: string): Expected => ({
  agent,
  part: "outbound-gate",
  outcome: "stop",
  check,
  reason,
});

// Published refusals from Briefs 60-36 and 60-36d.
const table: Record<string, Record<string, Expected>> = {
  "mortgage-envelope-refusals": {
    "wrong-audience": inbound("lender", "integrity", "wrong-audience"),
    expired: inbound("lender", "integrity", "expired"),
    "not-yet-valid": inbound("lender", "integrity", "not-yet-valid"),
    "lifetime-too-long": inbound("lender", "integrity", "lifetime-too-long"),
    malformed: inbound("lender", "integrity", "malformed"),
    "too-many-items": inbound("lender", "integrity", "bounds-exceeded"),
  },
  "mortgage-fee-refusals": {
    "agreement-expired": outbound("sams-agent", "P1", "expired"),
    "order-repeated": outbound("sams-agent", "P7", "replay-conflict"),
    "receipt-differs": inbound("sams-agent", "receipt", "receipt-mismatch"),
  },
  "mortgage-authority-refusals": {
    "mandate-invalid": outbound("sams-agent", "mandate", "mandate-invalid"),
    "representation-expired": inbound("lender", "authority", "representation-expired"),
  },
  "mortgage-conversation-refusals": {
    "after-close": inbound("lender", undefined, "conversation-closed"),
    "deliver-without-request": inbound("lender", undefined, "protocol-violation"),
    "operation-not-offered": inbound("lender", undefined, "unsupported-operation"),
    "refuse-of-unsent-message": inbound("lender", undefined, "protocol-violation"),
  },
  "mortgage-terms-refusals": {
    "accept-of-earlier-terms": inbound("lender", undefined, "terms-digest-mismatch"),
  },
  "mortgage-unpinned-key": {
    "unknown-key": inbound("lender", "integrity", "unknown-key"),
  },
  "mortgage-task-budget": {
    "task-budget": outbound("sams-agent", "limits-approval", "budget-exceeded"),
  },
};

// A refusal may only be answered with a reply bound to the refused message (CF-8).
const refusalReplies = new Set(["refuse", "challenge", "unsupported", "indeterminate"]);

type Node = Record<string, unknown>;
const idOf = (value: unknown): string | undefined =>
  typeof value === "string"
    ? value
    : typeof value === "object" && value !== null && typeof (value as Node).id === "string"
      ? ((value as Node).id as string)
      : undefined;

// The message ids a message names as the one it answers: `inReplyTo` and the body's `ref` (read
// from `@included` when the body is a reference).
function answered(message: Node): (string | undefined)[] {
  const included = Array.isArray(message["@included"]) ? (message["@included"] as Node[]) : [];
  const bodyId = idOf(message.body);
  const body =
    (included.find((node) => node.id === bodyId) as Node | undefined) ??
    (typeof message.body === "object" && message.body !== null ? (message.body as Node) : {});
  return [idOf(message.inReplyTo), idOf(body.ref)];
}

// Every reference a sent reply carries to the message it answers, from the wire document and
// from the signed JWS payload.
function repliedTo(event: TraceEvent): string[] {
  const jsonld = event.packet?.jsonld;
  if (!jsonld) return [];
  const message = JSON.parse(jsonld) as Node;
  const jws = (message.proof as Node | undefined)?.jws;
  const payload = typeof jws === "string" ? jws.split(".")[1] : undefined;
  const signed = payload ? (JSON.parse(Buffer.from(payload, "base64url").toString()) as Node) : {};
  return [...answered(message), ...answered(signed)].filter((id): id is string => id !== undefined);
}

describe.each(Object.keys(table))("%s", (id) => {
  it("witnesses each refusal and checks what follows it", async () => {
    const { profile, scenario } = loadCase(root, id);
    const expected = table[id] ?? {};
    expect(scenario.branches.map((branch) => branch.id).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    expect(scenario.useCase).toBe("mortgage-in-principle");
    const results = await runScenario(profile, scenario, { reportExpectationFailures: true });
    const main = results.find((result) => result.pathKind === "main");
    expect(main?.disagrees, `${id}/main`).toBe(false);
    expect(main?.trace?.configuration.id, `${id}/main`).toBe("baseline");
    expect(scenario.configurations, `${id}: additional configurations`).toEqual([]);
    for (const [branch, want] of Object.entries(expected)) {
      const label = `${id}/${branch}`;
      const result = results.find((path) => path.path === branch);
      expect(result?.disagrees, label).toBe(false);
      expect(result?.actual, label).toStrictEqual({
        outcome: want.outcome,
        ...(want.check ? { check: want.check } : {}),
        reason: want.reason,
      });
      const events: readonly TraceEvent[] = result?.trace?.events ?? [];
      const decision = events.find(
        (e) =>
          e.kind === "decision" &&
          e.agent === want.agent &&
          e.part === want.part &&
          e.outcome === want.outcome &&
          e.reason === want.reason,
      );
      expect(decision, `${label}: deciding decision`).toBeDefined();
      if (!decision) continue;
      if (want.check) {
        const check = events.find(
          (e) =>
            e.kind === "check" &&
            e.seq < decision.seq &&
            e.agent === want.agent &&
            e.part === want.part &&
            e.gateRun === decision.gateRun &&
            e.check === want.check,
        );
        expect(check, `${label}: deciding check`).toMatchObject({
          verdict: "fail",
          reason: want.reason,
        });
      } else {
        expect(decision.verdict, `${label}: refusal verdict`).toBe("fail");
      }
      // CF-8: the deciding agent stores nothing and releases no action or effect after the
      // refusal; at most it answers with a refusal bound to the refused message.
      const later = events.filter((e) => e.seq > decision.seq && e.agent === want.agent);
      expect(
        later.filter((e) => e.kind === "store"),
        `${label}: later store`,
      ).toEqual([]);
      const replies = new Set(
        later
          .filter((e) => e.kind === "message-out" && refusalReplies.has(e.packet?.kind ?? ""))
          .map((e) => e.messageId),
      );
      expect(
        later.filter(
          (e) =>
            e.kind === "decision" &&
            e.part === "outbound-gate" &&
            e.outcome === "go" &&
            !replies.has(e.messageId),
        ),
        `${label}: later release other than a refusal reply`,
      ).toEqual([]);
      const sent = later.filter((e) => e.kind === "message-out");
      if (want.reason === "unsupported-operation") {
        expect(sent, `${label}: unsupported reply`).toHaveLength(1);
        expect(sent[0]?.packet?.layers.content.raw, `${label}: peer-visible reason`).toEqual({
          ref: decision.messageId,
          reason: want.reason,
        });
      }
      for (const out of sent) {
        expect(refusalReplies.has(out.packet?.kind ?? ""), `${label}: ${out.packet?.kind}`).toBe(
          true,
        );
      }
      if (sent.length) {
        // The refused message is the one the deciding decision names, which the deciding agent
        // received before it decided.
        const refused = decision.messageId;
        expect(refused, `${label}: refused message id`).toBeDefined();
        expect(
          events.some(
            (e) =>
              e.kind === "message-in" &&
              e.seq < decision.seq &&
              e.agent === want.agent &&
              e.messageId === refused,
          ),
          `${label}: refused message received`,
        ).toBe(true);
        // Each reply names the message it answers (signed `inReplyTo`, body `ref`), and every
        // reference it carries is the refused message.
        for (const out of sent) {
          const named = repliedTo(out);
          expect(named.length, `${label}: reply ${out.messageId} names no message`).toBeGreaterThan(
            0,
          );
          expect(new Set(named), `${label}: reply ${out.messageId} names another message`).toEqual(
            new Set([refused]),
          );
        }
      }
      if (want.outcome === "stop") expect(later, `${label}: events after the stop`).toEqual([]);
    }
  }, 300_000);
});
