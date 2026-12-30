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
  | "conversationsWithoutReceipt"
  | "conversation"
  | "releaseAnswers"
  | "recover"
>;

function dueMessages(runtime: Pick<Runtime, "agreementMessages">): ReadonlySet<string> {
  return new Set(
    runtime.agreementMessages().flatMap(({ state, id }) => (state === "due" ? [id] : [])),
  );
}

/**
 * The conversations whose agreement in effect has a receipt that the peer may not have yet, also
 * when that receipt could not be made so far. The receipt settles the acceptance also after its own validity, and work that waits too long ends
 * at its own expiry. An earlier agreement's receipt holds no work of the present one back.
 */
function owedReceipts(
  runtime: Pick<Runtime, "owedCommitments" | "conversation" | "conversationsWithoutReceipt">,
  which: (id: string) => boolean = () => true,
): ReadonlySet<string> {
  const owed = runtime
    .owedCommitments()
    .flatMap(({ id, message }) =>
      message.kind === "receipt" &&
      message.body.activity === runtime.conversation(message.conversation)?.agreement &&
      which(id)
        ? [message.conversation]
        : [],
    );
  return new Set([...owed, ...runtime.conversationsWithoutReceipt()]);
}

/**
 * These messages without the work whose receipt has not gone yet, for a carrier that takes a list
 * and may deliver only a part of it. That work stays due, and can go once its receipt has gone.
 */
export function afterReceipts<M extends { id: string; conversation: string }>(
  runtime: Pick<
    Runtime,
    | "holdsForAgreement"
    | "agreementMessages"
    | "owedCommitments"
    | "conversation"
    | "conversationsWithoutReceipt"
  >,
  messages: readonly M[],
): M[] {
  if (!runtime.holdsForAgreement) return [...messages];
  const owed = owedReceipts(runtime);
  if (owed.size === 0) return [...messages];
  const due = dueMessages(runtime);
  return messages.filter(({ id, conversation }) => !(due.has(id) && owed.has(conversation)));
}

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

  /**
   * Which of these messages can go now, in the order given: their pause has passed, and no receipt
   * that the work follows is in its own pause. A peer without the receipt refuses that work. The
   * carrier sends one by one and stops a conversation at a failure; others use {@link afterReceipts}.
   */
  sendable<M extends { id: string; conversation: string }>(messages: readonly M[]): M[] {
    if (!this.runtime.holdsForAgreement) return [...messages];
    const paused = owedReceipts(this.runtime, (id) => !this.ready(id));
    const due = dueMessages(this.runtime);
    return messages.filter(
      ({ id, conversation }) => this.ready(id) && !(due.has(id) && paused.has(conversation)),
    );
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
    // Work whose receipt is still owed stays due, and goes after it.
    return {
      outbound: [...answers.outbound, ...afterReceipts(runtime, steps.outbound)],
      ...(pendingApproval && { pendingApproval }),
    };
  }

  /**
   * The next released message that no carrier has taken. Send what {@link owed} gives first: work
   * waits for its own receipt. Ask again after each send, because a reply can release more
   * messages or replace the agreement, and a stop can come at any time.
   */
  nextDue(): OutboundMessage | undefined {
    if (!this.runtime.holdsForAgreement || this.stopped()) return;
    const owed = owedReceipts(this.runtime);
    const next = this.runtime
      .agreementMessages()
      .find(
        (message) =>
          message.state === "due" && this.ready(message.id) && !owed.has(message.conversation),
      );
    return next?.state === "due" ? next.message : undefined;
  }

  /** The commitments to send again now. The reply to one can settle another. */
  owed(): readonly OutboundMessage[] {
    if (!this.runtime.holdsForAgreement || this.stopped()) return [];
    return this.runtime.owedCommitments().filter(({ id }) => this.ready(id));
  }

  /** Drop the pauses of messages that neither the engine nor the host (`also`) keeps. */
  prune(also: Iterable<string> = []): void {
    if (this.tries.size === 0) return;
    const kept = new Set([
      ...also,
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
