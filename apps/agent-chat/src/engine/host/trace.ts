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

export function compactTrace(trace: Awaited<ReturnType<EngineHost["trace"]>>) {
  return {
    ...trace,
    generated: {
      ...trace.generated,
      notice: [
        trace.generated.notice,
        "For a removed settlement, look for the first byte-identical copy in the retained events for the same actionDigest or packet identified by packet.id or messageId.",
        "A packet takes the actionDigest of its message-out when available.",
        "An inbound event without a packet ID uses the preceding message-in with the same step, agent and gateRun.",
        "A remaining unlinked copy uses the action digest when exactly one payment action has matching settlement.facts.",
        "Look at that action's earlier events for the kept copy. Distinct settlement values are kept separately.",
        "Repeated packet RDF serialisations and RDF invocation payloads keep their first byte-for-byte occurrence for the same packet.",
      ].join(" "),
    },
    events: compactTraceEvents(trace.events),
  };
}

/** Keep distinct versions and retain the first copy in the retained event window. */
function compactTraceEvents(events: readonly TraceEvent[]): TraceEvent[] {
  const payActions = new Map<string, string | null>();
  const packetActions = new Map<string, string>();
  for (const event of events) {
    if (event.actionScope?.action === "pay" && event.actionDigest && event.settlement) {
      const key = JSON.stringify(event.settlement.facts);
      const previous = payActions.get(key);
      // The same wire document can appear on a core proposal without an action digest.
      payActions.set(
        key,
        previous === undefined || previous === event.actionDigest ? event.actionDigest : null,
      );
    }
    if (event.kind === "message-out" && event.packet && event.actionDigest)
      packetActions.set(event.packet.id, event.actionDigest);
  }

  const seen = new Set<string>();
  const repeated = (field: string, scope: string | undefined, value: unknown) => {
    if (!scope || value === undefined) return false;
    const key = JSON.stringify([field, scope, value]);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  };
  const inboundPackets = new Map<string, string>();
  return events.map((event) => {
    const { packet, settlement } = event;
    const run = JSON.stringify([event.step, event.agent, event.gateRun]);
    if (event.kind === "message-in" && packet && event.gateRun !== undefined)
      inboundPackets.set(run, packet.id);
    const message =
      packet?.id ??
      event.messageId ??
      (event.part === "inbound-gate" ? inboundPackets.get(run) : undefined);
    const action =
      event.actionDigest ??
      (message && packetActions.get(message)) ??
      (settlement && payActions.get(JSON.stringify(settlement.facts)));
    let copy = event;
    if (
      settlement &&
      repeated(
        "settlement",
        action ? `action:${action}` : message && `packet:${message}`,
        settlement,
      )
    ) {
      const { settlement: _duplicate, ...rest } = copy;
      copy = rest;
    }
    if (!packet) return copy;
    const { jsonld, rdf, context, attachments, ...metadata } = packet;
    // The schema admits the RDF representation as a group, or the packet metadata alone.
    let document =
      rdf !== undefined && repeated("rdf", packet.id, { jsonld, rdf, context, attachments })
        ? metadata
        : packet;
    const { raw, ...content } = packet.layers.content;
    const body = property(raw, "body") ?? raw;
    if (
      property(property(body, "input"), "format") === "awp-rdf-packet/0.1" &&
      repeated("rdf invocation", packet.id, raw)
    ) {
      document = { ...document, layers: { ...document.layers, content } };
    }
    return { ...copy, packet: document };
  });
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
