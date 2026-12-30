// AUTHORED-BY Claude Opus 5.6
/**
 * What a host does about agreements between two deliveries, under version 0.2 of
 * `signed-offer-acceptance`. The engine keeps every message and every decision through a restart,
 * so a host has no queue of its own. It calls {@link AgreementRetries.release} after each delivery
 * and from time to time, and sends what {@link AgreementRetries.nextDue} and
 * {@link AgreementRetries.owed} give. This class only keeps the pauses between two tries, which
 * each message has for itself. Under version 0.1 it does nothing.
 */
import type { AgentRuntime, OutboundMessage, StepResult } from "./agent.js";

/** The first and the longest pause between two tries, in milliseconds. */
export const AGREEMENT_RETRY_DELAY = { first: 30_000, longest: 3_600_000 } as const;

type Runtime = Pick<
  AgentRuntime,
  | "holdsForAgreement"
  | "principalControl"
  | "agreementMessages"
  | "releaseAgreementMessages"
  | "owedCommitments"
  | "waitingAnswers"
  | "releaseAnswers"
  | "recover"
>;

export class AgreementRetries {
  private readonly tries = new Map<string, { next: number; delay: number }>();

  constructor(
    private readonly runtime: Runtime,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Whether the pause after the last try of this message has passed. */
  ready(id: string): boolean {
    return this.now().getTime() >= (this.tries.get(id)?.next ?? 0);
  }

  /** Count a try of this message, and set the pause before the next one. */
  attempted(id: string): void {
    // During a stop the engine sends nothing, so this is no try.
    if (!this.runtime.holdsForAgreement || this.stopped()) return;
    const last = this.tries.get(id);
    const delay = last
      ? Math.min(last.delay * 2, AGREEMENT_RETRY_DELAY.longest)
      : AGREEMENT_RETRY_DELAY.first;
    this.tries.set(id, { next: this.now().getTime() + delay, delay });
  }

  /** This message goes as soon as it can, whatever pause came before. */
  forget(id: string): void {
    this.tries.delete(id);
  }

  /** At start-up: complete the agreement work that the last process left open. */
  async recover(): Promise<readonly OutboundMessage[]> {
    if (!this.runtime.holdsForAgreement) return [];
    for (const { id, state } of this.runtime.agreementMessages())
      if (state === "retry") this.attempted(id);
    const { outbound } = await this.runtime.recover();
    for (const { id } of outbound) this.forget(id);
    return outbound;
  }

  /**
   * End what has expired, release the messages whose agreement took effect, and make the answers
   * that wait. Returns the messages to send now, and a question for the principal if one came up.
   */
  async release(): Promise<Pick<StepResult, "outbound" | "pendingApproval">> {
    const { runtime } = this;
    if (!runtime.holdsForAgreement) return { outbound: [] };
    // What expired ends now, whatever the pause, the peer or the principal's stop.
    const expired = runtime.agreementMessages().filter((m) => m.state === "retry" && m.expired);
    if (expired.length > 0) await runtime.releaseAgreementMessages(expired.map(({ id }) => id));
    // Our own answer to an acceptance can wait too, for example while its recipient is blocked.
    const answers = await runtime.releaseAnswers((id) => {
      if (!this.ready(id)) return false;
      this.attempted(id);
      return true;
    });
    if (this.stopped()) return answers;
    const retry = runtime
      .agreementMessages()
      .filter(({ state, id }) => state === "retry" && this.ready(id))
      .map(({ id }) => id);
    if (retry.length === 0) return answers;
    for (const id of retry) this.attempted(id);
    const steps = await runtime.releaseAgreementMessages(retry);
    for (const { id } of steps.outbound) this.forget(id);
    const pendingApproval = answers.pendingApproval ?? steps.pendingApproval;
    return {
      outbound: [...answers.outbound, ...steps.outbound],
      ...(pendingApproval && { pendingApproval }),
    };
  }

  /**
   * The next released message that no carrier has taken. Ask again after each send, because a
   * reply can release more messages or replace the agreement, and a stop can come at any time.
   */
  nextDue(): OutboundMessage | undefined {
    if (!this.runtime.holdsForAgreement || this.stopped()) return;
    const next = this.runtime
      .agreementMessages()
      .find((message) => message.state === "due" && this.ready(message.id));
    return next?.state === "due" ? next.message : undefined;
  }

  /** The commitments to send again now. The reply to one can settle another. */
  owed(): readonly OutboundMessage[] {
    if (!this.runtime.holdsForAgreement || this.stopped()) return [];
    return this.runtime.owedCommitments().filter(({ id }) => this.ready(id));
  }

  /** Drop the pauses of messages that the engine no longer keeps. */
  prune(): void {
    if (this.tries.size === 0) return;
    const kept = new Set([
      ...this.runtime.agreementMessages().map(({ id }) => id),
      ...this.runtime.owedCommitments().map(({ id }) => id),
      ...this.runtime.waitingAnswers(),
    ]);
    for (const id of this.tries.keys()) if (!kept.has(id)) this.tries.delete(id);
  }

  private stopped(): boolean {
    return this.runtime.principalControl().stopped;
  }
}
