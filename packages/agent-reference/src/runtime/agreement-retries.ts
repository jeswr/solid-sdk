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
import { wireDigest } from "./transmission.js";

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
  | "commitment"
  | "holdsForAgreementUnder"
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
 * The receipts that the peer may not have yet and that work can wait for. An earlier agreement's
 * receipt holds no work of the present one back, and neither does one that has arrived.
 */
export function receiptsBeforeWork(
  runtime: Pick<Runtime, "owedCommitments" | "conversation">,
): readonly OutboundMessage[] {
  return runtime
    .owedCommitments()
    .filter(
      ({ message }) =>
        message.kind === "receipt" &&
        message.body.activity === runtime.conversation(message.conversation)?.agreement,
    );
}

/**
 * The conversations whose agreement in effect has a receipt that the peer may not have yet, also
 * when that receipt could not be made so far. The receipt settles the acceptance also after its
 * own validity, and work that waits too long ends at its own expiry.
 */
function owedReceipts(
  runtime: Pick<Runtime, "owedCommitments" | "conversation" | "conversationsWithoutReceipt">,
  which: (id: string) => boolean = () => true,
): ReadonlySet<string> {
  const owed = receiptsBeforeWork(runtime).flatMap(({ id, conversation }) =>
    which(id) ? [conversation] : [],
  );
  return new Set([...owed, ...runtime.conversationsWithoutReceipt()]);
}

type HoldRuntime = Pick<
  Runtime,
  | "holdsForAgreement"
  | "holdsForAgreementUnder"
  | "agreementMessages"
  | "owedCommitments"
  | "commitment"
  | "conversation"
  | "conversationsWithoutReceipt"
>;
type Listed = Pick<OutboundMessage, "id" | "conversation" | "message">;

/** The work among these messages that has to wait, because the peer may lack its receipt. */
export function waitsForReceipt(
  runtime: HoldRuntime,
): (message: Pick<Listed, "id" | "conversation">) => boolean {
  if (!runtime.holdsForAgreement) return () => false;
  const owed = owedReceipts(runtime);
  if (owed.size === 0) return () => false;
  const due = dueMessages(runtime);
  return ({ id, conversation }) => due.has(id) && owed.has(conversation);
}

/**
 * These messages without the work whose receipt has not arrived yet, for a carrier that takes a
 * list and may deliver only a part of it. That work stays due, and can go after its receipt. What
 * expired while it waited is left out too; only a commitment goes after its own expiry.
 */
export function afterReceipts<M extends Listed>(
  runtime: HoldRuntime,
  messages: readonly M[],
  now: Date,
): M[] {
  const waits = waitsForReceipt(runtime);
  const expired = ({ id, message }: M) =>
    Date.parse(message.expiresAt) <= now.getTime() &&
    runtime.holdsForAgreementUnder(message.configuration) &&
    !runtime.commitment(id);
  return messages.filter((message) => !waits(message) && !expired(message));
}

/** A receipt that the peer may lack, or that could not be made yet, and the work behind it. */
export interface OpenReceipt {
  readonly id?: string;
  /** The peer it goes to, and the digest of its envelope, which the peer's report names. */
  readonly toActor?: string;
  readonly wireDigest?: string;
  readonly conversation: string;
  /** How often this process has tried to send it. */
  readonly tries: number;
  readonly waiting: readonly { readonly id: string; readonly expiresAt: string }[];
}

export class AgreementRetries {
  private readonly tries = new Map<string, { next: number; delay: number; count: number }>();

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
    const count = (last?.count ?? 0) + 1;
    this.tries.set(id, { next: this.now().getTime() + delay, delay, count });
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
      outbound: [...answers.outbound, ...afterReceipts(runtime, steps.outbound, this.now())],
      ...(pendingApproval && { pendingApproval }),
    };
  }

  /**
   * The next released message that no carrier has taken. Send what {@link owed} gives first: work
   * waits for its own receipt. Ask again after each send, because a reply can release more
   * messages or replace the agreement, and a stop can come at any time.
   */
  nextDue(includeOwnOffers = true): OutboundMessage | undefined {
    if (!this.runtime.holdsForAgreement || this.stopped()) return;
    const owed = owedReceipts(this.runtime);
    const next = this.runtime
      .agreementMessages(includeOwnOffers)
      .find(
        (message) =>
          message.state === "due" && this.ready(message.id) && !owed.has(message.conversation),
      );
    return next?.state === "due" ? next.message : undefined;
  }

  /** What an operator has to know: each receipt that has not arrived, and what waits for it. */
  openReceipts(): readonly OpenReceipt[] {
    const { runtime } = this;
    if (!runtime.holdsForAgreement) return [];
    const waits = waitsForReceipt(runtime);
    const work = runtime
      .agreementMessages()
      .flatMap((m) => (m.state === "due" && waits(m) ? [m.message] : []));
    const waiting = (conversation: string) =>
      work.flatMap(({ id, conversation: own, message }) =>
        own === conversation ? [{ id, expiresAt: message.expiresAt }] : [],
      );
    return [
      ...runtime.owedCommitments().flatMap(({ id, kind, conversation, toActor, wire }) => {
        if (kind !== "receipt") return [];
        const tries = this.tries.get(id)?.count ?? 0;
        return [
          {
            id,
            ...(toActor && { toActor }),
            wireDigest: wireDigest(wire),
            conversation,
            tries,
            waiting: waiting(conversation),
          },
        ];
      }),
      ...runtime
        .conversationsWithoutReceipt()
        .map((conversation) => ({ conversation, tries: 0, waiting: waiting(conversation) })),
    ];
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
