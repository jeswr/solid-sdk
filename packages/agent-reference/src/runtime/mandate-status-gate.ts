// AUTHORED-BY Claude Opus 5.6
/**
 * What the runtime needs in order to act only under a mandate that is still in force
 * (`mandate-signed` 0.2, AU-7a, CORE-OUT-10). It fetches a status for each action, keeps the
 * result for the turn that asked, and answers without waiting just before the action leaves.
 * It also keeps the mandates that peers showed and the withdrawals that were seen.
 */
import type { ConversationState } from "../core/conversation.js";
import type { PilotLimits } from "../core/limits.js";
import { instantBefore } from "../core/schema.js";
import type { ActionIntent, Iri, Json, JsonObject } from "../core/types.js";
import type { MandateStatusRefusal } from "../gates/outbound.js";
import { actionDigest, type OwnerMandate } from "../mechanisms/mandate.js";
import {
  LASTING_KINDS,
  MandateStatusAnswers,
  type MandateStatusOptions,
  type ShownMandate,
} from "../mechanisms/mandate-status-answer.js";
import type { TrustStore } from "../mechanisms/trust.js";
import type { OutboxEntry } from "../store/state.js";

const PEER_MANDATE = "_peerMandate:";
const WITHDRAWN_MANDATE = "_withdrawnMandate:";
/** Set for a principal with more withdrawals than are kept one by one. */
const WITHDRAWN_FULL = "_withdrawnMandates:";
/** How many unexpired withdrawals of one principal are kept one by one. */
const MAX_WITHDRAWN = 64;

/** Saved entries that no erasure of an item may remove: without them a check is lost. */
export const isMandateStatusEntry = (key: string): boolean =>
  [PEER_MANDATE, WITHDRAWN_MANDATE, WITHDRAWN_FULL].some((prefix) => key.startsWith(prefix));

type OwnMandate = ShownMandate & { readonly digest: string };
type Withdrawn = { readonly party: string; readonly validUntil: string };
type Status =
  | { readonly refusal: MandateStatusRefusal }
  | {
      readonly validUntil: string;
      readonly mandates: readonly { readonly digest: string; readonly party: Iri }[];
    }
  | "not-needed";

export interface MandateStatusHost {
  readonly party: Iri;
  readonly actor: Iri;
  readonly trust: TrustStore;
  readonly limits: PilotLimits;
  now(): string;
  record(record: { readonly type: string }): void;
  /** The agent's own mandate, while one is loaded. */
  own(): OwnMandate | undefined;
  /** Whether a mandate this agent held has been withdrawn. Without a digest: the present one. */
  revoked(digest?: string): boolean;
  /** Mark the agent's own mandate as withdrawn. */
  revoke(): void;
  conversation(id: Iri): ConversationState | undefined;
  domain(): Record<string, unknown>;
  get(key: string): Json | undefined;
  set(key: string, value: Json, owner?: Iri): void;
  exclusive<T>(turn: () => Promise<T>): Promise<T>;
}

export class MandateStatusGate {
  private readonly answers: MandateStatusAnswers;
  /** Read in this turn, by action or message. A resumed action is a new turn. */
  private readonly statuses = new Map<string, Status>();
  /** Read for a message that a provider is about to be given, outside any turn. */
  private readonly sending = new Map<Iri, Status>();
  /** Withdrawals of the own mandate that are verified and wait for their turn. */
  private readonly withdrawing = new Set<string>();
  /** When this turn began: the message arrived, or what was held resumed. */
  private startedAt = "";

  constructor(
    private readonly host: MandateStatusHost,
    options: MandateStatusOptions,
  ) {
    this.answers = new MandateStatusAnswers({
      ...options,
      trust: host.trust,
      limits: host.limits,
      now: () => host.now(),
      verifier: host.actor,
      record: (record) => host.record(record),
      withdrawn: {
        has: (digest) => this.isWithdrawn(digest),
        full: (party) => this.isFull(party),
        add: (digest, mandate) => this.remember(digest, mandate),
      },
    });
  }

  beginTurn(): void {
    this.statuses.clear();
    this.startedAt = this.host.now();
  }

  /** What a turn read is not used after it. */
  endTurn(): void {
    this.statuses.clear();
  }

  // ------------------------------------------------------------- mandates that peers showed

  /** For a receiver: an answer made since the message arrived. */
  async checkShown(shown: ShownMandate) {
    const status = await this.answers.check(shown, this.startedAt);
    return status.ok ? undefined : status.reason;
  }

  /** Keep an accepted mandate, so that each later action under it is checked again. */
  keep(conversation: Iri, shown: ShownMandate): void {
    this.host.set(
      `${PEER_MANDATE}${conversation}`,
      { ...shown, kids: [...shown.kids] } as JsonObject,
      conversation,
    );
  }

  kept(conversation: Iri): ShownMandate | undefined {
    return this.host.get(`${PEER_MANDATE}${conversation}`) as unknown as ShownMandate | undefined;
  }

  // ------------------------------------------------------------------ the agent's own gate

  readAction(intent: ActionIntent, conversation: Iri): Promise<void> {
    return this.read(actionDigest(intent), conversation);
  }

  /**
   * Fetch, for one action about to be decided, the status of the agent's own mandate and of
   * the mandate the other party showed in the conversation where the action is taken.
   */
  async read(action: string, conversation: Iri, mandates = this.neededIn(conversation)) {
    const since = this.host.now();
    this.statuses.delete(action);
    const inForce: { digest: string; party: Iri }[] = [];
    let validUntil: string | undefined;
    for (const { party, shown, own } of mandates) {
      const status = shown
        ? await this.answers.check(shown, since, own)
        : ({ ok: false, reason: "lookup-failed" } as const);
      if (!status.ok) {
        this.statuses.set(action, { refusal: { reason: status.reason, party } });
        return;
      }
      inForce.push({ digest: status.mandate, party });
      if (validUntil === undefined || instantBefore(status.validUntil, validUntil))
        validUntil = status.validUntil;
    }
    if (validUntil !== undefined) this.statuses.set(action, { validUntil, mandates: inForce });
  }

  /** The own mandate alone, for an act that no conversation of this agent is about. */
  readOwn(action: string): Promise<void> {
    return this.read(action, action, [this.ownNeeded()]);
  }

  /** Ending access that this agent gave needs no mandate in force (CORE-E-11). */
  notNeeded(intent: ActionIntent): void {
    this.statuses.set(actionDigest(intent), "not-needed");
  }

  has(action: string): boolean {
    return this.statuses.has(action);
  }

  /** Why the action must not go ahead now. Never waits, so it can be the last thing asked. */
  refusal(action: string): MandateStatusRefusal | undefined {
    return this.refusalOf(this.statuses.get(action));
  }

  private refusalOf(status: Status | undefined): MandateStatusRefusal | undefined {
    if (status === "not-needed") return undefined;
    const { party } = this.host;
    const own = this.host.own();
    if (this.host.revoked() || (own && this.withdrawing.has(own.digest)))
      return { reason: "mandate-withdrawn", party };
    if (status && "refusal" in status) return status.refusal;
    if (!status || !instantBefore(this.host.now(), status.validUntil))
      return { reason: "lookup-failed", party };
    const withdrawn = status.mandates.find(({ digest }) => this.isWithdrawn(digest));
    return withdrawn && { reason: "mandate-withdrawn", party: withdrawn.party };
  }

  private ownNeeded() {
    return { party: this.host.party, shown: this.host.own(), own: true };
  }

  private neededIn(id: Iri) {
    const peer = this.kept(id);
    const conversation = this.host.conversation(id);
    const party = peer?.party ?? conversation?.peer.party;
    // Before the peer has asked for or agreed to anything there is no mandate of theirs to
    // check. After that, one that was not kept cannot be shown to be in force.
    const relied =
      conversation?.agreement || (conversation?.role === "responder" && conversation.invocation);
    return [
      this.ownNeeded(),
      ...(party && (peer || relied) ? [{ party, shown: peer, own: false }] : []),
    ];
  }

  // ------------------------------------------------------------- messages handed over again

  /** One fresh read for messages of an earlier turn that are about to be handed over again. */
  async readEntries(entries: readonly OutboxEntry[]): Promise<void> {
    const read = new Map<Iri, Status | undefined>();
    for (const entry of entries) {
      if (!LASTING_KINDS.has(entry.kind)) continue;
      const action = statusKey(entry);
      if (!read.has(entry.conversation)) {
        await this.read(action, entry.conversation);
        read.set(entry.conversation, this.statuses.get(action));
      }
      const status = read.get(entry.conversation);
      if (status) this.statuses.set(action, status);
    }
  }

  entryRefusal(entry: OutboxEntry): MandateStatusRefusal | undefined {
    return LASTING_KINDS.has(entry.kind) ? this.refusal(statusKey(entry)) : undefined;
  }

  /** Keep what was read for a message while a provider is called outside the turn. */
  beginSending(entry: OutboxEntry): void {
    const status = this.statuses.get(statusKey(entry));
    if (status) this.sending.set(entry.id, status);
  }

  /** The last word before the provider is called, given once. */
  sendingRefusal(entry: OutboxEntry): MandateStatusRefusal | undefined {
    const status = this.sending.get(entry.id);
    this.sending.delete(entry.id);
    return LASTING_KINDS.has(entry.kind) ? this.refusalOf(status) : undefined;
  }

  // ----------------------------------------------------------------- stops and withdrawals

  /**
   * Take a turn for something the principal asked for. A turn that is waiting for a status, or
   * would ask for one, first gets no answer, so nobody can delay the principal by not replying.
   */
  async ahead<T>(applies: Promise<boolean>, turn: () => Promise<T>): Promise<T> {
    let settled = false;
    let allow = () => {};
    const asked = applies.then(
      (yes) => {
        if (yes && !settled) allow = this.answers.interrupt();
      },
      () => {},
    );
    try {
      return await this.host.exclusive(async () => {
        await asked;
        allow();
        return turn();
      });
    } finally {
      settled = true;
      allow();
    }
  }

  /**
   * CORE-OUT-10: obey a withdrawal as soon as its signature is verified. An action that has not
   * left yet does not leave, although the withdrawal is recorded only after the running turn.
   */
  async withdraw(jws: string, saved: () => void): Promise<boolean> {
    const read = async () => {
      const own = this.host.own();
      return own && (await this.answers.withdrawal(own, jws));
    };
    const early = read();
    const applies = early.then((withdrawal) => {
      if (withdrawal) this.withdrawing.add(withdrawal.digest);
      return withdrawal !== undefined;
    });
    return this.ahead(applies, async () => {
      const withdrawal = (await early) ?? (await read());
      if (!withdrawal) return false;
      this.answers.accept(withdrawal);
      this.withdrawing.delete(withdrawal.digest);
      saved();
      return true;
    });
  }

  /** The host withdraws the own mandate without a signed answer. */
  revokeOwn<T>(turn: () => Promise<T>): Promise<T> {
    const digest = this.host.own()?.digest;
    if (digest) this.withdrawing.add(digest);
    return this.ahead(Promise.resolve(true), turn).finally(() => {
      if (digest) this.withdrawing.delete(digest);
    });
  }

  private isWithdrawn(digest: string): boolean {
    return (
      this.host.revoked(digest) || this.host.get(`${WITHDRAWN_MANDATE}${digest}`) !== undefined
    );
  }

  private isFull(party: Iri): boolean {
    const until = this.host.get(`${WITHDRAWN_FULL}${party}`);
    return typeof until === "string" && instantBefore(this.host.now(), until);
  }

  /**
   * A withdrawn mandate stays withdrawn, across restarts, for as long as it could be shown.
   * Past the bound none is forgotten: until the last of them ends, no mandate of that
   * principal counts as in force.
   */
  private remember(digest: string, mandate: OwnerMandate): void {
    if (this.host.own()?.digest === digest) {
      this.host.revoke();
      return;
    }
    const at = this.host.now();
    const domain = this.host.domain();
    let kept = 0;
    for (const [key, value] of Object.entries(domain)) {
      if (key.startsWith(WITHDRAWN_MANDATE)) {
        const { party, validUntil } = value as Withdrawn;
        if (!instantBefore(at, validUntil)) delete domain[key];
        else if (party === mandate.issuer) kept++;
      } else if (key.startsWith(WITHDRAWN_FULL) && !instantBefore(at, String(value)))
        delete domain[key];
    }
    if (kept < MAX_WITHDRAWN) {
      this.host.set(`${WITHDRAWN_MANDATE}${digest}`, {
        party: mandate.issuer,
        validUntil: mandate.validUntil,
      });
      return;
    }
    const full = `${WITHDRAWN_FULL}${mandate.issuer}`;
    const until = domain[full];
    if (typeof until !== "string" || instantBefore(until, mandate.validUntil))
      this.host.set(full, mandate.validUntil);
  }
}

/** What a status is read for: the action a message carries out, or the message itself. */
const statusKey = (entry: Pick<OutboxEntry, "id" | "intent">): string =>
  entry.intent ? actionDigest(entry.intent) : entry.id;
