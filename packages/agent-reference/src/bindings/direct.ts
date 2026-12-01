// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
/**
 * Direct local binding: an in-process message bus between runtimes. The wire unit is
 * serialised to JSON and back on every hop, exactly as it would be on a socket or file
 * spool, so no object identity leaks between agents. An optional interceptor lets tests
 * tamper with, duplicate, redirect or drop messages in transit.
 */
import type { Iri } from "../core/types.js";
import type { AgentRuntime, OutboundMessage, StepResult } from "../runtime/agent.js";
import type { WireMessage } from "../store/state.js";
import { carriageBytes } from "../wire/carriage.js";

export interface TraceEntry {
  readonly step: number;
  readonly from: string;
  readonly to: string;
  readonly kind: string;
  readonly messageId: Iri;
  readonly conversation: Iri;
  readonly disposition: string;
  readonly reason?: string;
  readonly phaseAfter?: string;
}

export type Interceptor = (item: {
  from: AgentRuntime;
  to: AgentRuntime;
  out: OutboundMessage;
}) => WireMessage | "drop" | { redirect: AgentRuntime; wire?: WireMessage } | undefined;

const MAX_DELIVERY_CHECKS = 8;

export class DirectBus {
  private readonly byActor = new Map<Iri, AgentRuntime>();
  private readonly origin = new Map<Iri, AgentRuntime>();
  private readonly queue: Array<{ from: AgentRuntime; out: OutboundMessage }> = [];
  readonly trace: TraceEntry[] = [];
  readonly results: StepResult[] = [];
  private step = 0;

  constructor(private readonly maxSteps = 200) {}

  register(...runtimes: AgentRuntime[]): this {
    for (const rt of runtimes) this.byActor.set(rt.identity.actor, rt);
    return this;
  }

  /** Queue the outbound messages of a step result produced by `from`. */
  send(from: AgentRuntime, result: StepResult | readonly OutboundMessage[]): this {
    const outs = Array.isArray(result) ? result : (result as StepResult).outbound;
    for (const out of outs) {
      // Replies without a channel address route to the conversation's first sender.
      // The binding does not inspect the signed message to decide whether a party is anonymous.
      if (!this.origin.has(out.conversation)) this.origin.set(out.conversation, from);
      this.queue.push({ from, out });
    }
    return this;
  }

  private route(from: AgentRuntime, out: OutboundMessage): AgentRuntime | undefined {
    if (out.toActor) return this.byActor.get(out.toActor);
    const o = this.origin.get(out.conversation);
    return o && o !== from ? o : undefined;
  }

  /** Deliver until quiescent or the step bound is reached (workflow loop bound). */
  async run(
    intercept?: Interceptor,
    beforeDelivery?: (item: Parameters<Interceptor>[0]) => PromiseLike<unknown> | boolean,
  ): Promise<{ steps: number; bounded: boolean }> {
    let steps = 0;
    while (this.queue.length > 0) {
      if (steps >= this.maxSteps) return { steps, bounded: true };
      const item = this.queue.shift();
      if (!item) break;
      let to = this.route(item.from, item.out);
      if (!to) {
        this.trace.push(this.entry(item.from, undefined, item.out, "undeliverable"));
        continue;
      }
      let wire: WireMessage = item.out.wire;
      const decision = intercept?.({ from: item.from, to, out: item.out });
      if (decision === "drop") {
        this.trace.push(this.entry(item.from, to, item.out, "dropped-in-transit"));
        continue;
      }
      if (decision && "redirect" in decision) {
        to = decision.redirect;
        if (decision.wire) wire = decision.wire;
      } else if (decision) {
        wire = decision;
      }
      if (beforeDelivery) {
        const out = wire === item.out.wire ? item.out : { ...item.out, wire };
        const hop = { from: item.from, to, out };
        let permission = beforeDelivery(hop);
        // Only a synchronous true can release the wire. A promise delays the decision.
        for (
          let checks = 1;
          typeof permission === "object" &&
          permission !== null &&
          typeof permission.then === "function";
          checks++
        ) {
          await permission;
          if (checks >= MAX_DELIVERY_CHECKS) break;
          permission = beforeDelivery(hop);
        }
        if (permission !== true) {
          this.trace.push(this.entry(item.from, to, out, "dropped-in-transit"));
          continue;
        }
      }
      steps++;
      this.step++;
      const result = await to.receive(carriageBytes(wire), {
        binding: "direct-local/0.1",
      });
      this.results.push(result);
      this.trace.push(
        this.entry(item.from, to, item.out, result.disposition, result.reason, result.phase),
      );
      this.send(to, result);
    }
    return { steps, bounded: false };
  }

  private entry(
    from: AgentRuntime,
    to: AgentRuntime | undefined,
    out: OutboundMessage,
    disposition: string,
    reason?: string,
    phaseAfter?: string,
  ): TraceEntry {
    return {
      step: this.step,
      from: from.identity.actor,
      to: to?.identity.actor ?? "(none)",
      kind: out.kind,
      messageId: out.id,
      conversation: out.conversation,
      disposition,
      ...(reason ? { reason } : {}),
      ...(phaseAfter ? { phaseAfter } : {}),
    };
  }
}
