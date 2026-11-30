// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import type { TraceEvent } from "@jeswr/agent-reference/host";
import { type ActivityChecks, type ActivityEntry, SAVED_HISTORY } from "../types.js";
import type { EngineHost } from "./host.js";

/**
 * Events saved before this load are not re-checked here, so none of them is exported as
 * evidence: every saved caption, verdict, decision or record becomes a saved-history line.
 * The principal's own chat words stay readable, marked the same way.
 */
export function traceForExport(events: readonly TraceEvent[], savedThrough: number): TraceEvent[] {
  return events.map((event) => {
    if (event.seq > savedThrough) return event;
    const { seq, step, agent, chat } = event;
    if (
      event.kind === "principal-instruction" &&
      event.part === "principal" &&
      chat?.who === "principal" &&
      typeof chat.text === "string"
    )
      return {
        seq,
        step,
        agent,
        part: "principal",
        kind: "principal-instruction",
        chat: { who: "principal", text: chat.text },
        caption: `${SAVED_HISTORY} The principal's chat message. It authorizes nothing by itself.`,
      };
    return { seq, step, agent, part: "record", kind: "record", caption: SAVED_HISTORY };
  });
}

/** Step titles saved before this load are shown as saved history in an export. */
export function stepsForExport(
  steps: Readonly<Record<number, string>>,
  savedStep: number,
): Record<number, string> {
  return Object.fromEntries(
    Object.entries(steps).map(([step, title]) => [
      step,
      Number(step) <= savedStep ? SAVED_HISTORY : title,
    ]),
  );
}

export async function compactTrace(trace: Awaited<ReturnType<EngineHost["trace"]>>) {
  const { compactTrace: compactTraceFile } = await import("@jeswr/agent-reference/host");
  return { ...compactTraceFile(trace), droppedEvents: trace.droppedEvents };
}

function property(value: unknown, key: string): unknown {
  return value && typeof value === "object" && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function paymentFacts(event: TraceEvent): unknown {
  const facts = event.settlement?.facts;
  if (property(facts, "format") !== "awp-rdf-packet/0.1") return facts;
  const jsonld = property(facts, "jsonld");
  if (typeof jsonld !== "string") return;
  try {
    return JSON.parse(jsonld) as unknown;
  } catch {
    return undefined;
  }
}

function purchaseGates(events: readonly TraceEvent[], orderRef: string | undefined) {
  if (!orderRef) return;
  const receipt = events.findLast(
    (e) =>
      e.part === "inbound-gate" &&
      e.kind === "check" &&
      e.check === "receipt" &&
      e.verdict === "pass" &&
      property(property(paymentFacts(e), "paymentAbout"), "paymentObject") === orderRef,
  );
  if (receipt?.gateRun === undefined) return;
  // The receipt check matched this payment order ID against the shopper's recorded order.
  const orderId = property(property(paymentFacts(receipt), "paymentAbout"), "id");
  if (typeof orderId !== "string") return;
  const [outbound, duplicate] = events.filter((e) => {
    if (
      e.part !== "outbound-gate" ||
      e.kind !== "decision" ||
      e.outcome !== "go" ||
      e.actionScope?.action !== "pay" ||
      e.seq >= receipt.seq
    )
      return false;
    const facts = paymentFacts(e);
    return property(facts, "id") === orderId && property(facts, "paymentObject") === orderRef;
  });
  if (!outbound || duplicate) return;
  const inbound = events.find(
    (e) =>
      e.part === "inbound-gate" &&
      e.kind === "decision" &&
      e.outcome === "admit" &&
      e.step === receipt.step &&
      e.gateRun === receipt.gateRun &&
      e.seq > receipt.seq,
  );
  if (inbound) return { outbound, inbound };
}

export type TraceLink = Pick<ActivityEntry, "filter" | "traceSeq" | "digest" | "orderRef">;

export function traceChecks(
  events: readonly TraceEvent[],
  entry: TraceLink,
  savedThrough = 0,
): ActivityChecks {
  const errand = events.filter(({ agent }) => agent === "errand");
  const purchase = entry.filter === "purchases";
  const gates = purchase ? purchaseGates(errand, entry.orderRef) : undefined;
  const question =
    entry.filter === "asked" &&
    errand.findLast((e) => e.kind === "ask-principal" && e.actionDigest === entry.digest);
  const activityDecision = (e: TraceEvent) => {
    if (e.kind !== "decision") return false;
    if (entry.traceSeq !== undefined) return e.seq === entry.traceSeq;
    if (
      question &&
      e.step === question.step &&
      e.seq < question.seq &&
      e.outcome === "ask-principal"
    )
      return (
        e.actionDigest === entry.digest ||
        (e.part === "inbound-gate" && e.reason === question.reason)
      );
    return (
      entry.filter === "shared" &&
      entry.digest !== undefined &&
      e.actionDigest === entry.digest &&
      e.outcome === "go"
    );
  };
  const decision = purchase ? gates?.outbound : errand.findLast(activityDecision);
  if (!decision) return { outbound: [], inbound: [] };
  const inbound = purchase
    ? gates?.inbound
    : errand.findLast(
        (e) =>
          e.kind === "decision" &&
          e.part === "inbound-gate" &&
          e.step === decision.step &&
          (entry.filter === "shared" || e.seq <= decision.seq),
      );
  const paymentOnly = decision.actionScope?.action === "pay" && decision.outcome === "go";
  const checksFor = (gate: TraceEvent | undefined) => {
    if (gate?.gateRun === undefined) return [];
    return errand.flatMap(({ seq, kind, step, part, gateRun, check, verdict, reason, caption }) =>
      kind === "check" &&
      check &&
      verdict &&
      reason &&
      step === gate.step &&
      part === gate.part &&
      gateRun === gate.gateRun &&
      seq < gate.seq &&
      (part !== "outbound-gate" ||
        !paymentOnly ||
        verdict !== "pass" ||
        /^P[1-8]$/.test(check) ||
        check === "receipt")
        ? [
            {
              seq,
              check,
              verdict,
              reason,
              caption,
              ...(seq <= savedThrough && verdict === "pass" ? { savedHistory: true } : {}),
            },
          ]
        : [],
    );
  };
  return {
    outbound: decision.part === "outbound-gate" ? checksFor(decision) : [],
    inbound: checksFor(inbound),
  };
}
